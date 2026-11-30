using System.Text.Json;
using Microsoft.Data.Sqlite;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Printing.Abstractions;

namespace Pos.Branch.Persistence.Tests;

public sealed class ManualDrawerDispatchCoordinatorTests : IDisposable
{
    private readonly string _path = Path.Combine(Path.GetTempPath(), "drawer-coordinator-" + Guid.NewGuid().ToString("N") + ".db");
    private static readonly DateTimeOffset Now = new(2026, 11, 30, 5, 0, 0, TimeSpan.Zero);
    private static readonly TimeSpan Duration = TimeSpan.FromSeconds(30);
    private static ManualDrawerCommand Command() => new("12345678-1234-1234-1234-123456789abc", "store", "shift",
        "device", "requester", "approver", Now);
    private async Task<SqliteTableSessionCommandStore> Seed()
    {
        var store = new SqliteTableSessionCommandStore(_path); await store.InitializeAsync();
        await store.ExecuteStoreLifecycleAsync("branch", new("open", "store", "shift", StoreLifecycleAction.OpenStore,
            500, new("employee", "device", Now, new(2026, 11, 30))));
        await Sql("""
            INSERT INTO printer_profiles(printer_id,branch_id,display_name,production_station_id,host,port,protocol,
                compatibility_profile_id,manufacturer,model,paper_width_millimeters,dpi,printable_width_dots,
                render_mode,thai_encoding_mode,status_mode,supports_cash_drawer,cutter_command_hex,drawer_pulse_command_hex,
                connect_timeout_ms,send_timeout_ms,maximum_automatic_retries_before_send,automatic_retry_backoff_ms,is_active,updated_at)
            VALUES('printer','branch','Cashier','Cashier','drawer.invalid',9100,'RawTcpEscPos',
                'epson-tm-t82x-m352a-v1','Epson','TM-T82X',80,203,576,'BitmapRaster','UnicodeRaster','Unsupported',1,
                '1D5601','1B700019FA',2000,10000,3,1000,1,$time);
            """, ("$time", Now.ToString("O")));
        return store;
    }
    private async Task Sql(string sql, params (string Name, object Value)[] values)
    {
        await using var connection = new SqliteConnection($"Data Source={_path};Pooling=False;Foreign Keys=True"); await connection.OpenAsync();
        using var command = connection.CreateCommand(); command.CommandText = sql;
        foreach (var (name, value) in values) { command.Parameters.AddWithValue(name, value); }
        await command.ExecuteNonQueryAsync();
    }
    private async Task<string> FinancialFingerprint()
    {
        await using var connection = new SqliteConnection($"Data Source={_path};Pooling=False;Mode=ReadOnly"); await connection.OpenAsync();
        var tables = new List<object>();
        foreach (var name in new[] { "cash_sales", "table_sessions", "table_session_audit", "command_receipts", "order_batches", "order_lines",
                     "print_jobs", "print_attempts", "rendered_print_payloads", "store_lifecycle_commands", "store_lifecycle_sessions",
                     "store_lifecycle_cash_snapshots", "cloud_sync_outbox" })
        {
            using var command = connection.CreateCommand(); command.CommandText = $"SELECT * FROM {name} ORDER BY rowid;";
            await using var reader = await command.ExecuteReaderAsync(); var rows = new List<object[]>();
            while (await reader.ReadAsync()) { var values = new object[reader.FieldCount]; reader.GetValues(values); rows.Add(values); }
            tables.Add(new { name, rows });
        }
        return JsonSerializer.Serialize(tables);
    }
    private static Task<ManualDrawerStatus?> Status(SqliteTableSessionCommandStore store, MutableTime time) =>
        store.ReadManualDrawerStatusAsync("branch", "requester", "device", Command().RequestId, time.GetUtcNow());

    [Fact]
    public async Task Sends_exact_frozen_pulse_once_after_checkpoint_without_financial_or_print_changes()
    {
        var store = await Seed(); var time = new MutableTime(); var before = await FinancialFingerprint();
        var receipt = await store.QueueManualDrawerAsync("branch", Command());
        var fake = new FakeTransport(async (profile, bytes, _) =>
        {
            Assert.Equal("drawer.invalid", profile.Host); Assert.Equal(9100, profile.Port);
            Assert.Equal("Cashier", profile.ProductionStationId); Assert.Equal("printer", profile.PrinterId);
            Assert.Equal(Convert.FromHexString("1B700019FA"), bytes.ToArray());
            var checkpoint = (await Status(store, time))!;
            Assert.Equal("Dispatching", checkpoint.Status); Assert.Equal(1, checkpoint.AttemptCount);
        });
        var worker = new ManualDrawerDispatchCoordinator(store, fake, time);
        var result = await worker.ProcessNextAsync("branch", "worker", Duration);
        Assert.Equal(ManualDrawerCycleOutcome.Dispatched, result.Outcome); Assert.Equal(receipt.DrawerEventId, result.DrawerEventId);
        Assert.Equal("Dispatched", (await Status(store, time))!.Status);
        Assert.Equal(ManualDrawerCycleOutcome.NoWork, (await worker.ProcessNextAsync("branch", "other-worker", Duration)).Outcome);
        Assert.Equal(receipt, await store.QueueManualDrawerAsync("branch", Command() with { QueuedAt = Now.AddMinutes(1) }));
        Assert.Equal(1, fake.Calls); Assert.Equal(before, await FinancialFingerprint());
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Transport_failure_or_cancellation_after_checkpoint_is_unknown_and_never_replayed(bool cancel)
    {
        var store = await Seed(); await store.QueueManualDrawerAsync("branch", Command());
        var time = new MutableTime(); using var cancellation = new CancellationTokenSource();
        var fake = new FakeTransport((_, _, token) =>
        {
            if (cancel) { cancellation.Cancel(); token.ThrowIfCancellationRequested(); }
            throw new IOException("Simulated uncertain transport; never log hardware details.");
        });
        var worker = new ManualDrawerDispatchCoordinator(store, fake, time);
        Assert.Equal(ManualDrawerCycleOutcome.Unknown, (await worker.ProcessNextAsync("branch", "worker", Duration, cancellation.Token)).Outcome);
        Assert.Equal("Unknown", (await Status(store, time))!.Status);
        Assert.Equal(ManualDrawerCycleOutcome.NoWork, (await worker.ProcessNextAsync("branch", "other", Duration)).Outcome);
        Assert.Equal(1, fake.Calls);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Restart_resolves_expired_claim_without_any_transport_before_or_after_checkpoint(bool started)
    {
        var store = await Seed(); await store.QueueManualDrawerAsync("branch", Command()); var time = new MutableTime();
        var lease = (await store.ClaimManualDrawerAsync("branch", "crashed", Now, Duration))!;
        if (started) Assert.True(await store.BeginManualDrawerDispatchAsync(lease, Now));
        time.Advance(Duration + TimeSpan.FromSeconds(1));
        var fake = new FakeTransport((_, _, _) => Task.CompletedTask);
        var restartedStore = new SqliteTableSessionCommandStore(_path);
        var result = await new ManualDrawerDispatchCoordinator(restartedStore, fake, time).ProcessNextAsync("branch", "restarted", Duration);
        Assert.Equal(ManualDrawerCycleOutcome.NoWork, result.Outcome); Assert.Equal(0, fake.Calls);
        Assert.Equal(started ? "Unknown" : "Failed", (await Status(store, time))!.Status);
        Assert.False(await store.CompleteManualDrawerAsync(lease, "Dispatched", time.GetUtcNow()));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Changed_context_or_configuration_after_queue_prevents_transport(bool closeShift)
    {
        var store = await Seed(); await store.QueueManualDrawerAsync("branch", Command()); var time = new MutableTime();
        if (closeShift)
            await store.ExecuteStoreLifecycleAsync("branch", new("close", "store", "shift", StoreLifecycleAction.CloseShift,
                null, new("employee", "device", Now.AddSeconds(1), new(2026, 11, 30))));
        else await Sql("UPDATE printer_profiles SET port=9200 WHERE printer_id='printer';");
        var before = await FinancialFingerprint(); var fake = new FakeTransport((_, _, _) => Task.CompletedTask);
        Assert.Equal(ManualDrawerCycleOutcome.NotSent,
            (await new ManualDrawerDispatchCoordinator(store, fake, time).ProcessNextAsync("branch", "worker", Duration)).Outcome);
        Assert.Equal("Failed", (await Status(store, time))!.Status); Assert.Equal(0, fake.Calls);
        Assert.Equal(before, await FinancialFingerprint());
    }

    [Fact]
    public async Task Long_send_and_competing_worker_never_create_a_second_pulse_after_lease_expiry()
    {
        var store = await Seed(); await store.QueueManualDrawerAsync("branch", Command()); var time = new MutableTime();
        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var finish = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var fake = new FakeTransport(async (_, _, _) => { entered.TrySetResult(); await finish.Task; });
        var first = new ManualDrawerDispatchCoordinator(store, fake, time).ProcessNextAsync("branch", "first", Duration);
        await entered.Task.WaitAsync(TimeSpan.FromSeconds(5));
        time.Advance(Duration + TimeSpan.FromSeconds(1));
        var second = await new ManualDrawerDispatchCoordinator(store, fake, time).ProcessNextAsync("branch", "second", Duration);
        Assert.Equal(ManualDrawerCycleOutcome.NoWork, second.Outcome); finish.TrySetResult();
        Assert.Equal(ManualDrawerCycleOutcome.Unknown, (await first.WaitAsync(TimeSpan.FromSeconds(5))).Outcome);
        Assert.Equal(1, fake.Calls); Assert.Equal("Unknown", (await Status(store, time))!.Status);
    }

    [Fact]
    public async Task Lost_terminal_commit_never_reports_dispatched_or_replays_sent_pulse()
    {
        var store = await Seed(); await store.QueueManualDrawerAsync("branch", Command()); var time = new MutableTime();
        await Sql("CREATE TRIGGER fixture_fail_drawer_ack BEFORE UPDATE ON manual_drawer_events WHEN NEW.status='Dispatched' BEGIN SELECT RAISE(ABORT,'fixture lost completion'); END;");
        var fake = new FakeTransport((_, _, _) => Task.CompletedTask); var worker = new ManualDrawerDispatchCoordinator(store, fake, time);
        Assert.Equal(ManualDrawerCycleOutcome.Unknown, (await worker.ProcessNextAsync("branch", "worker", Duration)).Outcome);
        Assert.Equal("Dispatching", (await Status(store, time))!.Status);
        time.Advance(Duration + TimeSpan.FromSeconds(1));
        Assert.Equal(ManualDrawerCycleOutcome.NoWork, (await worker.ProcessNextAsync("branch", "recovery", Duration)).Outcome);
        Assert.Equal("Unknown", (await Status(store, time))!.Status); Assert.Equal(1, fake.Calls);
    }

    [Fact]
    public async Task Cancellation_before_claim_never_invokes_transport()
    {
        var store = await Seed(); await store.QueueManualDrawerAsync("branch", Command()); var fake = new FakeTransport((_, _, _) => Task.CompletedTask);
        using var cancellation = new CancellationTokenSource(); cancellation.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => new ManualDrawerDispatchCoordinator(store, fake, new MutableTime())
            .ProcessNextAsync("branch", "worker", Duration, cancellation.Token));
        Assert.Equal(0, fake.Calls); Assert.Equal("Pending", (await Status(store, new MutableTime()))!.Status);
    }

    private sealed class MutableTime : TimeProvider
    {
        private DateTimeOffset _now = Now;
        public override DateTimeOffset GetUtcNow() => _now;
        public void Advance(TimeSpan amount) => _now += amount;
    }
    private sealed class FakeTransport(Func<PrinterProfile, ReadOnlyMemory<byte>, CancellationToken, Task> send) : IManualDrawerTransport
    {
        private int _calls;
        public int Calls => _calls;
        public Task SendAsync(PrinterProfile printer, ReadOnlyMemory<byte> pulse, CancellationToken cancellationToken)
        { Interlocked.Increment(ref _calls); return send(printer, pulse, cancellationToken); }
    }
    public void Dispose()
    {
        SqliteConnection.ClearAllPools();
        foreach (var suffix in new[] { "", "-wal", "-shm" }) { File.Delete(_path + suffix); }
    }
}

using System.Text.Json;
using Microsoft.Data.Sqlite;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Persistence.Tests;

public sealed class SqliteManualDrawerHistoryTests : IDisposable
{
    private readonly string _path = Path.Combine(Path.GetTempPath(), "drawer-event-" + Guid.NewGuid().ToString("N") + ".db");
    private static readonly DateTimeOffset Now = new(2026, 11, 30, 4, 0, 0, TimeSpan.Zero);
    private static ManualDrawerCommand Command(string request = "00000000-0000-4000-8000-000000000001") =>
        new(request, "store", "shift", "device", "requester", "approver", Now);
    private Task<StoreLifecycleResult> Lifecycle(SqliteTableSessionCommandStore store, string request, StoreLifecycleAction action,
        decimal? cash = null, string shift = "shift") => store.ExecuteStoreLifecycleAsync("branch", new(request, "store", shift, action, cash,
            new("requester", "device", Now, new(2026, 11, 30))));
    private async Task Sql(string sql, params (string Name, object Value)[] values)
    {
        await using var connection = new SqliteConnection($"Data Source={_path};Pooling=False;Foreign Keys=True"); await connection.OpenAsync();
        using var command = connection.CreateCommand(); command.CommandText = sql;
        foreach (var (name, value) in values) { command.Parameters.AddWithValue(name, value); }
        await command.ExecuteNonQueryAsync();
    }
    private async Task<string> Scalar(string sql)
    {
        await using var connection = new SqliteConnection($"Data Source={_path};Pooling=False;Mode=ReadOnly"); await connection.OpenAsync();
        using var command = connection.CreateCommand(); command.CommandText = sql; return Convert.ToString(await command.ExecuteScalarAsync())!;
    }
    private async Task<SqliteTableSessionCommandStore> Seed()
    {
        var store = new SqliteTableSessionCommandStore(_path); await store.InitializeAsync();
        await Lifecycle(store, "open", StoreLifecycleAction.OpenStore, 500);
        await Sql("""
            INSERT INTO printer_profiles(printer_id,branch_id,display_name,production_station_id,host,port,protocol,
                compatibility_profile_id,manufacturer,model,paper_width_millimeters,dpi,printable_width_dots,
                render_mode,thai_encoding_mode,status_mode,supports_cash_drawer,cutter_command_hex,drawer_pulse_command_hex,
                connect_timeout_ms,send_timeout_ms,maximum_automatic_retries_before_send,automatic_retry_backoff_ms,is_active,updated_at)
            VALUES('printer','branch','Cashier','Cashier','drawer.invalid',9100,'RawTcpEscPos','configured-profile','Test','Fixture',
                80,203,576,'BitmapRaster','UnicodeRaster','Unsupported',1,'1D5601','1B700019FA',2000,10000,0,1000,1,$now);
            """, ("$now", Now.ToString("O")));
        return store;
    }
    private async Task<string> Business() => await Scalar("""
        SELECT (SELECT group_concat(command_json||result_json) FROM store_lifecycle_commands)||':'||
            (SELECT count(*) FROM command_receipts)||':'||(SELECT count(*) FROM table_session_audit)||':'||
            (SELECT count(*) FROM cash_sales)||':'||(SELECT count(*) FROM print_jobs)||':'||
            (SELECT count(*) FROM cloud_sync_outbox)||':'||(SELECT count(*) FROM kitchen_reprint_requests);
        """);
    private static Task<ManualDrawerStatus?> Status(SqliteTableSessionCommandStore store, string request = "00000000-0000-4000-8000-000000000001") =>
        store.ReadManualDrawerStatusAsync("branch", "requester", "device", request, Now);


    private static string Request(int number) => $"00000000-0000-4000-8000-{number:D12}";
    private static Task<ManualDrawerHistoryPage> History(SqliteTableSessionCommandStore store, int limit = 20, string? cursor = null,
        string requester = "requester", string device = "device", string branch = "branch") =>
        store.ReadManualDrawerHistoryAsync(branch, requester, device, Now, new(limit, cursor));

    [Fact]
    public async Task Paging_freezes_insert_boundary_survives_restart_and_reads_without_changes()
    {
        var store = await Seed();
        for (var i = 1; i <= 4; i++) await store.QueueManualDrawerAsync("branch", Command(Request(i)));
        var before = await Business(); var bytes = await File.ReadAllBytesAsync(_path);
        var first = await History(store, 2);
        Assert.Equal(new[] { Request(4), Request(3) }, first.Items.Select(item => item.Receipt.RequestId));
        Assert.NotNull(first.NextCursor); Assert.All(first.Items, item => Assert.Single(item.Transitions));
        Assert.Equal(bytes, await File.ReadAllBytesAsync(_path));
        await store.QueueManualDrawerAsync("branch", Command(Request(5)));
        var restarted = new SqliteTableSessionCommandStore(_path);
        var second = await History(restarted, 2, first.NextCursor);
        Assert.Equal(new[] { Request(2), Request(1) }, second.Items.Select(item => item.Receipt.RequestId));
        Assert.Null(second.NextCursor); Assert.Equal(before, await Business());
        Assert.Equal("37", await Scalar("PRAGMA user_version;"));
    }

    [Fact]
    public async Task Scope_is_exact_and_cursor_cannot_cross_scope_limit_schema_or_format()
    {
        var store = await Seed();
        for (var i = 1; i <= 3; i++) await store.QueueManualDrawerAsync("branch", Command(Request(i)));
        await store.QueueManualDrawerAsync("branch", Command(Request(99)) with { RequesterEmployeeId = "foreign" });
        var page = await History(store, 1); Assert.Single(page.Items);
        Assert.Empty((await History(store, requester: "missing")).Items);
        Assert.Empty((await History(store, device: "missing")).Items);
        Assert.Empty((await History(store, branch: "missing")).Items);
        await Assert.ThrowsAsync<ArgumentException>(() => History(store, 2, page.NextCursor));
        await Assert.ThrowsAsync<ArgumentException>(() => History(store, 1, page.NextCursor, requester: "foreign"));
        await Assert.ThrowsAsync<ArgumentException>(() => History(store, 1, page.NextCursor, device: "foreign"));
        foreach (var invalid in new[] { "", "!", page.NextCursor + "=", "e30", new string('a', 4097) })
            await Assert.ThrowsAsync<ArgumentException>(() => History(store, 1, invalid));
        foreach (var limit in new[] { 0, -1, 51 }) await Assert.ThrowsAsync<ArgumentException>(() => History(store, limit));
        await Sql("CREATE TABLE schema_changed(id INTEGER);");
        await Assert.ThrowsAsync<ArgumentException>(() => History(store, 1, page.NextCursor));
    }

    [Theory]
    [InlineData("Dispatched")]
    [InlineData("Unknown")]
    [InlineData("Failed")]
    public async Task Timeline_projects_only_public_ordered_transition_evidence(string outcome)
    {
        var store = await Seed(); await store.QueueManualDrawerAsync("branch", Command());
        var lease = (await store.ClaimManualDrawerAsync("branch", "worker", Now, TimeSpan.FromMinutes(1)))!;
        if (outcome != "Failed") Assert.True(await store.BeginManualDrawerDispatchAsync(lease, Now.AddSeconds(1)));
        Assert.True(await store.CompleteManualDrawerAsync(lease, outcome, Now.AddSeconds(2)));
        var item = Assert.Single((await History(store)).Items);
        Assert.Equal(outcome, item.Status); Assert.Equal(outcome == "Failed" ? 0 : 1, item.AttemptCount);
        Assert.Equal(outcome == "Failed" ? new[] { "Pending", "Failed" } : new[] { "Pending", "Dispatching", outcome }, item.Transitions.Select(t => t.Status));
        var json = JsonSerializer.Serialize(item);
        foreach (var forbidden in new[] { "approver", "requester", "drawer.invalid", "Lease", "Pulse", "PIN", "Reason", "worker" }) Assert.DoesNotContain(forbidden, json);
    }

    [Theory]
    [InlineData("ledger")]
    [InlineData("audit")]
    [InlineData("outbox")]
    public async Task Selected_corruption_fails_closed_foreign_corruption_is_not_read_and_neither_is_repaired(string fault)
    {
        var store = await Seed(); await store.QueueManualDrawerAsync("branch", Command());
        await store.QueueManualDrawerAsync("branch", Command(Request(99)) with { RequesterEmployeeId = "foreign" });
        var corruption = fault switch
        {
            "ledger" => "DROP TRIGGER manual_drawer_requests_no_update; UPDATE manual_drawer_requests SET receipt_json='{}' WHERE request_id='00000000-0000-4000-8000-000000000099';",
            "audit" => "DROP TRIGGER manual_drawer_audit_no_update; UPDATE manual_drawer_audit SET content_json='{}' WHERE drawer_event_id LIKE '%000000000099%';",
            _ => "DROP TRIGGER manual_drawer_sync_outbox_no_update; UPDATE manual_drawer_sync_outbox SET content_json='{}' WHERE outbox_id LIKE '%000000000099%';"
        };
        await Sql(corruption); var bytes = await File.ReadAllBytesAsync(_path);
        Assert.Single((await History(store)).Items);
        await Assert.ThrowsAsync<InvalidDataException>(() => History(store, requester: "foreign"));
        Assert.Equal(bytes, await File.ReadAllBytesAsync(_path));
    }

    [Theory]
    [InlineData("not-a-guid")]
    [InlineData("AAAAAAAA-0000-4000-8000-000000000001")]
    public async Task Noncanonical_selected_request_identity_is_not_projected_or_repaired(string request)
    {
        var store = await Seed(); await store.QueueManualDrawerAsync("branch", Command(request));
        var bytes = await File.ReadAllBytesAsync(_path);
        await Assert.ThrowsAsync<InvalidDataException>(() => History(store));
        Assert.Equal(bytes, await File.ReadAllBytesAsync(_path));
    }

    public void Dispose() { SqliteConnection.ClearAllPools(); foreach (var suffix in new[] { "", "-wal", "-shm" }) { File.Delete(_path + suffix); } }
}


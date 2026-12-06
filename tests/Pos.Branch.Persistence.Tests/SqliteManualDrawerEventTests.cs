using System.Text.Json;
using Microsoft.Data.Sqlite;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Persistence.Tests;

public sealed class SqliteManualDrawerEventTests : IDisposable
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

    [Fact]
    public async Task Queue_is_atomic_pin_free_scoped_idempotent_and_does_not_touch_other_business_sources()
    {
        var store = await Seed(); var before = await Business();
        var receipt = await store.QueueManualDrawerAsync("branch", Command());
        Assert.Equal(before, await Business());
        Assert.Equal(receipt, await store.QueueManualDrawerAsync("branch", Command() with { QueuedAt = Now.AddHours(1) }));
        foreach (var changed in new[] { Command() with { ShiftId = "other" }, Command() with { StoreSessionId = "other" },
                     Command() with { ApproverEmployeeId = "other" }, Command() with { DeviceId = "other" }, Command() with { RequesterEmployeeId = "other" } })
        { await Assert.ThrowsAsync<ManualDrawerConflictException>(() => store.QueueManualDrawerAsync("branch", changed)); }
        Assert.Equal("1:1:1:1", await Scalar("SELECT (SELECT count(*) FROM manual_drawer_events)||':'||(SELECT count(*) FROM manual_drawer_requests)||':'||(SELECT count(*) FROM manual_drawer_audit)||':'||(SELECT count(*) FROM manual_drawer_sync_outbox);"));
        var status = (await Status(store))!; Assert.Equal("Pending", status.Status); Assert.Equal(0, status.AttemptCount); Assert.Equal(receipt, status.Receipt);
        Assert.Null(await store.ReadManualDrawerStatusAsync("other", "requester", "device", receipt.RequestId, Now));
        Assert.Null(await store.ReadManualDrawerStatusAsync("branch", "other", "device", receipt.RequestId, Now));
        Assert.Null(await store.ReadManualDrawerStatusAsync("branch", "requester", "other", receipt.RequestId, Now));
        using var audit = JsonDocument.Parse(await Scalar("SELECT content_json FROM manual_drawer_audit;"));
        Assert.Equal("ManualOpen", audit.RootElement.GetProperty("Kind").GetString());
        Assert.Equal("requester", audit.RootElement.GetProperty("RequesterEmployeeId").GetString());
        Assert.Equal("approver", audit.RootElement.GetProperty("ApproverEmployeeId").GetString());
        var captured = await Scalar("SELECT command_json||receipt_json FROM manual_drawer_requests;");
        Assert.DoesNotContain("\"Pin\"", captured, StringComparison.OrdinalIgnoreCase); Assert.DoesNotContain("\"Reason\"", captured, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("drawer.invalid", JsonSerializer.Serialize(status));
        var bytes = await File.ReadAllBytesAsync(_path); await Status(store); Assert.Equal(bytes, await File.ReadAllBytesAsync(_path));
        Assert.Equal("", await Scalar("PRAGMA foreign_key_check;"));
    }

    [Fact]
    public async Task Concurrent_retries_commit_one_event_and_rollback_leaves_no_partial_event_or_audit()
    {
        var store = await Seed(); var results = await Task.WhenAll(Enumerable.Range(0, 6).Select(_ => store.QueueManualDrawerAsync("branch", Command())));
        Assert.All(results, item => Assert.Equal(results[0], item));
        await Sql("CREATE TRIGGER fixture_outbox_failure BEFORE INSERT ON manual_drawer_sync_outbox BEGIN SELECT RAISE(ABORT,'fixture rollback'); END;");
        await Assert.ThrowsAsync<SqliteException>(() => store.QueueManualDrawerAsync("branch", Command("00000000-0000-4000-8000-000000000002")));
        Assert.Equal("1:1:1:1", await Scalar("SELECT (SELECT count(*) FROM manual_drawer_events)||':'||(SELECT count(*) FROM manual_drawer_requests)||':'||(SELECT count(*) FROM manual_drawer_audit)||':'||(SELECT count(*) FROM manual_drawer_sync_outbox);"));
    }

    [Fact]
    public async Task Fresh_requests_reject_gap_closed_store_wrong_context_and_other_command_collisions_but_replay_survives_close()
    {
        var store = await Seed(); var receipt = await store.QueueManualDrawerAsync("branch", Command());
        await Assert.ThrowsAsync<ManualDrawerConflictException>(() => store.QueueManualDrawerAsync("branch", Command("open")));
        await Assert.ThrowsAsync<ManualDrawerNotReadyException>(() => store.QueueManualDrawerAsync("branch", Command("other") with { ShiftId = "wrong" }));
        await Lifecycle(store, "close", StoreLifecycleAction.CloseShift);
        await Assert.ThrowsAsync<ManualDrawerNotReadyException>(() => store.QueueManualDrawerAsync("branch", Command("other")));
        Assert.Equal(receipt, await store.QueueManualDrawerAsync("branch", Command()));
        await Lifecycle(store, "reopen", StoreLifecycleAction.OpenShift, shift: "shift-two");
        await Assert.ThrowsAsync<ManualDrawerNotReadyException>(() => store.QueueManualDrawerAsync("branch", Command("other")));
        await Lifecycle(store, "close-store", StoreLifecycleAction.CloseStore, 500, "shift-two");
        await Assert.ThrowsAsync<ManualDrawerNotReadyException>(() => store.QueueManualDrawerAsync("branch", Command("other") with { ShiftId = "shift-two" }));
        Assert.Equal("1", await Scalar("SELECT count(*) FROM manual_drawer_events;"));
    }

    [Fact]
    public async Task Checkpoint_is_single_use_frozen_and_terminal_failure_after_start_is_unknown()
    {
        var store = await Seed(); await store.QueueManualDrawerAsync("branch", Command());
        var lease = (await store.ClaimManualDrawerAsync("branch", "worker", Now, TimeSpan.FromMinutes(1)))!;
        Assert.Null(await store.ClaimManualDrawerAsync("branch", "other", Now, TimeSpan.FromMinutes(1)));
        await Assert.ThrowsAsync<InvalidDataException>(() => store.BeginManualDrawerDispatchAsync(lease with { Pulse = new byte[] { 1, 2 } }, Now));
        Assert.True(await store.BeginManualDrawerDispatchAsync(lease, Now)); Assert.False(await store.BeginManualDrawerDispatchAsync(lease, Now));
        Assert.True(await store.CompleteManualDrawerAsync(lease, "Failed", Now));
        Assert.Equal("Unknown", (await Status(store))!.Status); Assert.Equal(1, (await Status(store))!.AttemptCount);
        Assert.False(await store.CompleteManualDrawerAsync(lease, "Dispatched", Now));
        Assert.Null(await store.ClaimManualDrawerAsync("branch", "later", Now.AddHours(1), TimeSpan.FromMinutes(1)));
        Assert.Equal("Pending,Dispatching,Unknown", await Scalar("SELECT group_concat(status) FROM (SELECT status FROM manual_drawer_audit ORDER BY rowid);"));
        Assert.Equal("3", await Scalar("SELECT count(*) FROM manual_drawer_sync_outbox;"));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Expiration_is_terminal_and_stale_worker_cannot_complete_or_reacquire(bool started)
    {
        var store = await Seed(); await store.QueueManualDrawerAsync("branch", Command());
        var lease = (await store.ClaimManualDrawerAsync("branch", "worker", Now, TimeSpan.FromSeconds(1)))!;
        if (started) Assert.True(await store.BeginManualDrawerDispatchAsync(lease, Now));
        Assert.Null(await store.ClaimManualDrawerAsync("branch", "replacement", Now.AddSeconds(2), TimeSpan.FromMinutes(1)));
        Assert.Equal(started ? "Unknown" : "Failed", (await Status(store))!.Status);
        Assert.False(await store.CompleteManualDrawerAsync(lease, started ? "Dispatched" : "Failed", Now.AddSeconds(2)));
    }

    [Theory]
    [InlineData("shift")]
    [InlineData("profile")]
    public async Task Context_or_profile_change_after_queue_blocks_checkpoint_without_starting(string fault)
    {
        var store = await Seed(); await store.QueueManualDrawerAsync("branch", Command());
        var lease = (await store.ClaimManualDrawerAsync("branch", "worker", Now, TimeSpan.FromMinutes(1)))!;
        if (fault == "shift") await Lifecycle(store, "close", StoreLifecycleAction.CloseShift);
        else await Sql("UPDATE printer_profiles SET host='changed.invalid';");
        Assert.False(await store.BeginManualDrawerDispatchAsync(lease, Now));
        Assert.Equal("Failed", (await Status(store))!.Status); Assert.Equal(0, (await Status(store))!.AttemptCount);
    }

    [Theory]
    [InlineData("receipt")]
    [InlineData("kind")]
    [InlineData("profile-hash")]
    [InlineData("status-type")]
    [InlineData("orphan-dispatching")]
    public async Task Corrupt_saved_evidence_fails_closed_without_repair(string fault)
    {
        var store = await Seed(); await store.QueueManualDrawerAsync("branch", Command());
        await Sql(fault switch
        {
            "receipt" => "DROP TRIGGER manual_drawer_requests_no_update; UPDATE manual_drawer_requests SET receipt_json=json_set(receipt_json,'$.ShiftId','other');",
            "kind" => "DROP TRIGGER manual_drawer_audit_no_update; UPDATE manual_drawer_audit SET content_json=json_remove(content_json,'$.Kind');",
            "profile-hash" => "DROP TRIGGER manual_drawer_events_identity_guard; UPDATE manual_drawer_events SET profile_sha256=printf('%064d',0);",
            "status-type" => "PRAGMA ignore_check_constraints=ON; UPDATE manual_drawer_events SET status=CAST(status AS BLOB);",
            _ => "PRAGMA ignore_check_constraints=ON; UPDATE manual_drawer_events SET status='Dispatching',attempt_count=1;"
        });
        var bytes = await File.ReadAllBytesAsync(_path);
        await Assert.ThrowsAsync<InvalidDataException>(() => Status(store));
        await Assert.ThrowsAsync<InvalidDataException>(() => store.QueueManualDrawerAsync("branch", Command()));
        Assert.Equal(bytes, await File.ReadAllBytesAsync(_path));
    }

    [Fact]
    public async Task Schema36_upgrade_preserves_original_print_jobs_attempts_payloads_and_lifecycle()
    {
        var store = await Seed();
        await Sql("""
            INSERT INTO bill_preview_snapshots(snapshot_id,branch_id,request_id,table_session_id,table_id,document_label,content_schema_version,content_json,content_sha256,created_at)
                VALUES('legacy-snapshot','branch','legacy','session','A01','Bill Preview',1,'{}',printf('%064d',0),$time);
            INSERT INTO print_jobs(print_job_id,branch_id,request_id,table_session_id,snapshot_id,purpose,target_station,status,attempt_count,created_at,assigned_printer_id)
                VALUES('legacy-job','branch','legacy','session','legacy-snapshot','BillPreview','Cashier','Unknown',1,$time,'printer');
            INSERT INTO print_attempts(print_attempt_id,print_job_id,printer_id,attempt_number,worker_id,payload_sha256,status,automatic_retry_allowed,started_at,first_byte_at,finished_at)
                VALUES('legacy-attempt','legacy-job','printer',1,'fixture',printf('%064d',0),'Unknown',0,$time,$time,$time);
            INSERT INTO rendered_print_payloads(print_job_id,snapshot_id,printer_id,document_id,payload_bytes,payload_sha256,created_at)
                VALUES('legacy-job','legacy-snapshot','printer','legacy-snapshot',X'1B40',printf('%064d',0),$time);
            """, ("$time", Now.ToString("O")));
        var before = await Business();
        await Sql(LegacySchemaFixture.WithoutManualDrawer("PRAGMA user_version=36;"));
        await store.InitializeAsync(); await store.InitializeAsync();
        Assert.Equal("48", await Scalar("PRAGMA user_version;")); Assert.Equal(before, await Business());
        Assert.Equal("Unknown:1:1", await Scalar("SELECT (SELECT status FROM print_jobs WHERE print_job_id='legacy-job')||':'||(SELECT count(*) FROM print_attempts)||':'||(SELECT count(*) FROM rendered_print_payloads);"));
        Assert.Equal("", await Scalar("PRAGMA foreign_key_check;")); Assert.Equal("ok", await Scalar("PRAGMA integrity_check;"));
        await store.QueueManualDrawerAsync("branch", Command()); Assert.Equal("Pending", (await Status(store))!.Status);
    }

    public void Dispose() { SqliteConnection.ClearAllPools(); foreach (var suffix in new[] { "", "-wal", "-shm" }) { File.Delete(_path + suffix); } }
}

using Microsoft.Data.Sqlite;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Persistence.Tests;

public sealed class SqliteManualDrawerAuditDeliveryTests : IDisposable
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

    private static Task<ManualDrawerAuditDeliveryStatus> Delivery(SqliteTableSessionCommandStore store, DateTimeOffset? now = null,
        string requester = "requester", string device = "device", string branch = "branch") =>
        store.ReadManualDrawerAuditDeliveryAsync(branch, requester, device, now ?? Now);
    private static Task<ManualDrawerAuditLease?> Claim(SqliteTableSessionCommandStore store, string worker = "worker", DateTimeOffset? now = null) =>
        store.ClaimManualDrawerAuditAsync("branch", worker, now ?? Now, TimeSpan.FromMinutes(1));
    private async Task<string> Immutable() => await Scalar("""
        SELECT (SELECT group_concat(status||':'||attempt_count||':'||profile_sha256) FROM manual_drawer_events)||':'||
            (SELECT group_concat(command_json||receipt_json) FROM manual_drawer_requests)||':'||
            (SELECT group_concat(content_json||content_sha256) FROM manual_drawer_audit)||':'||
            (SELECT group_concat(content_json||content_sha256) FROM manual_drawer_sync_outbox);
        """);

    [Fact]
    public async Task Publication_ack_changes_only_delivery_metadata_and_scoped_counts()
    {
        var store = await Seed(); await store.QueueManualDrawerAsync("branch", Command());
        var immutable = await Immutable(); var business = await Business();
        var before = await Delivery(store); Assert.Equal(1, before.PendingCount); Assert.Equal(0, before.LeasedCount);
        var lease = (await Claim(store))!; Assert.Equal(1, lease.AttemptCount);
        Assert.Equal("drawer-sync:" + lease.AuditId, lease.OutboxId); Assert.DoesNotContain("pin", lease.PayloadJson, StringComparison.OrdinalIgnoreCase);
        var active = await Delivery(store); Assert.Equal(1, active.PendingCount); Assert.Equal(1, active.LeasedCount);
        Assert.True(await store.ConfirmManualDrawerAuditAsync(lease, Now.AddSeconds(1)));
        Assert.False(await store.ConfirmManualDrawerAuditAsync(lease, Now.AddSeconds(2)));
        var done = await Delivery(store); Assert.Equal(0, done.PendingCount); Assert.Equal(0, done.LeasedCount); Assert.Equal(1, done.DeliveredCount);
        Assert.Equal(Now.AddSeconds(1), done.LastDeliveredAt); Assert.Null(await Claim(store));
        Assert.Equal(immutable, await Immutable()); Assert.Equal(business, await Business());
        Assert.Equal("Pending", (await Status(store))!.Status); Assert.Equal(0, (await Status(store))!.AttemptCount);
        foreach (var scope in new[] { ("other", "device", "branch"), ("requester", "other", "branch"), ("requester", "device", "other") })
        { var hidden = await Delivery(store, requester: scope.Item1, device: scope.Item2, branch: scope.Item3); Assert.Equal(0, hidden.PendingCount + hidden.DeliveredCount); }
        await Assert.ThrowsAsync<SqliteException>(() => Sql("UPDATE manual_drawer_delivery SET delivered_at=NULL;"));
        await Assert.ThrowsAsync<SqliteException>(() => Sql("DELETE FROM manual_drawer_delivery;"));
    }

    [Fact]
    public async Task Competing_workers_cannot_share_lease_and_restart_recovers_unacknowledged_publication()
    {
        var store = await Seed(); await store.QueueManualDrawerAsync("branch", Command());
        var results = await Task.WhenAll(Claim(store, "one"), Claim(store, "two"));
        var first = Assert.Single(results, x => x is not null)!; Assert.Null(await Claim(store));
        var restarted = new SqliteTableSessionCommandStore(_path); await restarted.InitializeAsync();
        Assert.Null(await Claim(restarted, now: Now.AddSeconds(59)));
        var second = (await Claim(restarted, "new", Now.AddMinutes(1)))!; Assert.Equal(2, second.AttemptCount);
        Assert.Equal(first.OutboxId, second.OutboxId); Assert.NotEqual(first.LeaseId, second.LeaseId);
        Assert.False(await restarted.ConfirmManualDrawerAuditAsync(first, Now.AddMinutes(1)));
        Assert.True(await restarted.ConfirmManualDrawerAuditAsync(second, Now.AddMinutes(1).AddSeconds(1)));
        Assert.Equal(0, (await Status(store))!.AttemptCount);
    }

    [Theory]
    [InlineData(ManualDrawerAuditDeliveryFailure.TransportUnavailable)]
    [InlineData(ManualDrawerAuditDeliveryFailure.CentralRejected)]
    [InlineData(ManualDrawerAuditDeliveryFailure.AcknowledgmentUnavailable)]
    public async Task Retry_retains_exact_audit_and_waits_without_dispatching(ManualDrawerAuditDeliveryFailure failure)
    {
        var store = await Seed(); await store.QueueManualDrawerAsync("branch", Command()); var immutable = await Immutable();
        var first = (await Claim(store))!;
        Assert.True(await store.RetryManualDrawerAuditAsync(first, Now, TimeSpan.FromSeconds(30), failure));
        Assert.Null(await Claim(store, now: Now.AddSeconds(29)));
        var next = (await Claim(store, now: Now.AddSeconds(30)))!;
        Assert.Equal(first.PayloadJson, next.PayloadJson); Assert.Equal(first.PayloadSha256, next.PayloadSha256); Assert.Equal(2, next.AttemptCount);
        Assert.False(await store.RetryManualDrawerAuditAsync(first, Now.AddSeconds(30), TimeSpan.FromSeconds(30), failure));
        Assert.Equal(immutable, await Immutable()); Assert.Equal("Pending", (await Status(store))!.Status);
        Assert.Equal(1, (await Delivery(store)).PendingCount);
    }

    [Fact]
    public async Task Each_transition_has_one_delivery_row_and_publication_does_not_retry_unknown_drawer()
    {
        var store = await Seed(); await store.QueueManualDrawerAsync("branch", Command());
        var physical = (await store.ClaimManualDrawerAsync("branch", "fake", Now, TimeSpan.FromMinutes(1)))!;
        Assert.True(await store.BeginManualDrawerDispatchAsync(physical, Now));
        Assert.True(await store.CompleteManualDrawerAsync(physical, "Unknown", Now));
        var immutable = await Immutable(); Assert.Equal(3, (await Delivery(store)).PendingCount);
        var audits = new List<string>();
        for (var i = 0; i < 3; i++) { var lease = (await Claim(store))!; audits.Add(lease.AuditId); Assert.True(await store.ConfirmManualDrawerAuditAsync(lease, Now)); }
        Assert.EndsWith(":Pending", audits[0]); Assert.EndsWith(":Dispatching", audits[1]); Assert.EndsWith(":Unknown", audits[2]);
        Assert.Equal(3, (await Delivery(store)).DeliveredCount); Assert.Null(await store.ClaimManualDrawerAsync("branch", "again", Now, TimeSpan.FromMinutes(1)));
        Assert.Equal(immutable, await Immutable()); Assert.Equal("Unknown", (await Status(store))!.Status); Assert.Equal(1, (await Status(store))!.AttemptCount);
    }

    [Fact]
    public async Task Metadata_insert_failure_rolls_back_event_ledger_audit_and_sync_outbox()
    {
        var store = await Seed();
        await Sql("CREATE TRIGGER fixture_fail_delivery BEFORE INSERT ON manual_drawer_delivery BEGIN SELECT RAISE(ABORT,'fixture'); END;");
        await Assert.ThrowsAsync<SqliteException>(() => store.QueueManualDrawerAsync("branch", Command()));
        Assert.Equal("0:0:0:0:0", await Scalar("SELECT (SELECT count(*) FROM manual_drawer_events)||':'||(SELECT count(*) FROM manual_drawer_requests)||':'||(SELECT count(*) FROM manual_drawer_audit)||':'||(SELECT count(*) FROM manual_drawer_sync_outbox)||':'||(SELECT count(*) FROM manual_drawer_delivery);"));
    }

    [Fact]
    public async Task Schema37_upgrade_backfills_existing_audits_and_preserves_business_and_immutable_evidence()
    {
        var store = await Seed(); await store.QueueManualDrawerAsync("branch", Command());
        var immutable = await Immutable(); var business = await Business();
        await Sql("DROP TRIGGER manual_drawer_delivery_enqueue; DROP TABLE manual_drawer_delivery; PRAGMA user_version=37;");
        await store.InitializeAsync(); await store.InitializeAsync();
        Assert.Equal("41", await Scalar("PRAGMA user_version;")); Assert.Equal(1, (await Delivery(store)).PendingCount);
        Assert.Equal(immutable, await Immutable()); Assert.Equal(business, await Business());
        Assert.Equal("", await Scalar("PRAGMA foreign_key_check;")); Assert.Equal("ok", await Scalar("PRAGMA integrity_check;"));
        await store.QueueManualDrawerAsync("branch", Command("00000000-0000-4000-8000-000000000002"));
        Assert.Equal(2, (await Delivery(store)).PendingCount);
    }

    [Theory]
    [InlineData("payload")]
    [InlineData("metadata")]
    [InlineData("time")]
    [InlineData("missing")]
    public async Task Corrupt_selected_evidence_fails_closed_without_repair(string fault)
    {
        var store = await Seed(); await store.QueueManualDrawerAsync("branch", Command());
        if (fault == "payload") await Sql("DROP TRIGGER manual_drawer_sync_outbox_no_update; UPDATE manual_drawer_sync_outbox SET content_sha256=printf('%064d',0);");
        else if (fault == "metadata") await Sql("PRAGMA ignore_check_constraints=ON; UPDATE manual_drawer_delivery SET attempt_count=CAST('bad' AS BLOB);");
        else if (fault == "time") await Sql("UPDATE manual_drawer_delivery SET available_at='not-a-time';");
        else await Sql("DROP TRIGGER manual_drawer_delivery_no_delete; DELETE FROM manual_drawer_delivery;");
        var before = await File.ReadAllBytesAsync(_path);
        await Assert.ThrowsAsync<InvalidDataException>(() => Delivery(store));
        await Assert.ThrowsAsync<InvalidDataException>(() => Claim(store));
        Assert.Equal(before, await File.ReadAllBytesAsync(_path));
        Assert.Equal(0, (await Delivery(store, requester: "foreign")).PendingCount);
    }

    [Fact]
    public async Task Invalid_or_altered_leases_and_timings_cannot_acknowledge_audit()
    {
        var store = await Seed(); await store.QueueManualDrawerAsync("branch", Command()); var lease = (await Claim(store))!;
        await Assert.ThrowsAsync<ArgumentException>(() => store.ClaimManualDrawerAuditAsync("branch", "worker", Now, TimeSpan.Zero));
        await Assert.ThrowsAsync<ArgumentException>(() => store.RetryManualDrawerAuditAsync(lease, Now, TimeSpan.Zero, ManualDrawerAuditDeliveryFailure.TransportUnavailable));
        await Assert.ThrowsAsync<InvalidDataException>(() => store.ConfirmManualDrawerAuditAsync(lease with { PayloadJson = "{}" }, Now));
        Assert.False(await store.ConfirmManualDrawerAuditAsync(lease with { LeaseId = Guid.NewGuid().ToString("D") }, Now));
        Assert.False(await store.ConfirmManualDrawerAuditAsync(lease with { BranchId = "other" }, Now));
        Assert.Equal(1, (await Delivery(store)).PendingCount); Assert.True(await store.ConfirmManualDrawerAuditAsync(lease, Now));
    }

    public void Dispose() { SqliteConnection.ClearAllPools(); foreach (var suffix in new[] { "", "-wal", "-shm" }) { File.Delete(_path + suffix); } }
}

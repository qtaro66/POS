using Microsoft.Data.Sqlite;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Persistence.Tests;

public sealed class SqliteManualDrawerAuditDeliveryDetailTests : IDisposable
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

    private static Task<ManualDrawerAuditDeliveryDetail?> Detail(SqliteTableSessionCommandStore store, DateTimeOffset? now = null,
        string requester = "requester", string device = "device", string branch = "branch", string request = "00000000-0000-4000-8000-000000000001") =>
        store.ReadManualDrawerAuditRequestDeliveryAsync(branch, requester, device, request, now ?? Now);
    private static Task<ManualDrawerAuditLease?> Claim(SqliteTableSessionCommandStore store, DateTimeOffset? now = null) =>
        store.ClaimManualDrawerAuditAsync("branch", "publisher", now ?? Now, TimeSpan.FromMinutes(1));

    [Fact]
    public async Task Pending_detail_is_public_scoped_and_does_not_mutate_any_database_bytes()
    {
        var store = await Seed(); var receipt = await store.QueueManualDrawerAsync("branch", Command());
        var before = await File.ReadAllBytesAsync(_path); var business = await Business();
        var detail = (await Detail(store))!; Assert.Equal(1, detail.SchemaVersion); Assert.Equal("branch", detail.BranchId);
        Assert.Equal(Now, detail.AsOf); Assert.Equal(receipt, detail.Receipt); Assert.Equal("Pending", detail.EventStatus); Assert.Equal(0, detail.EventAttemptCount);
        var entry = Assert.Single(detail.Items); Assert.Equal(receipt.DrawerEventId + ":Pending", entry.AuditId);
        Assert.Equal("Pending", entry.EventStatus); Assert.Equal("Pending", entry.DeliveryStatus); Assert.Equal(0, entry.PublicationAttemptCount);
        Assert.Equal(Now, entry.OccurredAt); Assert.Equal(Now, entry.AvailableAt); Assert.Null(entry.LastFailure); Assert.Null(entry.AcknowledgedAt);
        var json = System.Text.Json.JsonSerializer.Serialize(detail);
        foreach (var key in new[] { "Pin", "LeaseId", "LeaseOwner", "PayloadJson", "PayloadSha256", "Printer", "Pulse", "Host", "Port" })
        { Assert.DoesNotContain("\"" + key + "\"", json, StringComparison.OrdinalIgnoreCase); }
        Assert.Null(await Detail(store, requester: "foreign")); Assert.Null(await Detail(store, device: "foreign")); Assert.Null(await Detail(store, branch: "foreign"));
        Assert.Null(await Detail(store, request: "00000000-0000-4000-8000-000000000099"));
        Assert.Equal(business, await Business()); Assert.Equal(before, await File.ReadAllBytesAsync(_path));
        Assert.Equal("39", await Scalar("PRAGMA user_version;"));
    }

    [Fact]
    public async Task Expired_lease_is_observed_as_pending_without_recovering_or_republishing_it()
    {
        var store = await Seed(); await store.QueueManualDrawerAsync("branch", Command()); var lease = (await Claim(store))!;
        var before = await File.ReadAllBytesAsync(_path);
        var active = Assert.Single((await Detail(store))!.Items); Assert.Equal("Leased", active.DeliveryStatus); Assert.Equal(1, active.PublicationAttemptCount);
        var expired = Assert.Single((await Detail(store, Now.AddMinutes(1)))!.Items);
        Assert.Equal("Pending", expired.DeliveryStatus); Assert.Equal(1, expired.PublicationAttemptCount);
        Assert.Equal(lease.LeaseId, await Scalar("SELECT lease_id FROM manual_drawer_delivery;"));
        Assert.Equal(before, await File.ReadAllBytesAsync(_path));
    }

    [Theory]
    [InlineData(ManualDrawerAuditDeliveryFailure.TransportUnavailable)]
    [InlineData(ManualDrawerAuditDeliveryFailure.CentralRejected)]
    [InlineData(ManualDrawerAuditDeliveryFailure.AcknowledgmentUnavailable)]
    public async Task Retry_detail_preserves_bounded_failure_and_backoff_without_claiming_a_lease(ManualDrawerAuditDeliveryFailure failure)
    {
        var store = await Seed(); await store.QueueManualDrawerAsync("branch", Command()); var lease = (await Claim(store))!;
        Assert.True(await store.RetryManualDrawerAuditAsync(lease, Now.AddSeconds(5), TimeSpan.FromSeconds(30), failure));
        var before = await File.ReadAllBytesAsync(_path);
        foreach (var time in new[] { Now.AddSeconds(6), Now.AddMinutes(1) })
        {
            var entry = Assert.Single((await Detail(store, time))!.Items); Assert.Equal("Pending", entry.DeliveryStatus);
            Assert.Equal(failure.ToString(), entry.LastFailure); Assert.Equal(1, entry.PublicationAttemptCount);
            Assert.Equal(Now.AddSeconds(35), entry.AvailableAt); Assert.Null(entry.AcknowledgedAt);
        }
        Assert.Equal("Pending", (await Status(store))!.Status); Assert.Equal(0, (await Status(store))!.AttemptCount);
        Assert.Equal(before, await File.ReadAllBytesAsync(_path));
    }

    [Fact]
    public async Task Acknowledgment_survives_restart_but_does_not_claim_that_a_pending_drawer_was_opened()
    {
        var store = await Seed(); await store.QueueManualDrawerAsync("branch", Command()); var lease = (await Claim(store))!;
        Assert.True(await store.ConfirmManualDrawerAuditAsync(lease, Now.AddSeconds(2)));
        var restarted = new SqliteTableSessionCommandStore(_path); await restarted.InitializeAsync(); var before = await File.ReadAllBytesAsync(_path);
        var detail = (await Detail(restarted, Now.AddMinutes(1)))!; var entry = Assert.Single(detail.Items);
        Assert.Equal("Pending", detail.EventStatus); Assert.Equal(0, detail.EventAttemptCount);
        Assert.Equal("Delivered", entry.DeliveryStatus); Assert.Equal(Now.AddSeconds(2), entry.AcknowledgedAt);
        Assert.Equal(1, entry.PublicationAttemptCount); Assert.Null(entry.LastFailure);
        Assert.Equal(before, await File.ReadAllBytesAsync(_path));
    }

    [Fact]
    public async Task Unknown_physical_outcome_remains_distinct_from_three_acknowledged_audit_transitions()
    {
        var store = await Seed(); await store.QueueManualDrawerAsync("branch", Command());
        var physical = (await store.ClaimManualDrawerAsync("branch", "fake", Now, TimeSpan.FromMinutes(1)))!;
        Assert.True(await store.BeginManualDrawerDispatchAsync(physical, Now)); Assert.True(await store.CompleteManualDrawerAsync(physical, "Unknown", Now));
        var lost = (await Claim(store))!;
        // No durable acknowledgment was recorded. Inspection must not settle or resend it.
        var expired = (await Detail(store, Now.AddMinutes(1)))!; Assert.Equal("Unknown", expired.EventStatus); Assert.Equal(1, expired.EventAttemptCount);
        Assert.Equal(new[] { "Pending", "Dispatching", "Unknown" }, expired.Items.Select(x => x.EventStatus));
        Assert.Equal(1, expired.Items[0].PublicationAttemptCount); Assert.All(expired.Items, x => Assert.Equal("Pending", x.DeliveryStatus));
        var retry = (await Claim(store, Now.AddMinutes(1)))!; Assert.Equal(lost.AuditId, retry.AuditId); Assert.Equal(2, retry.AttemptCount);
        Assert.False(await store.ConfirmManualDrawerAuditAsync(lost, Now.AddMinutes(1)));
        Assert.True(await store.ConfirmManualDrawerAuditAsync(retry, Now.AddMinutes(1)));
        for (var i = 0; i < 2; i++) { var lease = (await Claim(store, Now.AddMinutes(1)))!; Assert.True(await store.ConfirmManualDrawerAuditAsync(lease, Now.AddMinutes(1))); }
        var before = await File.ReadAllBytesAsync(_path); var done = (await Detail(store, Now.AddMinutes(2)))!;
        Assert.Equal("Unknown", done.EventStatus); Assert.Equal(1, done.EventAttemptCount);
        Assert.Equal(3, done.Items.Count); Assert.All(done.Items, x => Assert.Equal("Delivered", x.DeliveryStatus));
        Assert.Equal(2, done.Items[0].PublicationAttemptCount); Assert.All(done.Items.Skip(1), x => Assert.Equal(1, x.PublicationAttemptCount));
        Assert.Equal(before, await File.ReadAllBytesAsync(_path));
    }

    [Theory]
    [InlineData("payload")]
    [InlineData("metadata")]
    [InlineData("missing")]
    [InlineData("receipt")]
    [InlineData("audit")]
    public async Task Selected_corruption_is_unavailable_while_foreign_scope_remains_hidden_and_no_repair_occurs(string fault)
    {
        var store = await Seed(); await store.QueueManualDrawerAsync("branch", Command());
        await Sql(fault switch
        {
            "payload" => "DROP TRIGGER manual_drawer_sync_outbox_no_update; UPDATE manual_drawer_sync_outbox SET content_sha256=printf('%064d',0);",
            "metadata" => "PRAGMA ignore_check_constraints=ON; UPDATE manual_drawer_delivery SET attempt_count=CAST('bad' AS BLOB);",
            "missing" => "DROP TRIGGER manual_drawer_delivery_no_delete; DELETE FROM manual_drawer_delivery;",
            "receipt" => "DROP TRIGGER manual_drawer_requests_no_update; UPDATE manual_drawer_requests SET receipt_json=json_set(receipt_json,'$.ShiftId','other');",
            _ => "DROP TRIGGER manual_drawer_audit_no_update; UPDATE manual_drawer_audit SET content_json=json_remove(content_json,'$.Kind');"
        });
        var before = await File.ReadAllBytesAsync(_path);
        Assert.Null(await Detail(store, requester: "foreign")); Assert.Null(await Detail(store, device: "foreign")); Assert.Null(await Detail(store, branch: "foreign"));
        await Assert.ThrowsAsync<InvalidDataException>(() => Detail(store)); Assert.Equal(before, await File.ReadAllBytesAsync(_path));
    }

    [Theory]
    [InlineData("not-a-guid")]
    [InlineData("AAAAAAAA-0000-4000-8000-000000000001")]
    public async Task Noncanonical_selected_identity_is_rejected_after_visibility_check(string request)
    {
        var store = await Seed(); await store.QueueManualDrawerAsync("branch", Command(request)); var before = await File.ReadAllBytesAsync(_path);
        Assert.Null(await Detail(store, requester: "foreign", request: request));
        await Assert.ThrowsAsync<InvalidDataException>(() => Detail(store, request: request));
        Assert.Equal(before, await File.ReadAllBytesAsync(_path));
    }

    public void Dispose() { SqliteConnection.ClearAllPools(); foreach (var suffix in new[] { "", "-wal", "-shm" }) { File.Delete(_path + suffix); } }
}

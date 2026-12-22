using System.Text.Json;
using Microsoft.Data.Sqlite;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Persistence.Tests;

public sealed partial class SqliteManualDrawerHistoryTests : IDisposable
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
        var store = new SqliteTableSessionCommandStore(_path); await ReadModelDatabaseFixture.InitializeAsync(store);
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
        Assert.Equal("50", await Scalar("PRAGMA user_version;"));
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
        foreach (var forbidden in new[] { "approver", "requester", "drawer.invalid", "LeaseId", "LeaseOwner", "LeaseExpiresAt", "Pulse", "PIN", "Reason", "worker" }) Assert.DoesNotContain(forbidden, json);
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

    private static Task<ManualDrawerHistoryPage> PublicationHistory(SqliteTableSessionCommandStore store, DateTimeOffset at,
        int limit = 20, string? cursor = null, string requester = "requester") =>
        store.ReadManualDrawerHistoryAsync("branch", requester, "device", at, new(limit, cursor));

    private static async Task MakeUnknown(SqliteTableSessionCommandStore store)
    {
        var physical = (await store.ClaimManualDrawerAsync("branch", "physical-fixture", Now, TimeSpan.FromMinutes(1)))!;
        Assert.True(await store.BeginManualDrawerDispatchAsync(physical, Now.AddSeconds(1)));
        Assert.True(await store.CompleteManualDrawerAsync(physical, "Unknown", Now.AddSeconds(2)));
    }

    [Fact]
    public async Task History_publication_acknowledgements_do_not_change_physical_unknown_and_preserve_tick_precision()
    {
        var store = await Seed(); await store.QueueManualDrawerAsync("branch", Command());
        await MakeUnknown(store);
        var ack = Now.AddSeconds(3);
        for (var index = 0; index < 3; index++)
        {
            var lease = (await store.ClaimManualDrawerAuditAsync("branch", "publisher", ack, TimeSpan.FromMinutes(1)))!;
            Assert.True(await store.ConfirmManualDrawerAuditAsync(lease, ack.AddTicks(index)));
        }
        var before = await File.ReadAllBytesAsync(_path); var business = await Business();
        var page = await PublicationHistory(store, Now.AddSeconds(4));
        var item = Assert.Single(page.Items);
        Assert.Equal(1, page.SchemaVersion); Assert.Equal("Unknown", item.Status); Assert.Equal(1, item.AttemptCount);
        Assert.Equal(new ManualDrawerHistoryPublication(3, 0, 3, 0, ack.AddTicks(2)), item.AuditDelivery);
        Assert.Equal(item.Transitions.Count, item.AuditDelivery.TotalCount);
        Assert.Equal(before, await File.ReadAllBytesAsync(_path)); Assert.Equal(business, await Business());
        var json = JsonSerializer.Serialize(item.AuditDelivery);
        foreach (var forbidden in new[] { "PIN", "worker", "LeaseOwner", "AuditId", "Payload", "profile", "approver" })
        { Assert.DoesNotContain(forbidden, json, StringComparison.OrdinalIgnoreCase); }
    }

    [Fact]
    public async Task History_publication_pending_includes_live_leases_and_expired_leases_are_not_recovered_by_read()
    {
        var store = await Seed(); await store.QueueManualDrawerAsync("branch", Command()); await MakeUnknown(store);
        var at = Now.AddSeconds(3);
        var first = (await store.ClaimManualDrawerAuditAsync("branch", "publisher", at, TimeSpan.FromMinutes(1)))!;
        Assert.True(await store.ConfirmManualDrawerAuditAsync(first, at));
        var leased = (await store.ClaimManualDrawerAuditAsync("branch", "publisher", at, TimeSpan.FromMinutes(1)))!;
        var before = await File.ReadAllBytesAsync(_path);
        var live = Assert.Single((await PublicationHistory(store, leased.LeaseExpiresAt.AddTicks(-1))).Items);
        Assert.Equal(new ManualDrawerHistoryPublication(3, 2, 1, 1, at), live.AuditDelivery);
        var expired = Assert.Single((await PublicationHistory(store, leased.LeaseExpiresAt)).Items);
        Assert.Equal(new ManualDrawerHistoryPublication(3, 2, 1, 0, at), expired.AuditDelivery);
        Assert.Equal(before, await File.ReadAllBytesAsync(_path));
        Assert.Equal("Unknown:1", await Scalar("SELECT status||':'||attempt_count FROM manual_drawer_events;"));
    }

    [Fact]
    public async Task History_publication_cursor_keeps_insert_boundary_but_reads_current_acknowledgement_after_restart()
    {
        var store = await Seed();
        await store.QueueManualDrawerAsync("branch", Command(Request(1)));
        await store.QueueManualDrawerAsync("branch", Command(Request(2)));
        var first = await PublicationHistory(store, Now, 1);
        Assert.Equal(Request(2), Assert.Single(first.Items).Receipt.RequestId);
        Assert.Equal(new ManualDrawerHistoryPublication(1, 1, 0, 0, null), first.Items[0].AuditDelivery);
        var lease = (await store.ClaimManualDrawerAuditAsync("branch", "publisher", Now, TimeSpan.FromMinutes(1)))!;
        Assert.Contains(Request(1), lease.AuditId);
        Assert.True(await store.ConfirmManualDrawerAuditAsync(lease, Now.AddTicks(1)));
        await store.QueueManualDrawerAsync("branch", Command(Request(3)));
        var before = await File.ReadAllBytesAsync(_path);
        var restarted = new SqliteTableSessionCommandStore(_path);
        var next = await PublicationHistory(restarted, Now.AddSeconds(1), 1, first.NextCursor);
        Assert.Equal(Request(1), Assert.Single(next.Items).Receipt.RequestId);
        Assert.Equal(new ManualDrawerHistoryPublication(1, 0, 1, 0, Now.AddTicks(1)), next.Items[0].AuditDelivery);
        Assert.Null(next.NextCursor);
        var refresh = await PublicationHistory(restarted, Now.AddSeconds(1), 1);
        Assert.Equal(Request(3), Assert.Single(refresh.Items).Receipt.RequestId);
        Assert.Equal(1, refresh.Items[0].AuditDelivery.PendingCount);
        Assert.Equal(before, await File.ReadAllBytesAsync(_path));
    }

    [Theory]
    [InlineData("missing")]
    [InlineData("timestamp")]
    [InlineData("hash")]
    public async Task History_publication_corruption_fails_closed_only_for_selected_owner_and_does_not_repair(string fault)
    {
        var store = await Seed(); await store.QueueManualDrawerAsync("branch", Command());
        await store.QueueManualDrawerAsync("branch", Command(Request(99)) with { RequesterEmployeeId = "foreign" });
        var corruption = fault switch
        {
            "missing" => "DROP TRIGGER manual_drawer_delivery_no_delete; DELETE FROM manual_drawer_delivery WHERE outbox_id LIKE '%000000000099%';",
            "timestamp" => "UPDATE manual_drawer_delivery SET available_at='private-invalid-time' WHERE outbox_id LIKE '%000000000099%';",
            _ => "DROP TRIGGER manual_drawer_sync_outbox_no_update; UPDATE manual_drawer_sync_outbox SET content_sha256=printf('%064d',0) WHERE outbox_id LIKE '%000000000099%';"
        };
        await Sql(corruption); var before = await File.ReadAllBytesAsync(_path);
        Assert.Equal(new ManualDrawerHistoryPublication(1, 1, 0, 0, null), Assert.Single((await History(store)).Items).AuditDelivery);
        await Assert.ThrowsAsync<InvalidDataException>(() => PublicationHistory(store, Now, requester: "foreign"));
        Assert.Empty((await History(store, requester: "missing")).Items);
        Assert.Empty((await History(store, device: "foreign")).Items);
        Assert.Empty((await History(store, branch: "foreign")).Items);
        Assert.Equal(before, await File.ReadAllBytesAsync(_path));
    }

    public void Dispose() { SqliteConnection.ClearAllPools(); foreach (var suffix in new[] { "", "-wal", "-shm" }) { File.Delete(_path + suffix); } }
}

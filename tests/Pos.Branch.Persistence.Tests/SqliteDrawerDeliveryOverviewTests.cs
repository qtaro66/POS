using System.Text.Json;
using Microsoft.Data.Sqlite;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Persistence.Tests;

public sealed class SqliteDrawerDeliveryOverviewTests : IDisposable
{
    private readonly string _path = Path.Combine(Path.GetTempPath(), "drawer-overview-" + Guid.NewGuid().ToString("N") + ".db");
    private readonly HashSet<string> _seeded = [];
    private static readonly DateTimeOffset Now = new(2026, 12, 2, 3, 0, 0, TimeSpan.Zero);
    private SqliteTableSessionCommandStore Store => new(_path);
    private Task<BranchDeliverySnapshot> Read(DateTimeOffset? now = null, string branch = "branch") => new SqliteBranchDeliveryOverviewQuery(_path).ReadAsync(branch, now ?? Now);
    private async Task Sql(string sql, params (string Name, object? Value)[] parameters)
    {
        await using var connection = new SqliteConnection($"Data Source={_path};Pooling=False;Foreign Keys=True"); await connection.OpenAsync();
        using var command = connection.CreateCommand(); command.CommandText = sql;
        foreach (var (name, value) in parameters) { command.Parameters.AddWithValue(name, value ?? DBNull.Value); }
        await command.ExecuteNonQueryAsync();
    }
    private async Task Queue(string request = "00000000-0000-4000-8000-000000000001", string branch = "branch")
    {
        var store = Store; await ReadModelDatabaseFixture.InitializeAsync(store);
        if (_seeded.Add(branch))
        {
            await store.ExecuteStoreLifecycleAsync(branch, new("open-" + branch, "store", "shift", StoreLifecycleAction.OpenStore, 0,
                new("requester", "device", Now, new(2026, 12, 2))));
            await Sql("""
                INSERT INTO printer_profiles(printer_id,branch_id,display_name,production_station_id,host,port,protocol,
                    compatibility_profile_id,manufacturer,model,paper_width_millimeters,dpi,printable_width_dots,
                    render_mode,thai_encoding_mode,status_mode,supports_cash_drawer,drawer_pulse_command_hex,
                    connect_timeout_ms,send_timeout_ms,maximum_automatic_retries_before_send,automatic_retry_backoff_ms,is_active,updated_at)
                VALUES($printer,$branch,'Cashier','Cashier','fixture.invalid',9100,'RawTcpEscPos','configured','Test','Fixture',
                    80,203,576,'BitmapRaster','UnicodeRaster','Unsupported',1,'1B700019FA',2000,10000,0,1000,1,$now);
                """, ("$printer", "printer-" + branch), ("$branch", branch), ("$now", Now.ToString("O")));
        }
        await store.QueueManualDrawerAsync(branch, new(request, "store", "shift", "device", "requester", "approver", Now));
    }
    private async Task<string> Fingerprint()
    {
        await using var connection = new SqliteConnection($"Data Source={_path};Pooling=False;Mode=ReadOnly"); await connection.OpenAsync();
        var result = new List<string>();
        foreach (var table in new[] { "manual_drawer_events", "manual_drawer_requests", "manual_drawer_audit", "manual_drawer_sync_outbox", "manual_drawer_delivery", "cash_sales", "print_jobs", "cloud_sync_outbox" })
        {
            using var command = connection.CreateCommand(); command.CommandText = "SELECT * FROM " + table + " ORDER BY rowid;";
            await using var reader = await command.ExecuteReaderAsync();
            while (await reader.ReadAsync()) { result.Add(JsonSerializer.Serialize(Enumerable.Range(0, reader.FieldCount).Select(i => reader.GetValue(i)).ToArray())); }
        }
        return string.Join("|", result);
    }
    [Fact]
    public async Task Drawer_pending_alone_prevents_no_history_and_acknowledgement_sets_current_without_mutating_read()
    {
        await Queue();
        var before = await Fingerprint(); var pending = await Read();
        Assert.Equal("Pending", pending.State); Assert.Null(pending.LastConfirmedAt);
        Assert.Equal(1, pending.DrawerAudits!.PendingCount); Assert.Equal(1, pending.DrawerAudits.TotalCount);
        Assert.Equal(0, pending.TableEvents.TotalCount); Assert.Equal(0, pending.ClosingReports.TotalCount);
        Assert.Equal(before, await Fingerprint());
        var lease = Assert.IsType<ManualDrawerAuditLease>(await Store.ClaimManualDrawerAuditAsync("branch", "worker", Now, TimeSpan.FromMinutes(1)));
        Assert.True(await Store.ConfirmManualDrawerAuditAsync(lease, Now.AddTicks(1)));
        before = await Fingerprint(); var current = await Read(Now.AddSeconds(1));
        Assert.Equal("Current", current.State); Assert.Equal(Now.AddTicks(1), current.LastConfirmedAt);
        Assert.Equal(1, current.DrawerAudits!.DeliveredCount); Assert.Equal(0, current.DrawerAudits.PendingCount);
        Assert.Equal(before, await Fingerprint());
    }
    [Fact]
    public async Task Acknowledged_table_does_not_hide_pending_drawer_and_drawer_ack_competes_at_tick_precision()
    {
        await Queue();
        await Sql("""
            INSERT INTO cloud_sync_outbox(outbox_id,branch_id,request_id,table_session_id,action,table_version,created_at,processing_status,branch_sequence,successfully_sent_at)
            VALUES('table','branch','table','table','OpenTable',1,$now,'Pending',1,$ack);
            """, ("$now", Now.ToString("O")), ("$ack", Now.AddTicks(1).ToString("O")));
        var pending = await Read(); Assert.Equal("Pending", pending.State); Assert.Equal(Now.AddTicks(1), pending.LastConfirmedAt);
        var lease = Assert.IsType<ManualDrawerAuditLease>(await Store.ClaimManualDrawerAuditAsync("branch", "worker", Now, TimeSpan.FromMinutes(1)));
        Assert.True(await Store.ConfirmManualDrawerAuditAsync(lease, Now.AddTicks(2)));
        var current = await Read(); Assert.Equal("Current", current.State); Assert.Equal(Now.AddTicks(2), current.LastConfirmedAt);
    }
    [Fact]
    public async Task Drawer_publication_substates_are_disjoint_and_expiry_uses_exact_ticks()
    {
        foreach (var id in Enumerable.Range(1, 4)) { await Queue("00000000-0000-4000-8000-" + id.ToString("D12")); }
        Assert.NotNull(await Store.ClaimManualDrawerAuditAsync("branch", "expired", Now, TimeSpan.FromMinutes(1)));
        Assert.NotNull(await Store.ClaimManualDrawerAuditAsync("branch", "active", Now.AddTicks(1), TimeSpan.FromMinutes(1)));
        var retry = Assert.IsType<ManualDrawerAuditLease>(await Store.ClaimManualDrawerAuditAsync("branch", "retry", Now, TimeSpan.FromMinutes(1)));
        Assert.True(await Store.RetryManualDrawerAuditAsync(retry, Now, TimeSpan.FromMinutes(1).Add(TimeSpan.FromTicks(1)), ManualDrawerAuditDeliveryFailure.AcknowledgmentUnavailable));
        var before = await Fingerprint(); var view = (await Read(Now.AddMinutes(1))).DrawerAudits!;
        Assert.Equal(4, view.PendingCount); Assert.Equal(1, view.InFlightCount); Assert.Equal(1, view.ExpiredLeaseCount);
        Assert.Equal(1, view.DelayedCount); Assert.Equal(0, view.UnknownCount); Assert.Equal(Now, view.OldestPendingAt);
        Assert.Equal(before, await Fingerprint());
    }
    [Fact]
    public async Task Physical_unknown_is_not_unknown_publication_and_read_never_claims_a_drawer()
    {
        await Queue();
        var physical = Assert.IsType<ManualDrawerLease>(await Store.ClaimManualDrawerAsync("branch", "checkpoint", Now, TimeSpan.FromMinutes(1)));
        Assert.True(await Store.BeginManualDrawerDispatchAsync(physical, Now));
        Assert.True(await Store.CompleteManualDrawerAsync(physical, "Unknown", Now));
        var before = await Fingerprint(); var view = await Read();
        Assert.Equal(3, view.DrawerAudits!.PendingCount); Assert.Equal(0, view.DrawerAudits.UnknownCount);
        Assert.Equal(before, await Fingerprint());
        var status = await Store.ReadManualDrawerStatusAsync("branch", "requester", "device", "00000000-0000-4000-8000-000000000001", Now);
        Assert.Equal("Unknown", status!.Status); Assert.Equal(1, status.AttemptCount);
    }
    [Fact]
    public async Task Foreign_corruption_is_not_read_or_used_for_local_state()
    {
        await Queue(); await Queue(branch: "foreign");
        await Sql("UPDATE manual_drawer_delivery SET available_at='not-a-time' WHERE outbox_id IN (SELECT o.outbox_id FROM manual_drawer_sync_outbox o JOIN manual_drawer_audit a ON a.audit_id=o.audit_id JOIN manual_drawer_events e ON e.drawer_event_id=a.drawer_event_id WHERE e.branch_id='foreign');");
        var own = await Read(); Assert.Equal("Pending", own.State); Assert.Equal(1, own.DrawerAudits!.TotalCount);
        await Assert.ThrowsAsync<InvalidDataException>(() => Read(branch: "foreign"));
        Assert.Equal("NoHistory", (await Read(branch: "missing")).State);
    }
    [Fact]
    public async Task Missing_scoped_delivery_fails_closed_but_foreign_missing_delivery_is_ignored()
    {
        await Queue(); await Queue(branch: "foreign");
        await Sql("DROP TRIGGER manual_drawer_delivery_no_delete; DELETE FROM manual_drawer_delivery WHERE outbox_id IN (SELECT o.outbox_id FROM manual_drawer_sync_outbox o JOIN manual_drawer_audit a ON a.audit_id=o.audit_id JOIN manual_drawer_events e ON e.drawer_event_id=a.drawer_event_id WHERE e.branch_id='foreign');");
        Assert.Equal(1, (await Read()).DrawerAudits!.TotalCount);
        await Sql("DELETE FROM manual_drawer_delivery;");
        await Assert.ThrowsAsync<InvalidDataException>(() => Read());
    }
    [Fact]
    public async Task Missing_drawer_source_is_not_a_successful_partial_snapshot()
    {
        await Store.InitializeAsync(); await Sql("DROP TABLE manual_drawer_delivery;");
        await Assert.ThrowsAsync<SqliteException>(() => Read());
    }
    [Fact]
    public async Task Missing_initial_audit_is_not_silently_omitted_and_foreign_damage_is_ignored()
    {
        await Queue(); await Queue(branch: "foreign");
        await Sql("PRAGMA foreign_keys=OFF; DROP TRIGGER manual_drawer_audit_no_delete; DELETE FROM manual_drawer_audit WHERE drawer_event_id IN (SELECT drawer_event_id FROM manual_drawer_events WHERE branch_id='foreign');");
        Assert.Equal(1, (await Read()).DrawerAudits!.PendingCount);
        await Assert.ThrowsAsync<InvalidDataException>(() => Read(branch: "foreign"));
        await Sql("PRAGMA foreign_keys=OFF; DELETE FROM manual_drawer_audit WHERE status='Pending';");
        var before = await Fingerprint();
        await Assert.ThrowsAsync<InvalidDataException>(() => Read()); Assert.Equal(before, await Fingerprint());
    }
    [Fact]
    public async Task Missing_scoped_request_ledger_is_unavailable_and_never_repaired()
    {
        await Queue(); await Sql("DROP TRIGGER manual_drawer_requests_no_delete; DELETE FROM manual_drawer_requests;");
        var before = await Fingerprint();
        await Assert.ThrowsAsync<InvalidDataException>(() => Read()); Assert.Equal(before, await Fingerprint());
    }
    [Fact]
    public async Task Corrupt_scoped_timestamp_fails_closed_without_writing_or_exposing_source()
    {
        await Queue(); await Sql("UPDATE manual_drawer_delivery SET available_at='private-corruption';");
        var before = await Fingerprint();
        var error = await Assert.ThrowsAsync<InvalidDataException>(() => Read());
        Assert.DoesNotContain("private", error.Message); Assert.Equal(before, await Fingerprint());
    }
    [Fact]
    public async Task Unknown_publication_failure_is_counted_but_never_exposed()
    {
        await Queue();
        await Sql("PRAGMA ignore_check_constraints=ON; UPDATE manual_drawer_delivery SET attempt_count=1,last_failure='private-failure';");
        var view = await Read(); Assert.Equal(1, view.DrawerAudits!.UnknownCount); Assert.Equal("Pending", view.State);
        Assert.DoesNotContain("private", JsonSerializer.Serialize(view));
    }
    public void Dispose()
    {
        SqliteConnection.ClearAllPools();
        foreach (var suffix in new[] { "", "-wal", "-shm" }) { File.Delete(_path + suffix); }
    }
}

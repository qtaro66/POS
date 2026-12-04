using Microsoft.Data.Sqlite;
using Pos.Application.TableSessions;
using Pos.Printing.Abstractions;

namespace Pos.Branch.Infrastructure.Sqlite.Tests;

public sealed partial class SqliteTableSessionCommandStoreTests
{
    [Fact]
    public async Task Notice_status_read_is_historical_branch_scoped_and_never_creates_a_missing_database()
    {
        await using var db = new TemporaryDatabase();
        await Assert.ThrowsAsync<SqliteException>(() => new SqliteTableSessionCommandStore(db.Path).ReadTransferNoticeStatusAsync("BRANCH-01", "MOVE-1"));
        Assert.False(File.Exists(db.Path));
        var store = await db.CreateStoreAsync(); await MoveRegistry(db);
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        await Service(store).ChangeTableAsync(Move());
        var status = await store.ReadTransferNoticeStatusAsync("BRANCH-01", "MOVE-1");
        Assert.NotNull(status); Assert.False(status.DispatchEnabled); Assert.Single(status.Jobs);
        Assert.Null(await store.ReadTransferNoticeStatusAsync("BRANCH-02", "MOVE-1"));
        await Service(store).CloseTableAsync(new(Metadata("CLOSE", "TS-1"), 2, "Empty"));
        Assert.Equal("A04", (await store.ReadTransferNoticeStatusAsync("BRANCH-01", "MOVE-1"))!.SourceTableId);
        Assert.Equal("A05", (await store.ReadTransferNoticeStatusAsync("BRANCH-01", "MOVE-1"))!.DestinationTableId);
        Assert.Equal("PrintQueued", (await store.ReadTransferNoticeStatusAsync("BRANCH-01", "MOVE-1"))!.Jobs[0].Status);
    }

    [Fact]
    public async Task Notice_empty_move_atomically_freezes_actor_context_and_one_cashier_job_with_stable_replay()
    {
        await using var db = new TemporaryDatabase(); var store = await db.CreateStoreAsync(); await MoveRegistry(db);
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        var request = Move(); var first = await Service(store).ChangeTableAsync(request);
        Assert.Equal(BranchCommandOutcome.BranchAccepted, first.Outcome);
        Assert.Equal("TRF-000001", await db.ScalarAsync<string>("SELECT transfer_event_id FROM transfer_notice_events;"));
        var eventJson = await db.ScalarAsync<string>("SELECT event_json FROM transfer_notice_events;");
        Assert.Contains("EMPLOYEE-01", eventJson); Assert.Contains("DEVICE-01", eventJson);
        var json = await db.ScalarAsync<string>("SELECT content_json FROM transfer_notice_outbox;");
        var document = TransferNoticeDocuments.Parse(json);
        Assert.Empty(document.Lines); Assert.Null(document.TargetStationId);
        Assert.Equal("A04", document.SourceTableId); Assert.Equal("A05", document.DestinationTableId);
        Assert.DoesNotContain("EMPLOYEE-01", json); Assert.DoesNotContain("DEVICE-01", json);
        var jobId = await db.ScalarAsync<string>("SELECT print_job_id FROM transfer_notice_outbox;");
        Assert.Equal(first, await Service(new SqliteTableSessionCommandStore(db.Path)).ChangeTableAsync(request));
        Assert.Equal(jobId, await db.ScalarAsync<string>("SELECT print_job_id FROM transfer_notice_outbox;"));
        Assert.Equal(2L, await db.ScalarAsync<long>("SELECT next_sequence FROM transfer_notice_sequences;"));
        Assert.Equal(0L, await db.CountAsync("print_jobs"));
    }

    [Fact]
    public async Task Notice_snapshots_captured_routing_options_notes_and_active_quantities_without_rewriting_order_jobs()
    {
        await using var db = new TemporaryDatabase(); var store = await db.CreateStoreAsync(new SqliteBillPreviewContentSource());
        await MoveRegistry(db); await db.SeedCatalogAsync("BRANCH-01", "MASTER-1");
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        await Service(store).SubmitOrderAsync(SubmitCommand("ORDER-1", "BATCH-1"));
        await db.ExecuteAsync("UPDATE order_lines SET original_quantity=3,active_quantity=2,comment='Saved note'; UPDATE master_data_sellable_items SET production_station_id='CHANGED';");
        var lineId = await db.ScalarAsync<string>("SELECT order_line_id FROM order_lines;");
        var before = await db.ScalarAsync<string>("SELECT content_json FROM production_order_snapshots;");
        var request = Move() with { NotificationSelections = [new(lineId, 1)] };
        Assert.Equal(BranchCommandOutcome.BranchAccepted, (await Service(store).ChangeTableAsync(request)).Outcome);
        Assert.Equal(2L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_outbox;"));
        var cashier = TransferNoticeDocuments.Parse(await db.ScalarAsync<string>("SELECT content_json FROM transfer_notice_outbox WHERE target_station_id IS NULL;"));
        var line = Assert.Single(cashier.Lines);
        Assert.Equal(2, line.OriginalQuantity); Assert.Equal(2, line.MovedQuantity); Assert.Equal(1, line.NotifyQuantity);
        Assert.Equal("KITCHEN-HOT", line.ProductionStationId); Assert.Equal("Saved note", line.Comment); Assert.NotEmpty(line.Options);
        Assert.Equal(before, await db.ScalarAsync<string>("SELECT content_json FROM production_order_snapshots;"));
        Assert.Equal(1L, await db.CountAsync("print_jobs"));
        await db.ExecuteAsync("UPDATE order_lines SET comment='Later note';");
        Assert.Equal("Saved note", TransferNoticeDocuments.Parse(await db.ScalarAsync<string>("SELECT content_json FROM transfer_notice_outbox WHERE target_station_id IS NULL;")).Lines[0].Comment);
        await Assert.ThrowsAsync<BranchCommandRequestIdConflictException>(() => Service(store).ChangeTableAsync(request with { NotificationSelections = [new(lineId, 0)] }));
    }

    [Fact]
    public async Task Notice_deselection_keeps_cashier_only_and_invalid_selection_rejection_creates_no_event_or_sequence()
    {
        await using var db = new TemporaryDatabase(); var store = await db.CreateStoreAsync(); await MoveRegistry(db);
        await db.SeedCatalogAsync("BRANCH-01", "MASTER-1");
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        await Service(store).SubmitOrderAsync(SubmitCommand("ORDER-1", "BATCH-1"));
        var line = await db.ScalarAsync<string>("SELECT order_line_id FROM order_lines;");
        foreach (var selection in new[] { new TransferNotificationSelection("OTHER-SESSION-LINE", 1), new TransferNotificationSelection(line, 99) })
        {
            var request = Move("BAD-" + selection.OrderLineId) with { NotificationSelections = [selection] };
            var result = await Service(store).ChangeTableAsync(request);
            Assert.Equal("InvalidTransferNotificationSelection", result.ErrorCode);
            Assert.Equal(result, await Service(store).ChangeTableAsync(request));
        }
        Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_events;"));
        Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_sequences;"));
        var deselected = Move() with { NotificationSelections = [] };
        Assert.Equal(BranchCommandOutcome.BranchAccepted, (await Service(store).ChangeTableAsync(deselected)).Outcome);
        Assert.Equal(1L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_outbox;"));
        Assert.Equal(0, TransferNoticeDocuments.Parse(await db.ScalarAsync<string>("SELECT content_json FROM transfer_notice_outbox;")).Lines[0].NotifyQuantity);
    }

    [Theory]
    [InlineData("transfer_notice_events")]
    [InlineData("transfer_notice_outbox")]
    [InlineData("cloud_sync_outbox")]
    public async Task Notice_failure_rolls_back_move_binding_sequence_audit_and_all_notice_jobs(string table)
    {
        await using var db = new TemporaryDatabase(); var store = await db.CreateStoreAsync(); await MoveRegistry(db);
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        await db.ExecuteAsync($"CREATE TRIGGER fail_notice BEFORE INSERT ON {table} BEGIN SELECT RAISE(ABORT,'injected'); END;");
        await Assert.ThrowsAsync<SqliteException>(() => Service(store).ChangeTableAsync(Move()));
        Assert.Equal("A04", await db.ScalarAsync<string>("SELECT table_id FROM table_sessions;"));
        foreach (var empty in new[] { "transfer_notice_events", "transfer_notice_outbox", "transfer_notice_sequences", "change_table_requests" }) Assert.Equal(0L, await db.ScalarAsync<long>($"SELECT COUNT(*) FROM {empty};"));
        Assert.Equal(1L, await db.CountAsync("table_session_audit")); Assert.Equal(1L, await db.CountAsync("command_receipts"));
        await db.ExecuteAsync("DROP TRIGGER fail_notice;");
        Assert.Equal(BranchCommandOutcome.BranchAccepted, (await Service(store).ChangeTableAsync(Move())).Outcome);
        Assert.Equal("TRF-000001", await db.ScalarAsync<string>("SELECT transfer_event_id FROM transfer_notice_events;"));
    }

    [Fact]
    public async Task Notice_events_and_document_content_are_immutable_but_status_failure_never_reverses_movement()
    {
        await using var db = new TemporaryDatabase(); var store = await db.CreateStoreAsync(); await MoveRegistry(db);
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        await Service(store).ChangeTableAsync(Move());
        foreach (var sql in new[] { "UPDATE transfer_notice_events SET event_json='{}';", "DELETE FROM transfer_notice_events;", "UPDATE transfer_notice_outbox SET content_json='{}';", "DELETE FROM transfer_notice_outbox;" }) await Assert.ThrowsAsync<SqliteException>(() => db.ExecuteAsync(sql));
        await db.ExecuteAsync("UPDATE transfer_notice_outbox SET status='Failed';");
        Assert.Equal("A05", await db.ScalarAsync<string>("SELECT table_id FROM table_sessions;"));
        await Service(store).ChangeTableAsync(Move());
        Assert.Equal("Failed", await db.ScalarAsync<string>("SELECT status FROM transfer_notice_outbox;"));
    }

    [Fact]
    public async Task Notice_migration41_preserves_existing_move_replay_without_backfilling_unrecorded_events()
    {
        await using var db = new TemporaryDatabase(); var store = await db.CreateStoreAsync(); await MoveRegistry(db);
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        var first = await Service(store).ChangeTableAsync(Move());
        await db.ExecuteAsync("DROP TABLE transfer_notice_outbox; DROP TABLE transfer_notice_events; DROP TABLE transfer_notice_sequences; PRAGMA user_version=41;");
        await store.InitializeAsync(); await store.InitializeAsync();
        Assert.Equal(42L, await db.ScalarAsync<long>("PRAGMA user_version;"));
        Assert.Equal(first, await Service(store).ChangeTableAsync(Move()));
        Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_events;"));
        Assert.True(SqliteBranchOrderingReadinessProbe.IsReady(db.Path));
        await db.ExecuteAsync("DROP TABLE transfer_notice_outbox;");
        Assert.False(SqliteBranchOrderingReadinessProbe.IsReady(db.Path));
    }

    [Theory]
    [InlineData("BRANCH-01")]
    [InlineData("BRANCH-02")]
    public async Task Notice_sequences_are_branch_scoped_and_same_request_ids_do_not_cross_branches(string branch)
    {
        await using var db = new TemporaryDatabase(); var store = await db.CreateStoreAsync(); await MoveRegistry(db);
        await new SqliteTableRegistryStore(db.Path).ApplyAsync(new(1, "BRANCH-02", "MASTER-1", [new("A04", "Source", null, 0), new("A05", "Destination", null, 1)]), default);
        foreach (var current in new[] { "BRANCH-01", "BRANCH-02" })
        {
            await Service(store).OpenTableAsync(new(Metadata("OPEN-1", "TS-1", current), Pos.Domain.TableSessions.TableId.From("A04")));
            await Service(store).ChangeTableAsync(Move() with { Metadata = Metadata("MOVE-1", "TS-1", current) });
        }
        Assert.Equal(2L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_events WHERE transfer_event_id='TRF-000001';"));
        Assert.Equal(1L, await db.ScalarAsync<long>($"SELECT COUNT(*) FROM transfer_notice_outbox WHERE branch_id='{branch}';"));
    }
}

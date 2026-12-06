using Microsoft.Data.Sqlite;
using Pos.Application.TableSessions;
using Pos.Domain.TableSessions;

namespace Pos.Branch.Infrastructure.Sqlite.Tests;

public sealed partial class SqliteTableSessionCommandStoreTests
{
    private static ChangeTableCommand Move(string id = "MOVE-1", string session = "TS-1", string destination = "A05", long version = 1) =>
        new(Metadata(id, session), version, TableId.From(destination), "Guest moved");

    private static Task MoveRegistry(TemporaryDatabase database) => new SqliteTableRegistryStore(database.Path).ApplyAsync(
        new(1, "BRANCH-01", "MASTER-1", [new("A04", "Source", null, 0), new("A05", "Destination", null, 1), new("A06", "Other", null, 2)]), default);

    [Theory]
    [InlineData("BRANCH-01", true)]
    [InlineData("BRANCH-02", false)]
    public async Task Change_table_cash_request_namespace_is_branch_scoped(string cashBranch, bool conflict)
    {
        await using var db = new TemporaryDatabase(); var store = await db.CreateStoreAsync(); await MoveRegistry(db);
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        await Service(store).OpenTableAsync(new(Metadata("OPEN-2", "TS-2", cashBranch), TableId.From("A06")));
        await db.ExecuteAsync($"INSERT INTO cash_sales VALUES ('{cashBranch}','MOVE-1','TS-2','{{}}','{{}}');");
        if (conflict)
        {
            await Assert.ThrowsAsync<BranchCommandRequestIdConflictException>(() => Service(store).ChangeTableAsync(Move()));
            Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM change_table_requests;"));
        }
        else Assert.Equal(BranchCommandOutcome.BranchAccepted, (await Service(store).ChangeTableAsync(Move())).Outcome);
        Assert.Equal("{}", await db.ScalarAsync<string>("SELECT result_json FROM cash_sales;"));
    }

    [Fact]
    public async Task Change_table_after_payment_request_cancellation_keeps_old_preview_and_print_jobs()
    {
        await using var db = new TemporaryDatabase(); var store = await db.CreateStoreAsync(new SqliteBillPreviewContentSource());
        await MoveRegistry(db); await db.SeedCatalogAsync("BRANCH-01", "MASTER-1");
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        await Service(store).SubmitOrderAsync(SubmitCommand("ORDER-1", "BATCH-1"));
        await Service(store).RequestPaymentAsync(PaymentCommand("PAY-1", "TS-1", 1));
        await Service(store).CancelPaymentRequestAsync(new(Metadata("CANCEL-PAY", "TS-1"), 2));
        var preview = await db.ScalarAsync<string>("SELECT content_json FROM bill_preview_snapshots;");
        var jobs = await db.CountAsync("print_jobs");
        Assert.Equal(BranchCommandOutcome.BranchAccepted, (await Service(store).ChangeTableAsync(Move(version: 3))).Outcome);
        Assert.Equal(preview, await db.ScalarAsync<string>("SELECT content_json FROM bill_preview_snapshots;"));
        Assert.Equal(jobs, await db.CountAsync("print_jobs"));
        Assert.Equal(BranchCommandOutcome.BranchAccepted, (await Service(store).RequestPaymentAsync(PaymentCommand("PAY-2", "TS-1", 4))).Outcome);
        Assert.Equal(2L, await db.CountAsync("bill_preview_snapshots"));
    }

    [Fact]
    public async Task Change_table_missing_session_and_missing_active_master_are_durable_rejections()
    {
        await using var db = new TemporaryDatabase(); var store = await db.CreateStoreAsync(); await MoveRegistry(db);
        Assert.Equal("TableSessionNotFound", (await Service(store).ChangeTableAsync(Move())).ErrorCode);
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        await db.ExecuteAsync("UPDATE master_data_packages SET lifecycle_status='Previous';");
        Assert.Equal("ActiveMasterDataUnavailable", (await Service(store).ChangeTableAsync(Move("MOVE-2"))).ErrorCode);
        Assert.Equal("A04", await db.ScalarAsync<string>("SELECT table_id FROM table_sessions;"));
        Assert.Equal(1L, await db.CountAsync("table_session_audit"));
    }

    [Fact]
    public async Task Change_table_preserves_session_items_policy_and_old_production_snapshot_with_durable_audit()
    {
        await using var db = new TemporaryDatabase();
        var store = await db.CreateStoreAsync(new SqliteBillPreviewContentSource());
        await MoveRegistry(db); await db.SeedCatalogAsync("BRANCH-01", "MASTER-1");
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        await Service(store).SubmitOrderAsync(SubmitCommand("ORDER-1", "BATCH-1"));
        var production = await db.ScalarAsync<string>("SELECT content_json FROM production_order_snapshots LIMIT 1;");
        var policy = await db.ScalarAsync<string>("SELECT master_data_version FROM table_session_billing_policy;");
        var receipt = await Service(store).ChangeTableAsync(Move());
        Assert.Equal(BranchCommandOutcome.BranchAccepted, receipt.Outcome); Assert.Equal(2, receipt.TableVersion);
        Assert.Equal("A05", await db.ScalarAsync<string>("SELECT table_id FROM table_sessions;"));
        Assert.Equal(1L, await db.CountAsync("table_sessions")); Assert.Equal(1L, await db.CountAsync("order_lines"));
        Assert.Equal(production, await db.ScalarAsync<string>("SELECT content_json FROM production_order_snapshots LIMIT 1;"));
        Assert.Equal(policy, await db.ScalarAsync<string>("SELECT master_data_version FROM table_session_billing_policy;"));
        Assert.Equal("A04:A05:Guest moved", await db.ScalarAsync<string>("SELECT previous_table_id||':'||current_table_id||':'||reason FROM table_session_audit WHERE action='ChangeTable';"));
        Assert.Equal(1L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM cloud_sync_outbox WHERE action='ChangeTable';"));
        var floor = (await new SqliteBranchOrderingQuery(db.Path).FloorPlanAsync("BRANCH-01", default))!;
        Assert.Equal("Available", floor.Tables.Single(t => t.TableId == "A04").Status);
        Assert.Equal("TS-1", floor.Tables.Single(t => t.TableId == "A05").TableSessionId);
    }

    [Theory]
    [InlineData("PaymentPending")]
    [InlineData("PaymentInProgress")]
    [InlineData("PartiallyPaid")]
    [InlineData("Completed")]
    [InlineData("Cancelled")]
    [InlineData("Closed")]
    public async Task Change_table_rejects_non_editable_states_durably(string state)
    {
        await using var db = new TemporaryDatabase(); var store = await db.CreateStoreAsync(); await MoveRegistry(db);
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        await db.ExecuteAsync($"UPDATE table_sessions SET status='{state}';");
        var receipt = await Service(store).ChangeTableAsync(Move());
        Assert.Equal("InvalidTableSessionState", receipt.ErrorCode);
        Assert.Equal(receipt, await Service(new SqliteTableSessionCommandStore(db.Path)).ChangeTableAsync(Move()));
        Assert.Equal("A04", await db.ScalarAsync<string>("SELECT table_id FROM table_sessions;"));
        Assert.Equal(1L, await db.CountAsync("table_session_audit"));
    }

    [Fact]
    public async Task Change_table_replay_binds_destination_reason_version_identity_and_survives_restart()
    {
        await using var db = new TemporaryDatabase(); var store = await db.CreateStoreAsync(); await MoveRegistry(db);
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        var request = Move(); var receipt = await Service(store).ChangeTableAsync(request);
        var restarted = Service(new SqliteTableSessionCommandStore(db.Path));
        Assert.Equal(receipt, await restarted.ChangeTableAsync(request));
        var metadata = request.Metadata;
        foreach (var changed in new[] { request with { DestinationTableId = TableId.From("A06") }, request with { Reason = "Different" }, request with { ExpectedVersion = 2 },
            request with { Metadata = new(metadata.RequestId, metadata.BranchId, metadata.DeviceId, "OTHER", metadata.TableSessionId, metadata.ClientCreatedAt) },
            request with { Metadata = new(metadata.RequestId, metadata.BranchId, metadata.DeviceId, metadata.EmployeeId, metadata.TableSessionId, Now.AddSeconds(1)) } })
        {
            await Assert.ThrowsAsync<BranchCommandRequestIdConflictException>(() => restarted.ChangeTableAsync(changed));
        }
        await Assert.ThrowsAsync<BranchCommandRequestIdConflictException>(() => restarted.ChangeTableAsync(Move("OPEN-1")));
        Assert.Equal(1L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM change_table_requests;"));
        Assert.Equal(2L, await db.CountAsync("table_session_audit"));
    }

    [Fact]
    public async Task Change_table_validates_current_registry_not_frozen_session_registry()
    {
        await using var db = new TemporaryDatabase(); var store = await db.CreateStoreAsync(); await MoveRegistry(db);
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        await db.ActivateMasterDataAsync("BRANCH-01", "MASTER-2", "CALC-2", 7m, 0m);
        await new SqliteTableRegistryStore(db.Path).ApplyAsync(new(1, "BRANCH-01", "MASTER-2", [new("NEW", "New table", null, 0)]), default);
        Assert.Equal("TableNotRegistered", (await Service(store).ChangeTableAsync(Move())).ErrorCode);
        Assert.Equal(BranchCommandOutcome.BranchAccepted, (await Service(store).ChangeTableAsync(Move("MOVE-2", destination: "NEW"))).Outcome);
        Assert.Equal("MASTER-1", await db.ScalarAsync<string>("SELECT master_data_version FROM table_session_billing_policy;"));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Change_table_rejects_unknown_destination_including_when_registry_was_never_published(bool registry)
    {
        await using var db = new TemporaryDatabase(); var store = await db.CreateStoreAsync();
        if (registry) await MoveRegistry(db);
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        Assert.Equal("TableNotRegistered", (await Service(store).ChangeTableAsync(Move(destination: "UNKNOWN"))).ErrorCode);
        Assert.Equal("DestinationTableMustDiffer", (await Service(store).ChangeTableAsync(Move("SAME", destination: "A04"))).ErrorCode);
        Assert.Equal("TableVersionConflict", (await Service(store).ChangeTableAsync(Move("STALE", version: 2))).ErrorCode);
    }

    [Fact]
    public async Task Change_table_competing_sources_get_one_destination_and_rejection_replays_after_it_is_freed()
    {
        await using var db = new TemporaryDatabase(); var store = await db.CreateStoreAsync(); await MoveRegistry(db);
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        await Service(store).OpenTableAsync(OpenCommand("OPEN-2", "TS-2", "A06"));
        var commands = new[] { Move(), Move("MOVE-2", "TS-2") };
        var receipts = await Task.WhenAll(commands.Select(command => Task.Run(() => Service(store).ChangeTableAsync(command))));
        Assert.Single(receipts, r => r.Outcome == BranchCommandOutcome.BranchAccepted);
        var rejected = Array.FindIndex(receipts, r => r.Outcome == BranchCommandOutcome.Rejected);
        Assert.Equal("DestinationTableMustBeAvailable", receipts[rejected].ErrorCode);
        Assert.Equal(1L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM table_sessions WHERE table_id='A05';"));
        var winner = commands[1 - rejected].Metadata.TableSessionId.Value;
        await Service(store).CloseTableAsync(new(Metadata("CLOSE", winner), 2, "Empty"));
        Assert.Equal(receipts[rejected], await Service(store).ChangeTableAsync(commands[rejected]));
        Assert.Equal(BranchCommandOutcome.BranchAccepted, (await Service(store).ChangeTableAsync(commands[rejected] with { Metadata = Metadata("FRESH", commands[rejected].Metadata.TableSessionId.Value) })).Outcome);
    }

    [Fact]
    public async Task Change_table_outbox_failure_rolls_back_table_binding_audit_receipt_and_allows_retry()
    {
        await using var db = new TemporaryDatabase(); var store = await db.CreateStoreAsync(); await MoveRegistry(db);
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        await db.ExecuteAsync("CREATE TRIGGER fail_move BEFORE INSERT ON cloud_sync_outbox WHEN NEW.action='ChangeTable' BEGIN SELECT RAISE(ABORT,'injected'); END;");
        await Assert.ThrowsAsync<SqliteException>(() => Service(store).ChangeTableAsync(Move()));
        Assert.Equal("A04", await db.ScalarAsync<string>("SELECT table_id FROM table_sessions;"));
        Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM change_table_requests;"));
        Assert.Equal(1L, await db.CountAsync("command_receipts")); Assert.Equal(1L, await db.CountAsync("table_session_audit"));
        await db.ExecuteAsync("DROP TRIGGER fail_move;");
        Assert.Equal(BranchCommandOutcome.BranchAccepted, (await Service(store).ChangeTableAsync(Move())).Outcome);
    }

    [Fact]
    public async Task Change_table_migration40_preserves_session_and_readiness_never_repairs_missing_binding()
    {
        await using var db = new TemporaryDatabase(); var store = await db.CreateStoreAsync();
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        await db.ExecuteAsync("DROP TABLE change_table_requests; PRAGMA user_version=40;");
        await store.InitializeAsync(); await store.InitializeAsync();
        Assert.Equal(48L, await db.ScalarAsync<long>("PRAGMA user_version;")); Assert.Equal(1L, await db.CountAsync("table_sessions"));
        Assert.True(SqliteBranchOrderingReadinessProbe.IsReady(db.Path));
        await db.ExecuteAsync("DROP TABLE change_table_requests;");
        Assert.False(SqliteBranchOrderingReadinessProbe.IsReady(db.Path));
        Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM sqlite_schema WHERE name='change_table_requests';"));
    }
}

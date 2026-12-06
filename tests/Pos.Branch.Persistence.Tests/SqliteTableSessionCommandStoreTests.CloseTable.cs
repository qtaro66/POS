using Microsoft.Data.Sqlite;
using Pos.Application.TableSessions;
using Pos.Domain.TableSessions;

namespace Pos.Branch.Infrastructure.Sqlite.Tests;

public sealed partial class SqliteTableSessionCommandStoreTests
{
    [Theory]
    [InlineData("Active", 0)]
    [InlineData("Cancelled", 1)]
    public async Task Close_empty_table_inconsistent_item_state_never_frees_the_table(string status, int quantity)
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync(new SqliteBillPreviewContentSource());
        await database.SeedCatalogAsync("BRANCH-01", "MASTER-1");
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        await Service(store).SubmitOrderAsync(SubmitCommand("ORDER-1", "BATCH-1"));
        await database.ExecuteAsync($"UPDATE order_lines SET active_quantity={quantity},status='{status}';");
        var result = await Service(store).CloseTableAsync(new(Metadata("CLOSE-1", "TS-1"), 1, "Reason"));
        Assert.Equal("TableHasRemainingItems", result.ErrorCode);
        Assert.Equal("Ordering", await database.ScalarAsync<string>("SELECT status FROM table_sessions;"));
        Assert.Equal(1L, await database.ScalarAsync<long>("SELECT COUNT(*) FROM order_lines;"));
    }

    [Theory]
    [InlineData("BRANCH-01", true)]
    [InlineData("BRANCH-02", false)]
    public async Task Close_empty_table_cash_request_ids_are_branch_scoped(string cashBranch, bool conflict)
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync(new SqliteBillPreviewContentSource());
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        await Service(store).OpenTableAsync(new(Metadata("OPEN-2", "TS-2", cashBranch), TableId.From("A05")));
        await database.ExecuteAsync($"INSERT INTO cash_sales VALUES ('{cashBranch}','SHARED-ID','TS-2','{{}}','{{}}');");
        var request = new CloseTableCommand(Metadata("SHARED-ID", "TS-1"), 1, "Reason");
        if (conflict)
        {
            await Assert.ThrowsAsync<BranchCommandRequestIdConflictException>(() => Service(store).CloseTableAsync(request));
            Assert.Equal(0L, await database.ScalarAsync<long>("SELECT COUNT(*) FROM close_table_requests;"));
        }
        else Assert.Equal(BranchCommandOutcome.BranchAccepted, (await Service(store).CloseTableAsync(request)).Outcome);
        Assert.Equal("{}", await database.ScalarAsync<string>("SELECT result_json FROM cash_sales;"));
    }

    [Fact]
    public async Task Close_empty_table_preserves_historical_positive_preview_after_all_items_are_cancelled()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync(new SqliteBillPreviewContentSource());
        await database.SeedCatalogAsync("BRANCH-01", "MASTER-1");
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        await Service(store).SubmitOrderAsync(SubmitCommand("ORDER-1", "BATCH-1"));
        await Service(store).RequestPaymentAsync(PaymentCommand("PAY-1", "TS-1", 1));
        await Service(store).CancelPaymentRequestAsync(new(Metadata("CANCEL-PAY-1", "TS-1"), 2));
        await database.ExecuteAsync("UPDATE order_lines SET active_quantity=0,status='Cancelled';");
        var preview = await database.ScalarAsync<string>("SELECT content_json FROM bill_preview_snapshots;");
        var jobs = await database.CountAsync("print_jobs");
        Assert.Equal(BranchCommandOutcome.BranchAccepted, (await Service(store).CloseTableAsync(new(Metadata("CLOSE-1", "TS-1"), 3, "All items cancelled"))).Outcome);
        Assert.Equal(preview, await database.ScalarAsync<string>("SELECT content_json FROM bill_preview_snapshots;"));
        Assert.Equal(jobs, await database.CountAsync("print_jobs"));
        Assert.Equal(1L, await database.CountAsync("order_lines"));
    }

    [Fact]
    public async Task Close_empty_table_migrates39_preserves_sessions_and_reinitializes_idempotently()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync(new SqliteBillPreviewContentSource());
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        await database.ExecuteAsync("DROP TABLE close_table_requests; PRAGMA user_version = 39;");
        await store.InitializeAsync(); await store.InitializeAsync();
        Assert.Equal(48L, await database.ScalarAsync<long>("PRAGMA user_version;"));
        Assert.Equal(1L, await database.CountAsync("table_sessions"));
        Assert.Equal(1L, await database.CountAsync("command_receipts"));
        Assert.Equal(0L, await database.ScalarAsync<long>("SELECT COUNT(*) FROM close_table_requests;"));
    }

    [Theory]
    [InlineData("PaymentPending")]
    [InlineData("PaymentInProgress")]
    [InlineData("PartiallyPaid")]
    [InlineData("Completed")]
    [InlineData("Cancelled")]
    [InlineData("Closed")]
    public async Task Close_empty_table_rejects_all_non_ordering_states_without_side_effects(string status)
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync(new SqliteBillPreviewContentSource());
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        await database.ExecuteAsync($"UPDATE table_sessions SET status='{status}';");
        var request = new CloseTableCommand(Metadata("CLOSE-1", "TS-1"), 1, "Reason");
        var rejected = await Service(store).CloseTableAsync(request);
        Assert.Equal("InvalidTableSessionState", rejected.ErrorCode);
        Assert.Equal(rejected, await Service(store).CloseTableAsync(request));
        Assert.Equal(status, await database.ScalarAsync<string>("SELECT status FROM table_sessions;"));
        Assert.Equal(1L, await database.CountAsync("table_session_audit"));
        Assert.Equal(1L, await database.CountAsync("cloud_sync_outbox"));
    }

    [Fact]
    public async Task Close_empty_table_captured_cash_in_ordering_fails_closed()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync(new SqliteBillPreviewContentSource());
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        await database.ExecuteAsync("INSERT INTO cash_sales VALUES ('BRANCH-01','CASH-1','TS-1','{}','{}');");
        var result = await Service(store).CloseTableAsync(new(Metadata("CLOSE-1", "TS-1"), 1, "Reason"));
        Assert.Equal("TableHasOutstandingBalance", result.ErrorCode);
        Assert.Equal("Ordering", await database.ScalarAsync<string>("SELECT status FROM table_sessions;"));
        Assert.Equal(1L, await database.CountAsync("table_session_audit"));
    }

    [Fact]
    public async Task Close_empty_table_pending_cancellation_prevents_close_even_if_no_active_lines()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync(new SqliteBillPreviewContentSource());
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        await database.ExecuteAsync("INSERT INTO cancellation_requests (branch_id,cancellation_request_id,table_session_id,status) VALUES ('BRANCH-01','CANCEL-1','TS-1','CancellationRequested');");
        var result = await Service(store).CloseTableAsync(new(Metadata("CLOSE-1", "TS-1"), 1, "Reason"));
        Assert.Equal("OpenCancellationRequest", result.ErrorCode);
        Assert.Equal("Ordering", await database.ScalarAsync<string>("SELECT status FROM table_sessions;"));
    }

    [Fact]
    public async Task Close_empty_table_replay_survives_restart_and_rejects_changed_owner_timestamp_and_reason()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync(new SqliteBillPreviewContentSource());
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        var request = new CloseTableCommand(Metadata("CLOSE-1", "TS-1"), 1, "Reason");
        var first = await Service(store).CloseTableAsync(request);
        var restarted = Service(new SqliteTableSessionCommandStore(database.Path));
        Assert.Equal(first, await restarted.CloseTableAsync(request));
        await Assert.ThrowsAsync<BranchCommandRequestIdConflictException>(() => restarted.CloseTableAsync(request with { Reason = "Different" }));
        var metadata = request.Metadata;
        foreach (var changed in new[] {
            new BranchCommandMetadata(metadata.RequestId,metadata.BranchId,metadata.DeviceId,"OTHER",metadata.TableSessionId,metadata.ClientCreatedAt),
            new BranchCommandMetadata(metadata.RequestId,metadata.BranchId,metadata.DeviceId,metadata.EmployeeId,metadata.TableSessionId,Now) })
        {
            await Assert.ThrowsAsync<BranchCommandRequestIdConflictException>(() => restarted.CloseTableAsync(request with { Metadata = changed }));
        }
        Assert.Equal(2L, await database.CountAsync("table_session_audit"));
    }

    [Fact]
    public async Task Close_empty_table_failed_outbox_write_rolls_back_every_write_and_allows_original_retry()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync(new SqliteBillPreviewContentSource());
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        await database.ExecuteAsync("CREATE TRIGGER fail_close BEFORE INSERT ON cloud_sync_outbox WHEN NEW.action='CloseTable' BEGIN SELECT RAISE(ABORT,'injected'); END;");
        var request = new CloseTableCommand(Metadata("CLOSE-1", "TS-1"), 1, "Reason");
        await Assert.ThrowsAsync<SqliteException>(() => Service(store).CloseTableAsync(request));
        Assert.Equal("Ordering", await database.ScalarAsync<string>("SELECT status FROM table_sessions;"));
        Assert.Equal(1L, await database.CountAsync("command_receipts"));
        Assert.Equal(1L, await database.CountAsync("table_session_audit"));
        Assert.Equal(0L, await database.ScalarAsync<long>("SELECT COUNT(*) FROM close_table_requests;"));
        await database.ExecuteAsync("DROP TRIGGER fail_close;");
        Assert.Equal(BranchCommandOutcome.BranchAccepted, (await Service(store).CloseTableAsync(request)).Outcome);
    }

    [Fact]
    public async Task Close_empty_table_missing_binding_table_fails_readiness_without_repair()
    {
        await using var database = new TemporaryDatabase();
        await database.CreateStoreAsync(new SqliteBillPreviewContentSource());
        Assert.True(SqliteBranchOrderingReadinessProbe.IsReady(database.Path));
        await database.ExecuteAsync("DROP TABLE close_table_requests;");
        Assert.False(SqliteBranchOrderingReadinessProbe.IsReady(database.Path));
        Assert.Equal(0L, await database.ScalarAsync<long>("SELECT COUNT(*) FROM sqlite_schema WHERE name='close_table_requests';"));
    }
}

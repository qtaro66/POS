using Microsoft.Data.Sqlite;
using Pos.Application.TableSessions;
using Pos.Domain.TableSessions;

namespace Pos.Branch.Infrastructure.Sqlite.Tests;

public sealed partial class SqliteTableSessionCommandStoreTests
{
    [Fact]
    public async Task Ordering_cash_id_receipt_guard_rolls_back_earlier_session_writes()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync();
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        await Service(store).OpenTableAsync(OpenCommand("OPEN-2", "TS-2", "A05"));
        await database.ExecuteAsync("INSERT INTO cash_sales VALUES ('BRANCH-01','SHARED-ID','TS-2','{}','{}');");
        await Assert.ThrowsAsync<BranchCommandRequestIdConflictException>(() => store.ExecuteAtomicallyAsync(async (transaction, token) =>
        {
            var session = (await transaction.FindSessionAsync("BRANCH-01", TableSessionId.From("TS-1"), token))!;
            session.RequestPayment(false, new("EMPLOYEE-01", "DEVICE-01", Now));
            await transaction.UpdateSessionAsync("BRANCH-01", session, 1, token);
            await transaction.AddReceiptAsync(Receipt("SHARED-ID"), token);
            return true;
        }, default));
        Assert.Equal("Ordering", await database.ScalarAsync<string>("SELECT status FROM table_sessions WHERE table_session_id='TS-1';"));
        Assert.Equal(1L, await database.ScalarAsync<long>("SELECT version FROM table_sessions WHERE table_session_id='TS-1';"));
        Assert.Equal(2L, await database.CountAsync("command_receipts"));
        Assert.Equal("{}", await database.ScalarAsync<string>("SELECT result_json FROM cash_sales;"));
    }

    [Theory]
    [InlineData("BRANCH-01", true)]
    [InlineData("BRANCH-02", false)]
    public async Task Payment_request_cash_id_ownership_survives_restart_and_is_branch_scoped(string cashBranch, bool conflict)
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync();
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        await Service(store).OpenTableAsync(new(Metadata("OPEN-2", "TS-2", cashBranch), TableId.From("A05")));
        await database.ExecuteAsync($$"""
            UPDATE table_sessions SET status='PaymentPending' WHERE table_session_id='TS-1';
            INSERT INTO cash_sales VALUES ('{{cashBranch}}','SHARED-ID','TS-2','{}','{}');
            """);
        var request = new CancelPaymentRequestCommand(Metadata("SHARED-ID", "TS-1"), 1);
        var restarted = Service(new SqliteTableSessionCommandStore(database.Path));
        if (conflict)
        {
            await Assert.ThrowsAsync<BranchCommandRequestIdConflictException>(() => restarted.CancelPaymentRequestAsync(request));
            Assert.Equal("PaymentPending", await database.ScalarAsync<string>("SELECT status FROM table_sessions WHERE table_session_id='TS-1';"));
            Assert.Equal(0L, await database.ScalarAsync<long>("SELECT COUNT(*) FROM cancel_payment_requests;"));
        }
        else
        {
            var result = await restarted.CancelPaymentRequestAsync(request);
            Assert.Equal(BranchCommandOutcome.BranchAccepted, result.Outcome);
            Assert.Equal(result, await restarted.CancelPaymentRequestAsync(request));
        }
        Assert.Equal(1L, await database.ScalarAsync<long>("SELECT COUNT(*) FROM cash_sales;"));
        Assert.Equal("{}", await database.ScalarAsync<string>("SELECT result_json FROM cash_sales;"));
    }

    [Theory]
    [InlineData("cancel_payment_requests")]
    [InlineData("cash_sales")]
    public async Task Cancel_payment_missing_required_tables_fail_ordering_readiness_without_repair(string table)
    {
        await using var database = new TemporaryDatabase();
        await database.CreateStoreAsync();
        Assert.True(SqliteBranchOrderingReadinessProbe.IsReady(database.Path));
        await database.ExecuteAsync($"DROP TABLE {table};");
        Assert.False(SqliteBranchOrderingReadinessProbe.IsReady(database.Path));
        Assert.Equal(46L, await database.ScalarAsync<long>("PRAGMA user_version;"));
        Assert.Equal(0L, await database.ScalarAsync<long>($"SELECT COUNT(*) FROM sqlite_schema WHERE name='{table}';"));
    }

    [Fact]
    public async Task Cancel_payment_migrates_38_to_current_preserves_sessions_and_reinitializes_idempotently()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync();
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        await database.ExecuteAsync("DROP TABLE cancel_payment_requests; PRAGMA user_version = 38;");
        await store.InitializeAsync();
        await store.InitializeAsync();
        Assert.Equal(46L, await database.ScalarAsync<long>("PRAGMA user_version;"));
        Assert.Equal(1L, await database.CountAsync("table_sessions"));
        Assert.Equal(1L, await database.CountAsync("command_receipts"));
        Assert.Equal(0L, await database.ScalarAsync<long>("SELECT COUNT(*) FROM cancel_payment_requests;"));
    }

    [Theory]
    [InlineData("Ordering")]
    [InlineData("PaymentInProgress")]
    [InlineData("PartiallyPaid")]
    [InlineData("Completed")]
    [InlineData("Cancelled")]
    [InlineData("Closed")]
    public async Task Cancel_payment_rejects_every_state_except_payment_pending(string state)
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync();
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        await database.ExecuteAsync($"UPDATE table_sessions SET status = '{state}';");
        var request = new CancelPaymentRequestCommand(Metadata("CANCEL-PAY-1", "TS-1"), 1);
        var result = await Service(store).CancelPaymentRequestAsync(request);
        Assert.Equal("InvalidTableSessionState", result.ErrorCode);
        Assert.Equal(state, await database.ScalarAsync<string>("SELECT status FROM table_sessions;"));
        Assert.Equal(1L, await database.CountAsync("table_session_audit"));
        Assert.Equal(result, await Service(new SqliteTableSessionCommandStore(database.Path)).CancelPaymentRequestAsync(request));
    }

    [Fact]
    public async Task Cancel_payment_receipt_and_request_binding_survive_service_and_store_recreation()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync();
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        await database.ExecuteAsync("UPDATE table_sessions SET status='PaymentPending';");
        var request = new CancelPaymentRequestCommand(Metadata("CANCEL-PAY-1", "TS-1"), 1);
        var first = await Service(store).CancelPaymentRequestAsync(request);
        Assert.Equal(BranchCommandOutcome.BranchAccepted, first.Outcome);
        var restarted = Service(new SqliteTableSessionCommandStore(database.Path));
        Assert.Equal(first, await restarted.CancelPaymentRequestAsync(request));
        var changedMetadata = new BranchCommandMetadata(request.Metadata.RequestId, request.Metadata.BranchId,
            request.Metadata.DeviceId, "OTHER", request.Metadata.TableSessionId, request.Metadata.ClientCreatedAt);
        await Assert.ThrowsAsync<CancelPaymentRequestIdConflictException>(() => restarted.CancelPaymentRequestAsync(request with { Metadata = changedMetadata }));
        await Assert.ThrowsAsync<CancelPaymentRequestIdConflictException>(() => restarted.CancelPaymentRequestAsync(request with
        {
            Metadata = new BranchCommandMetadata(request.Metadata.RequestId, request.Metadata.BranchId,
                request.Metadata.DeviceId, request.Metadata.EmployeeId, request.Metadata.TableSessionId, Now)
        }));
        Assert.Equal(2L, await database.CountAsync("table_session_audit"));
        Assert.Equal(2L, await database.CountAsync("cloud_sync_outbox"));
    }

    [Fact]
    public async Task Cancel_payment_never_reopens_a_pending_session_with_received_cash_evidence()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync();
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        // Deliberately inconsistent fixture proves the financial guard fails closed independently of status.
        await database.ExecuteAsync("""
            UPDATE table_sessions SET status='PaymentPending';
            INSERT INTO cash_sales VALUES ('BRANCH-01','CASH-1','TS-1','{}','{}');
            """);
        var result = await Service(store).CancelPaymentRequestAsync(new(Metadata("CANCEL-PAY-1", "TS-1"), 1));
        Assert.Equal("PaymentAlreadyReceived", result.ErrorCode);
        Assert.Equal("PaymentPending", await database.ScalarAsync<string>("SELECT status FROM table_sessions;"));
        Assert.Equal(1L, await database.CountAsync("table_session_audit"));
    }

    [Fact]
    public async Task Cancel_payment_rolls_back_transition_receipt_binding_and_audit_when_outbox_write_fails()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync();
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        await database.ExecuteAsync("""
            UPDATE table_sessions SET status='PaymentPending';
            CREATE TRIGGER fail_cancel_outbox BEFORE INSERT ON cloud_sync_outbox
            WHEN NEW.action='CancelPaymentRequest' BEGIN SELECT RAISE(ABORT,'injected failure'); END;
            """);
        var request = new CancelPaymentRequestCommand(Metadata("CANCEL-PAY-1", "TS-1"), 1);
        await Assert.ThrowsAsync<SqliteException>(() => Service(store).CancelPaymentRequestAsync(request));
        Assert.Equal("PaymentPending", await database.ScalarAsync<string>("SELECT status FROM table_sessions;"));
        Assert.Equal(1L, await database.CountAsync("command_receipts"));
        Assert.Equal(1L, await database.CountAsync("table_session_audit"));
        Assert.Equal(0L, await database.ScalarAsync<long>("SELECT COUNT(*) FROM cancel_payment_requests;"));
        await database.ExecuteAsync("DROP TRIGGER fail_cancel_outbox;");
        Assert.Equal(BranchCommandOutcome.BranchAccepted, (await Service(store).CancelPaymentRequestAsync(request)).Outcome);
    }

    [Fact]
    public async Task Cancel_payment_rejects_a_missing_or_other_branch_session_durably()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync();
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        var request = new CancelPaymentRequestCommand(Metadata("CANCEL-PAY-1", "TS-1", "BRANCH-02"), 1);
        var result = await Service(store).CancelPaymentRequestAsync(request);
        Assert.Equal("TableSessionNotFound", result.ErrorCode);
        Assert.Equal(result, await Service(store).CancelPaymentRequestAsync(request));
        Assert.Equal("Ordering", await database.ScalarAsync<string>("SELECT status FROM table_sessions;"));
    }
}

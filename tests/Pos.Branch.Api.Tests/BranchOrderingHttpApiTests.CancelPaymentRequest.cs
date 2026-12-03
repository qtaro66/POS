using System.Security.Claims;
using Pos.Branch.Api.Security;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private static ClaimsPrincipal CancelPaymentPrincipal(string role = "PcPos", string branch = "BRANCH-01")
    {
        var principal = Principal(branch);
        principal.AddIdentity(new ClaimsIdentity([new Claim(BranchPosClaimTypes.DeviceRole, role)],
            BranchEmployeeSessionAuthenticationDefaults.SchemeName));
        return principal;
    }

    private static object CancelPayment(string id = "CANCEL-PAY-1", long version = 2, string session = "SESSION-1",
        int schema = 1, object? context = null) => new
        {
            schemaVersion = schema,
            context = context ?? Context(id, session),
            expectedVersion = version
        };

    private static async Task PreparePendingPayment(Fixture fixture)
    {
        Assert.Equal(200, (await fixture.Call("OpenBranchTable", Open("OPEN-1", "SESSION-1", "A01"))).Status);
        Assert.Equal(200, (await fixture.Call("SubmitBranchOrder", Submit("ORDER-1"))).Status);
        Assert.Equal(200, (await fixture.Call("RequestBranchTablePayment", CancelPayment("PAY-Z", 1))).Status);
    }

    [Fact]
    public async Task Cancel_payment_returns_to_ordering_and_preserves_old_preview_without_financial_or_print_side_effects()
    {
        await using var fixture = await Fixture.CreateAsync();
        await PreparePendingPayment(fixture);
        var before = await fixture.Scalar("SELECT content_json FROM bill_preview_snapshots;");
        var request = CancelPayment();
        var first = await fixture.Call("CancelBranchTablePaymentRequest", request, principal: CancelPaymentPrincipal());
        Assert.Equal(200, first.Status);
        Assert.Equal("no-store", first.CacheControl);
        Assert.Equal("Ordering", first.Body.GetProperty("result").GetProperty("tableSessionStatus").GetString());
        Assert.Equal(3, first.Body.GetProperty("result").GetProperty("tableVersion").GetInt64());
        var replay = await fixture.Call("CancelBranchTablePaymentRequest", request, principal: CancelPaymentPrincipal());
        Assert.Equal(first.Body.GetRawText(), replay.Body.GetRawText());
        var status = await fixture.Call("GetOrderingCommandStatus", routeValue: "CANCEL-PAY-1");
        Assert.Equal(first.Body.GetRawText(), status.Body.GetRawText());
        Assert.Equal(before, await fixture.Scalar("SELECT content_json FROM bill_preview_snapshots;"));
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM table_session_audit WHERE action='CancelPaymentRequest' AND employee_id='EMP-1' AND device_id='DEV-1';"));
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM cloud_sync_outbox WHERE action='CancelPaymentRequest';"));
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM cancel_payment_requests;"));
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM cash_sales;"));
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM simulated_cash_receipt_jobs;"));
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM print_jobs WHERE purpose='BillPreview';"));
        Assert.Equal(200, (await fixture.Call("SubmitBranchOrder", Submit("ORDER-2"))).Status);
        Assert.Equal(200, (await fixture.Call("RequestBranchTablePayment", CancelPayment("PAY-A", 3))).Status);
        Assert.Equal("2", await fixture.Scalar("SELECT COUNT(*) FROM bill_preview_snapshots;"));
        Assert.Equal("440", await fixture.Scalar("SELECT MAX(json_extract(content_json,'$.netTotal')) FROM bill_preview_snapshots;"));
        // Equal server timestamps and reversed identifier order must still settle the new preview.
        var store = new SqliteTableSessionCommandStore(fixture.Path);
        Assert.True(await store.OpenTestCashCycleAsync("BRANCH-01", "SHIFT-1", "STORE-1", new DateOnly(2026, 10, 31), 500m, default));
        var sale = await fixture.Call("CompleteBranchCashSale", new
        {
            schemaVersion = 1,
            context = Context("CASH-NEW", "SESSION-1"),
            expectedVersion = 4,
            tenderedAmount = 500m
        }, principal: CancelPaymentPrincipal());
        Assert.Equal(200, sale.Status);
        Assert.Equal(440m, sale.Body.GetProperty("appliedAmount").GetDecimal());
        Assert.Equal(60m, sale.Body.GetProperty("changeAmount").GetDecimal());
    }

    [Theory]
    [InlineData("Mobile")]
    [InlineData("Unknown")]
    public async Task Cancel_payment_requires_a_provisioned_pc_pos_terminal(string role)
    {
        await using var fixture = await Fixture.CreateAsync();
        await PreparePendingPayment(fixture);
        Assert.Equal(403, (await fixture.Call("CancelBranchTablePaymentRequest", CancelPayment(), principal: CancelPaymentPrincipal(role))).Status);
        Assert.Equal(403, (await fixture.Call("CancelBranchTablePaymentRequest", CancelPayment())).Status);
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM cancel_payment_requests;"));
        Assert.Equal("PaymentPending", await fixture.Scalar("SELECT status FROM table_sessions;"));
    }

    [Theory]
    [InlineData(0, 3)]
    [InlineData(2, 3)]
    [InlineData(1, 0)]
    [InlineData(1, -1)]
    public async Task Cancel_payment_invalid_contracts_do_not_persist_commands(int schema, long version)
    {
        await using var fixture = await Fixture.CreateAsync();
        Assert.Equal(400, (await fixture.Call("CancelBranchTablePaymentRequest", CancelPayment(version: version, schema: schema), principal: CancelPaymentPrincipal())).Status);
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM command_receipts;"));
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM cancel_payment_requests;"));
    }

    [Fact]
    public async Task Cancel_payment_rejects_identity_spoofing_plain_http_and_missing_authentication()
    {
        await using var fixture = await Fixture.CreateAsync();
        var pc = CancelPaymentPrincipal();
        Assert.Equal(400, (await fixture.Call("CancelBranchTablePaymentRequest", CancelPayment(), principal: pc, https: false)).Status);
        Assert.Equal(401, (await fixture.Call("CancelBranchTablePaymentRequest", CancelPayment(), principal: new ClaimsPrincipal())).Status);
        Assert.Equal(400, (await fixture.Call("CancelBranchTablePaymentRequest", CancelPayment(), principal: CancelPaymentPrincipal(branch: "OTHER"))).Status);
        Assert.Equal(400, (await fixture.Call("CancelBranchTablePaymentRequest", CancelPayment(context: new
        {
            requestId = "CANCEL-PAY-1",
            branchId = "BRANCH-01",
            deviceId = "DEV-1",
            employeeId = "OTHER",
            tableSessionId = "SESSION-1",
            clientCreatedAt = "2026-10-31T05:00:00Z"
        }), principal: pc)).Status);
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM command_receipts;"));
    }

    [Fact]
    public async Task Cancel_payment_rejected_stale_request_replays_even_after_a_new_request_succeeds()
    {
        await using var fixture = await Fixture.CreateAsync();
        await PreparePendingPayment(fixture);
        var pc = CancelPaymentPrincipal();
        var stale = await fixture.Call("CancelBranchTablePaymentRequest", CancelPayment(version: 1), principal: pc);
        Assert.Equal(409, stale.Status);
        Assert.Equal("TableVersionConflict", stale.Body.GetProperty("result").GetProperty("errorCode").GetString());
        Assert.Equal(200, (await fixture.Call("CancelBranchTablePaymentRequest", CancelPayment("CANCEL-PAY-2"), principal: pc)).Status);
        Assert.Equal(stale.Body.GetRawText(), (await fixture.Call("CancelBranchTablePaymentRequest", CancelPayment(version: 1), principal: pc)).Body.GetRawText());
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM table_session_audit WHERE action='CancelPaymentRequest';"));
    }

    [Theory]
    [InlineData("CANCEL-PAY-1", 3, "SESSION-1")]
    [InlineData("CANCEL-PAY-1", 2, "OTHER")]
    [InlineData("OPEN-1", 2, "SESSION-1")]
    public async Task Cancel_payment_reused_request_id_with_changed_payload_or_action_cannot_mutate_or_reveal_original(string id, long version, string session)
    {
        await using var fixture = await Fixture.CreateAsync();
        await PreparePendingPayment(fixture);
        var pc = CancelPaymentPrincipal();
        Assert.Equal(200, (await fixture.Call("CancelBranchTablePaymentRequest", CancelPayment(), principal: pc)).Status);
        var conflict = await fixture.Call("CancelBranchTablePaymentRequest", CancelPayment(id, version, session), principal: pc);
        Assert.Equal(409, conflict.Status);
        Assert.Equal("RequestIdConflict", conflict.Body.GetProperty("errorCode").GetString());
        Assert.False(conflict.Body.TryGetProperty("result", out _));
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM cancel_payment_requests;"));
        Assert.Equal("3", await fixture.Scalar("SELECT version FROM table_sessions;"));
    }

    [Fact]
    public async Task Cancel_payment_parallel_requests_accept_one_transition_and_cash_sale_cannot_follow_the_old_version()
    {
        await using var fixture = await Fixture.CreateAsync();
        await PreparePendingPayment(fixture);
        var results = await Task.WhenAll(Enumerable.Range(1, 4).Select(i => fixture.Call("CancelBranchTablePaymentRequest",
            CancelPayment("CANCEL-PAY-" + i), principal: CancelPaymentPrincipal())));
        Assert.Single(results, result => result.Status == 200);
        Assert.Equal(3, results.Count(result => result.Status == 409));
        var store = new SqliteTableSessionCommandStore(fixture.Path);
        Assert.True(await store.OpenTestCashCycleAsync("BRANCH-01", "SHIFT-1", "STORE-1", new DateOnly(2026, 10, 31), 500m, default));
        Assert.Equal(409, (await fixture.Call("CompleteBranchCashSale", new
        {
            schemaVersion = 1,
            context = Context("CASH-1", "SESSION-1"),
            expectedVersion = 2,
            tenderedAmount = 300m
        }, principal: CancelPaymentPrincipal())).Status);
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM cash_sales;"));
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM table_session_audit WHERE action='CancelPaymentRequest';"));
    }

    [Fact]
    public async Task Cancel_payment_cash_sale_that_won_the_race_cannot_be_reopened()
    {
        await using var fixture = await Fixture.CreateAsync();
        await PreparePendingPayment(fixture);
        var store = new SqliteTableSessionCommandStore(fixture.Path);
        Assert.True(await store.OpenTestCashCycleAsync("BRANCH-01", "SHIFT-1", "STORE-1", new DateOnly(2026, 10, 31), 500m, default));
        Assert.Equal(200, (await fixture.Call("CompleteBranchCashSale", new
        {
            schemaVersion = 1,
            context = Context("CASH-1", "SESSION-1"),
            expectedVersion = 2,
            tenderedAmount = 300m
        }, principal: CancelPaymentPrincipal())).Status);
        var rejected = await fixture.Call("CancelBranchTablePaymentRequest", CancelPayment(version: 4), principal: CancelPaymentPrincipal());
        Assert.Equal(409, rejected.Status);
        Assert.Equal("InvalidTableSessionState", rejected.Body.GetProperty("result").GetProperty("errorCode").GetString());
        Assert.Equal("Completed", await fixture.Scalar("SELECT status FROM table_sessions;"));
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM cash_sales;"));
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM table_session_audit WHERE action='CancelPaymentRequest';"));
    }

    [Fact]
    public async Task Cancel_payment_and_cash_settlement_race_commits_exactly_one_mutually_exclusive_result()
    {
        await using var fixture = await Fixture.CreateAsync();
        await PreparePendingPayment(fixture);
        var store = new SqliteTableSessionCommandStore(fixture.Path);
        Assert.True(await store.OpenTestCashCycleAsync("BRANCH-01", "SHIFT-1", "STORE-1", new DateOnly(2026, 10, 31), 500m, default));
        var start = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var cancel = Task.Run(async () =>
        {
            await start.Task;
            return await fixture.Call("CancelBranchTablePaymentRequest", CancelPayment(), principal: CancelPaymentPrincipal());
        });
        var cash = Task.Run(async () =>
        {
            await start.Task;
            return await fixture.Call("CompleteBranchCashSale", new
            {
                schemaVersion = 1,
                context = Context("CASH-1", "SESSION-1"),
                expectedVersion = 2,
                tenderedAmount = 300m
            }, principal: CancelPaymentPrincipal());
        });
        start.SetResult();
        await Task.WhenAll(cancel, cash);
        var cancelResult = await cancel;
        var cashResult = await cash;
        Assert.True((cancelResult.Status == 200) != (cashResult.Status == 200));
        Assert.Equal(409, cancelResult.Status == 200 ? cashResult.Status : cancelResult.Status);
        var cancelled = cancelResult.Status == 200;
        Assert.Equal(cancelled ? "Ordering" : "Completed", await fixture.Scalar("SELECT status FROM table_sessions;"));
        Assert.Equal(cancelled ? "0" : "1", await fixture.Scalar("SELECT COUNT(*) FROM cash_sales;"));
        Assert.Equal(cancelled ? "1" : "0", await fixture.Scalar("SELECT COUNT(*) FROM table_session_audit WHERE action='CancelPaymentRequest';"));
    }
}

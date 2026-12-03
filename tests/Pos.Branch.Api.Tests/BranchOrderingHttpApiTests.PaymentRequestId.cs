using System.Text.Json.Nodes;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private static async Task PrepareSecondPendingPayment(Fixture fixture)
    {
        Assert.Equal(200, (await fixture.Call("OpenBranchTable", Open("OPEN-2", "SESSION-2", "A02"))).Status);
        var order = JsonNode.Parse(System.Text.Json.JsonSerializer.Serialize(Submit("ORDER-2")))!;
        order["context"]!["tableSessionId"] = "SESSION-2";
        Assert.Equal(200, (await fixture.Call("SubmitBranchOrder", order)).Status);
        Assert.Equal(200, (await fixture.Call("RequestBranchTablePayment", CancelPayment("PAY-2", 1, "SESSION-2"))).Status);
    }

    private static object CashRequest(string id = "SHARED-ID") => new
    {
        schemaVersion = 1,
        context = Context(id, "SESSION-1"),
        expectedVersion = 2,
        tenderedAmount = 300m
    };

    [Theory]
    [InlineData("SESSION-1", 4)]
    [InlineData("SESSION-2", 2)]
    [InlineData("MISSING", 1)]
    public async Task Payment_request_id_owned_by_cash_cannot_be_rebound_even_for_another_session(string session, long version)
    {
        await using var fixture = await Fixture.CreateAsync();
        await PreparePendingPayment(fixture);
        await PrepareSecondPendingPayment(fixture);
        var store = new SqliteTableSessionCommandStore(fixture.Path);
        Assert.True(await store.OpenTestCashCycleAsync("BRANCH-01", "SHIFT-1", "STORE-1", new DateOnly(2026, 10, 31), 500m, default));
        var pc = CancelPaymentPrincipal();
        var cash = await fixture.Call("CompleteBranchCashSale", CashRequest(), principal: pc);
        Assert.Equal(200, cash.Status);
        for (var attempt = 0; attempt < 2; attempt++)
        {
            var cancel = await fixture.Call("CancelBranchTablePaymentRequest", CancelPayment("SHARED-ID", version, session), principal: pc);
            Assert.Equal(409, cancel.Status);
            Assert.Equal("RequestIdConflict", cancel.Body.GetProperty("errorCode").GetString());
            Assert.False(cancel.Body.TryGetProperty("result", out _));
        }
        Assert.Equal(cash.Body.GetRawText(), (await fixture.Call("CompleteBranchCashSale", CashRequest(), principal: pc)).Body.GetRawText());
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM cancel_payment_requests;"));
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM command_receipts WHERE request_id='SHARED-ID';"));
        Assert.Equal("PaymentPending", await fixture.Scalar("SELECT status FROM table_sessions WHERE table_session_id='SESSION-2';"));
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM cash_sales;"));
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM simulated_cash_receipt_jobs;"));
    }

    [Fact]
    public async Task Payment_request_id_owned_by_cancel_cannot_be_used_to_settle_a_different_table()
    {
        await using var fixture = await Fixture.CreateAsync();
        await PreparePendingPayment(fixture);
        await PrepareSecondPendingPayment(fixture);
        var store = new SqliteTableSessionCommandStore(fixture.Path);
        Assert.True(await store.OpenTestCashCycleAsync("BRANCH-01", "SHIFT-1", "STORE-1", new DateOnly(2026, 10, 31), 500m, default));
        var pc = CancelPaymentPrincipal();
        var cancel = await fixture.Call("CancelBranchTablePaymentRequest", CancelPayment("SHARED-ID", 2, "SESSION-2"), principal: pc);
        Assert.Equal(200, cancel.Status);
        Assert.Equal(409, (await fixture.Call("CompleteBranchCashSale", CashRequest(), principal: pc)).Status);
        Assert.Equal(cancel.Body.GetRawText(), (await fixture.Call("CancelBranchTablePaymentRequest", CancelPayment("SHARED-ID", 2, "SESSION-2"), principal: pc)).Body.GetRawText());
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM cash_sales;"));
        Assert.Equal("PaymentPending", await fixture.Scalar("SELECT status FROM table_sessions WHERE table_session_id='SESSION-1';"));
    }

    [Fact]
    public async Task Payment_request_id_racing_across_cash_and_cancel_belongs_to_exactly_one_action()
    {
        await using var fixture = await Fixture.CreateAsync();
        await PreparePendingPayment(fixture);
        await PrepareSecondPendingPayment(fixture);
        var store = new SqliteTableSessionCommandStore(fixture.Path);
        Assert.True(await store.OpenTestCashCycleAsync("BRANCH-01", "SHIFT-1", "STORE-1", new DateOnly(2026, 10, 31), 500m, default));
        var start = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var cashTask = Task.Run(async () => { await start.Task; return await fixture.Call("CompleteBranchCashSale", CashRequest(), principal: CancelPaymentPrincipal()); });
        var cancelTask = Task.Run(async () => { await start.Task; return await fixture.Call("CancelBranchTablePaymentRequest", CancelPayment("SHARED-ID", 2, "SESSION-2"), principal: CancelPaymentPrincipal()); });
        start.SetResult();
        var results = await Task.WhenAll(cashTask, cancelTask);
        Assert.Single(results, result => result.Status == 200);
        Assert.Single(results, result => result.Status == 409);
        Assert.Equal("1", await fixture.Scalar("SELECT (SELECT COUNT(*) FROM cash_sales WHERE request_id='SHARED-ID') + (SELECT COUNT(*) FROM cancel_payment_requests WHERE request_id='SHARED-ID');"));
    }
}

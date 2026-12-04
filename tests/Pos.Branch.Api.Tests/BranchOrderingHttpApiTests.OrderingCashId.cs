using System.Text.Json;
using System.Text.Json.Nodes;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private static async Task<string> OrderingCashFingerprint(Fixture fixture)
    {
        var values = new List<string?>();
        foreach (var table in new[] { "table_sessions", "table_session_billing_policy", "command_receipts", "table_session_audit",
            "cloud_sync_outbox", "bill_preview_snapshots", "production_order_snapshots", "print_jobs", "order_batches",
            "order_lines", "order_line_options", "cancellation_requests", "cancellation_request_lines", "cash_sales", "simulated_cash_receipt_jobs" })
        {
            values.Add(await fixture.Scalar($"SELECT COUNT(*) FROM {table};"));
        }
        values.Add(await fixture.Scalar("SELECT group_concat(table_session_id || ':' || status || ':' || version) FROM (SELECT * FROM table_sessions ORDER BY table_session_id);"));
        values.Add(await fixture.Scalar("SELECT group_concat(next_sequence) FROM cloud_sync_branch_sequences;"));
        values.Add(await fixture.Scalar("SELECT group_concat(content_json) FROM bill_preview_snapshots;"));
        values.Add(await fixture.Scalar("SELECT group_concat(result_json) FROM cash_sales;"));
        return JsonSerializer.Serialize(values);
    }

    [Theory]
    [InlineData("OpenBranchTable", true)]
    [InlineData("OpenBranchTable", false)]
    [InlineData("SubmitBranchOrder", true)]
    [InlineData("SubmitBranchOrder", false)]
    [InlineData("RequestBranchTablePayment", true)]
    [InlineData("RequestBranchTablePayment", false)]
    [InlineData("RequestBranchCancellation", true)]
    [InlineData("RequestBranchCancellation", false)]
    public async Task Ordering_cash_id_collision_rolls_back_accepted_and_rejected_paths(string endpoint, bool valid)
    {
        await using var fixture = await Fixture.CreateAsync(cancellationEnabled: true);
        await PreparePendingPayment(fixture);
        var store = new SqliteTableSessionCommandStore(fixture.Path);
        Assert.True(await store.OpenTestCashCycleAsync("BRANCH-01", "SHIFT-1", "STORE-1", new DateOnly(2026, 10, 31), 500m, default));
        var pc = CancelPaymentPrincipal();
        var cash = await fixture.Call("CompleteBranchCashSale", CashRequest(), principal: pc);
        Assert.Equal(200, cash.Status);
        Assert.Equal(200, (await fixture.Call("OpenBranchTable", Open("OPEN-2", "SESSION-2", "A02"))).Status);
        var order = JsonNode.Parse(JsonSerializer.Serialize(Submit("ORDER-2")))!;
        order["context"]!["tableSessionId"] = "SESSION-2";
        Assert.Equal(200, (await fixture.Call("SubmitBranchOrder", order)).Status);
        var line = await fixture.Scalar("SELECT order_line_id FROM order_lines WHERE table_session_id='SESSION-2' LIMIT 1;");
        var target = valid ? "SESSION-2" : "MISSING";
        object payload = endpoint switch
        {
            "OpenBranchTable" => Open("SHARED-ID", "SESSION-3", valid ? "A01" : "UNKNOWN"),
            "SubmitBranchOrder" => Submit("SHARED-ID"),
            "RequestBranchTablePayment" => CancelPayment("SHARED-ID", 1, target),
            _ => new { schemaVersion = 1, context = Context("SHARED-ID", target), lines = new[] { new { orderLineId = line, quantity = 1 } } }
        };
        var request = JsonNode.Parse(JsonSerializer.Serialize(payload))!;
        if (endpoint == "SubmitBranchOrder") request["context"]!["tableSessionId"] = target;
        var principal = endpoint == "RequestBranchCancellation" ? CancelPaymentPrincipal("Mobile") : pc;
        var before = await OrderingCashFingerprint(fixture);
        for (var attempt = 0; attempt < 2; attempt++)
        {
            var conflict = await fixture.Call(endpoint, request, principal: principal);
            Assert.Equal(409, conflict.Status);
            Assert.Equal("no-store", conflict.CacheControl);
            Assert.Equal("RequestIdConflict", conflict.Body.GetProperty("errorCode").GetString());
            Assert.False(conflict.Body.TryGetProperty("result", out _));
            Assert.Equal(before, await OrderingCashFingerprint(fixture));
        }
        Assert.Equal(404, (await fixture.Call("GetOrderingCommandStatus", routeValue: "SHARED-ID")).Status);
        Assert.Equal(cash.Body.GetRawText(), (await fixture.Call("CompleteBranchCashSale", CashRequest(), principal: pc)).Body.GetRawText());
        if (valid)
        {
            request["context"]!["requestId"] = "FRESH-ID";
            Assert.Equal(200, (await fixture.Call(endpoint, request, principal: principal)).Status);
        }
    }
}

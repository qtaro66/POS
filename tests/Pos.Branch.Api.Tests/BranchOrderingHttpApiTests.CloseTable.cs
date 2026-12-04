using System.Security.Claims;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private static object CloseEmpty(string id = "CLOSE-1", long version = 1, string? reason = "Opened wrong table", string session = "SESSION-1", int schema = 1) =>
        new { schemaVersion = schema, context = Context(id, session), expectedVersion = version, reason };

    [Fact]
    public async Task Close_empty_table_is_durable_audited_available_and_cannot_close_a_replacement_session()
    {
        await using var fixture = await Fixture.CreateAsync();
        Assert.Equal(200, (await fixture.Call("OpenBranchTable", Open("OPEN-1", "SESSION-1", "A01"))).Status);
        var request = CloseEmpty();
        var closed = await fixture.Call("CloseBranchTable", request, principal: CancelPaymentPrincipal());
        Assert.Equal(200, closed.Status); Assert.Equal("no-store", closed.CacheControl);
        Assert.Equal("Closed", closed.Body.GetProperty("result").GetProperty("tableSessionStatus").GetString());
        Assert.Equal(2, closed.Body.GetProperty("result").GetProperty("tableVersion").GetInt64());
        Assert.Equal("Opened wrong table", await fixture.Scalar("SELECT reason FROM table_session_audit WHERE action='CloseTable';"));
        Assert.Equal("EMP-1:DEV-1:SESSION-1:A01", await fixture.Scalar("SELECT employee_id||':'||device_id||':'||table_session_id||':'||current_table_id FROM table_session_audit WHERE action='CloseTable';"));
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM cloud_sync_outbox WHERE action='CloseTable';"));
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM print_jobs;"));
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM bill_preview_snapshots;"));
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM cash_sales;"));
        Assert.Equal(404, (await fixture.Call("GetBranchOrderingSessionDetail", routeValue: "SESSION-1")).Status);
        Assert.Equal(200, (await fixture.Call("OpenBranchTable", Open("OPEN-2", "SESSION-2", "A01"))).Status);
        Assert.Equal(closed.Body.GetRawText(), (await fixture.Call("CloseBranchTable", request, principal: CancelPaymentPrincipal())).Body.GetRawText());
        Assert.Equal("Ordering", await fixture.Scalar("SELECT status FROM table_sessions WHERE table_session_id='SESSION-2';"));
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM close_table_requests;"));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData(" ")]
    [InlineData(" reason ")]
    [InlineData("line\nbreak")]
    public async Task Close_empty_table_invalid_reason_never_creates_a_request(string? reason)
    {
        await using var fixture = await Fixture.CreateAsync();
        Assert.Equal(400, (await fixture.Call("CloseBranchTable", CloseEmpty(reason: reason), principal: CancelPaymentPrincipal())).Status);
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM close_table_requests;"));
    }

    [Theory]
    [InlineData("Mobile")]
    [InlineData("Unknown")]
    public async Task Close_empty_table_requires_pc_pos_and_authenticated_matching_identity(string role)
    {
        await using var fixture = await Fixture.CreateAsync();
        Assert.Equal(403, (await fixture.Call("CloseBranchTable", CloseEmpty(), principal: CancelPaymentPrincipal(role))).Status);
        Assert.Equal(401, (await fixture.Call("CloseBranchTable", CloseEmpty(), principal: new ClaimsPrincipal())).Status);
        Assert.Equal(400, (await fixture.Call("CloseBranchTable", CloseEmpty(), principal: CancelPaymentPrincipal(branch: "OTHER"))).Status);
        Assert.Equal(400, (await fixture.Call("CloseBranchTable", CloseEmpty(), principal: CancelPaymentPrincipal(), https: false)).Status);
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM close_table_requests;"));
    }

    [Fact]
    public async Task Close_empty_table_contract_limits_and_missing_session_are_fail_closed()
    {
        await using var fixture = await Fixture.CreateAsync();
        foreach (var request in new[] { CloseEmpty(version: 0), CloseEmpty(schema: 2), CloseEmpty(reason: new string('x', 501)) })
        {
            Assert.Equal(400, (await fixture.Call("CloseBranchTable", request, principal: CancelPaymentPrincipal())).Status);
        }
        var missing = await fixture.Call("CloseBranchTable", CloseEmpty(), principal: CancelPaymentPrincipal());
        Assert.Equal(409, missing.Status);
        Assert.Equal("TableSessionNotFound", missing.Body.GetProperty("result").GetProperty("errorCode").GetString());
        Assert.Equal(missing.Body.GetRawText(), (await fixture.Call("CloseBranchTable", CloseEmpty(), principal: CancelPaymentPrincipal())).Body.GetRawText());
    }

    [Fact]
    public async Task Close_empty_table_rejects_remaining_items_and_payment_pending_without_changes()
    {
        await using var fixture = await Fixture.CreateAsync();
        Assert.Equal(200, (await fixture.Call("OpenBranchTable", Open("OPEN-1", "SESSION-1", "A01"))).Status);
        Assert.Equal(200, (await fixture.Call("SubmitBranchOrder", Submit("ORDER-1"))).Status);
        var items = await fixture.Call("CloseBranchTable", CloseEmpty(), principal: CancelPaymentPrincipal());
        Assert.Equal(409, items.Status);
        Assert.Equal("TableHasRemainingItems", items.Body.GetProperty("result").GetProperty("errorCode").GetString());
        Assert.Equal(200, (await fixture.Call("RequestBranchTablePayment", CancelPayment("PAY-1", 1))).Status);
        var pending = await fixture.Call("CloseBranchTable", CloseEmpty("CLOSE-2", 2), principal: CancelPaymentPrincipal());
        Assert.Equal(409, pending.Status);
        Assert.Equal("InvalidTableSessionState", pending.Body.GetProperty("result").GetProperty("errorCode").GetString());
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM table_session_audit WHERE action='CloseTable';"));
    }

    [Fact]
    public async Task Close_empty_table_conflicts_bind_reason_version_and_action_without_overwriting_receipts()
    {
        await using var fixture = await Fixture.CreateAsync();
        Assert.Equal(200, (await fixture.Call("OpenBranchTable", Open("OPEN-1", "SESSION-1", "A01"))).Status);
        var stale = await fixture.Call("CloseBranchTable", CloseEmpty(version: 2), principal: CancelPaymentPrincipal());
        Assert.Equal(409, stale.Status);
        var conflict = await fixture.Call("CloseBranchTable", CloseEmpty(), principal: CancelPaymentPrincipal());
        Assert.Equal("RequestIdConflict", conflict.Body.GetProperty("errorCode").GetString());
        Assert.Equal(200, (await fixture.Call("CloseBranchTable", CloseEmpty("CLOSE-2"), principal: CancelPaymentPrincipal())).Status);
        foreach (var request in new[] { CloseEmpty("CLOSE-2", reason: "Another reason"), CloseEmpty("OPEN-1") })
        {
            var rejected = await fixture.Call("CloseBranchTable", request, principal: CancelPaymentPrincipal());
            Assert.Equal(409, rejected.Status); Assert.Equal("RequestIdConflict", rejected.Body.GetProperty("errorCode").GetString());
        }
        Assert.Equal(stale.Body.GetRawText(), (await fixture.Call("CloseBranchTable", CloseEmpty(version: 2), principal: CancelPaymentPrincipal())).Body.GetRawText());
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM table_session_audit WHERE action='CloseTable';"));
    }

    [Fact]
    public async Task Close_empty_table_racing_order_submission_never_discards_an_accepted_order()
    {
        await using var fixture = await Fixture.CreateAsync();
        Assert.Equal(200, (await fixture.Call("OpenBranchTable", Open("OPEN-1", "SESSION-1", "A01"))).Status);
        var start = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var close = Task.Run(async () => { await start.Task; return await fixture.Call("CloseBranchTable", CloseEmpty(), principal: CancelPaymentPrincipal()); });
        var order = Task.Run(async () => { await start.Task; return await fixture.Call("SubmitBranchOrder", Submit("ORDER-1")); });
        start.SetResult(); var results = await Task.WhenAll(close, order);
        Assert.Single(results, result => result.Status == 200); Assert.Single(results, result => result.Status == 409);
        var closed = results[0].Status == 200;
        Assert.Equal(closed ? "Closed" : "Ordering", await fixture.Scalar("SELECT status FROM table_sessions;"));
        Assert.Equal(closed ? "0" : "2", await fixture.Scalar("SELECT COUNT(*) FROM order_lines;"));
        Assert.Equal(closed ? "1" : "0", await fixture.Scalar("SELECT COUNT(*) FROM table_session_audit WHERE action='CloseTable';"));
    }
}

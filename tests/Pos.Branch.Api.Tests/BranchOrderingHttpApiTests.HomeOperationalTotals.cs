using System.Globalization;
using System.Security.Claims;
using System.Text.Json;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    [Fact]
    public async Task Home_totals_count_actual_partial_units_by_confirmation_day()
    {
        await using var f = await Fixture.CreateAsync(); await f.Call("OpenBranchTable", Open("OPEN-1", "SESSION-1", "A01"));
        var order = JsonSerializer.SerializeToNode(Submit("ORDER-1"))!; order["lines"]![0]!["quantity"] = 3;
        await f.Call("SubmitBranchOrder", order); var id = (await f.Scalar("SELECT order_line_id FROM order_lines ORDER BY line_sequence LIMIT 1;"))!;
        var store = new SqliteTableSessionCommandStore(f.Path); const string branch = "BRANCH-01";
        Assert.True(await store.ExecuteAtomicallyAsync((t, ct) => t.TryReserveCancellationAsync(branch, "SESSION-1", "C-1", new Dictionary<string, int> { [id] = 3 }, ct, "reason"), default));
        var pending = await f.Call(OperationalTotals, principal: LifecyclePrincipal()); Assert.Equal(0, pending.Body.GetProperty("confirmedCancelledQuantity").GetInt64());
        var now = DateTimeOffset.UtcNow; Assert.NotNull(await store.QueueCancellationInspectionAsync(branch, "C-1", now, default));
        Assert.True(await store.RecordCancellationProductionAsync(branch, "C-1", "EMP-1", now, [new(id, 3, 0, 0, 0)], default));
        Assert.Equal("PartiallyConfirmed", await store.ConfirmCancellationAsync(branch, "C-1", "EMP-1", now, [new(id, 2, 0, 0, 0)], new HashSet<string> { "ITEM-1" }, default));
        var before = await CashHistoryFingerprint(f); var current = await store.ReadHomeOperationalTotalsAsync(branch, now.AddTicks(1));
        Assert.Equal(2, current.ConfirmedCancelledQuantity);
        var tomorrow = await store.ReadHomeOperationalTotalsAsync(branch, now.AddDays(1)); Assert.Equal(0, tomorrow.ConfirmedCancelledQuantity); Assert.Equal(1, tomorrow.OpenedBeforeToday.TableCount);
        Assert.Equal(before, await CashHistoryFingerprint(f));
        var foreign = await store.ReadHomeOperationalTotalsAsync("OTHER", now.AddDays(1)); Assert.Equal("0", foreign.OutstandingAmount); Assert.Equal(0, foreign.ConfirmedCancelledQuantity);
    }
    private const string OperationalTotals = "GetHomeOperationalTotals";
    [Fact]
    public async Task Home_totals_include_more_than_one_active_table_page()
    {
        await using var f = await Fixture.CreateAsync();
        for (var i = 0; i < 51; i++) Assert.Equal(200, (await f.Call("OpenBranchTable", Open("OPEN-" + i, "SESSION-" + i, "A" + i))).Status);
        var before = await CashHistoryFingerprint(f); var r = await f.Call(OperationalTotals, principal: LifecyclePrincipal());
        Assert.Equal(200, r.Status); Assert.Equal(51, r.Body.GetProperty("openedToday").GetProperty("tableCount").GetInt64() + r.Body.GetProperty("openedBeforeToday").GetProperty("tableCount").GetInt64());
        Assert.Equal("0", r.Body.GetProperty("outstandingAmount").GetString()); Assert.Equal(before, await CashHistoryFingerprint(f));
    }
    [Fact]
    public async Task Home_totals_use_original_opening_day_and_authoritative_bill_without_writes()
    {
        await using var f = await Fixture.CreateAsync();
        await f.Call("OpenBranchTable", Open("OPEN-1", "SESSION-1", "A01")); await f.Call("SubmitBranchOrder", Submit("ORDER-1"));
        await f.Call("OpenBranchTable", Open("OPEN-2", "SESSION-2", "A02"));
        await f.Execute("UPDATE table_session_audit SET occurred_at='2000-01-01T00:00:00.0000000Z' WHERE table_session_id='SESSION-1' AND action='OpenTable';");
        var detail = await f.Call("GetBranchOrderingSessionDetail", routeValue: "SESSION-1");
        var expected = detail.Body.GetProperty("billPreviewTotals").GetProperty("netTotal").GetDecimal().ToString("G29", CultureInfo.InvariantCulture);
        var before = await CashHistoryFingerprint(f); var r = await f.Call(OperationalTotals, principal: LifecyclePrincipal());
        Assert.Equal(200, r.Status); Assert.Equal("no-store", r.CacheControl);
        Assert.Equal(1, r.Body.GetProperty("openedToday").GetProperty("tableCount").GetInt64());
        Assert.Equal("0", r.Body.GetProperty("openedToday").GetProperty("amount").GetString());
        Assert.Equal(1, r.Body.GetProperty("openedBeforeToday").GetProperty("tableCount").GetInt64());
        Assert.Equal(expected, r.Body.GetProperty("openedBeforeToday").GetProperty("amount").GetString());
        Assert.Equal(expected, r.Body.GetProperty("outstandingAmount").GetString());
        Assert.Equal(0, r.Body.GetProperty("confirmedCancelledQuantity").GetInt64()); Assert.Equal(before, await CashHistoryFingerprint(f));
    }
    [Fact]
    public async Task Home_totals_empty_are_confirmed_zero()
    {
        await using var f = await Fixture.CreateAsync(); var r = await f.Call(OperationalTotals, principal: LifecyclePrincipal());
        Assert.Equal(200, r.Status); Assert.Equal("0", r.Body.GetProperty("outstandingAmount").GetString()); Assert.Equal(0, r.Body.GetProperty("confirmedCancelledQuantity").GetInt64());
    }
    [Theory]
    [InlineData("PartiallyPaid")]
    [InlineData("missingOpening")]
    [InlineData("futureOpening")]
    [InlineData("missingPolicy")]
    [InlineData("missingReceipt")]
    public async Task Home_totals_fail_closed_for_incomplete_financial_or_opening_proof(string mode)
    {
        await using var f = await Fixture.CreateAsync(); await f.Call("OpenBranchTable", Open("OPEN-1", "SESSION-1", "A01")); await f.Call("SubmitBranchOrder", Submit("ORDER-1"));
        await f.Execute(mode switch
        {
            "PartiallyPaid" => "UPDATE table_sessions SET status='PartiallyPaid';",
            "missingOpening" => "DELETE FROM table_session_audit WHERE action='OpenTable';",
            "futureOpening" => "UPDATE table_session_audit SET occurred_at='2100-01-01T00:00:00.0000000Z' WHERE action='OpenTable';",
            "missingReceipt" => "DELETE FROM command_receipts WHERE request_id='ORDER-1';",
            _ => "DELETE FROM table_session_billing_policy;"
        });
        var before = await CashHistoryFingerprint(f); var r = await f.Call(OperationalTotals, principal: LifecyclePrincipal());
        Assert.Equal(503, r.Status); Assert.Equal(before, await CashHistoryFingerprint(f));
    }
    [Theory]
    [InlineData("?businessDate=2000-01-01")]
    [InlineData("?branchId=OTHER")]
    [InlineData("?pin=PRIVATE")]
    public async Task Home_totals_reject_scope_overrides(string query)
    {
        await using var f = await Fixture.CreateAsync(); var r = await f.Call(OperationalTotals, principal: LifecyclePrincipal(), query: query); Assert.Equal(400, r.Status); Assert.Equal("no-store", r.CacheControl);
    }
    [Theory]
    [InlineData("Mobile")]
    [InlineData("Kitchen")]
    [InlineData("anonymous")]
    [InlineData("incomplete")]
    public async Task Home_totals_require_complete_pc_identity(string mode)
    {
        await using var f = await Fixture.CreateAsync(); var principal = mode == "anonymous" ? new ClaimsPrincipal() : LifecyclePrincipal(mode == "incomplete" ? "PcPos" : mode);
        if (mode == "incomplete") { var identity = (ClaimsIdentity)principal.Identity!; identity.RemoveClaim(identity.Claims.Single(c => c.Value == "EMP-1")); }
        var r = await f.Call(OperationalTotals, principal: principal); Assert.Equal(403, r.Status);
    }
    [Fact]
    public async Task Home_totals_reject_body_chunked_and_http()
    {
        await using var f = await Fixture.CreateAsync();
        Assert.Equal(400, (await f.Call(OperationalTotals, new { value = "PRIVATE" }, principal: LifecyclePrincipal())).Status);
        Assert.Equal(400, (await f.Call(OperationalTotals, new { value = "PRIVATE" }, principal: LifecyclePrincipal(), unknownLength: true)).Status);
        Assert.Equal(400, (await f.Call(OperationalTotals, principal: LifecyclePrincipal(), https: false)).Status);
    }
}

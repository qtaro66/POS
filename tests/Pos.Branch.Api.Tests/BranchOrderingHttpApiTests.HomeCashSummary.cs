using System.Globalization;
using System.Security.Claims;
using System.Text.Json;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private const string HomeCash = "GetHomeCashSummary";
    [Fact]
    public async Task Home_cash_summary_counts_current_branch_captures_and_validates_original_evidence_without_writes()
    {
        await using var f = await Fixture.CreateAsync(); await SavedCashHistory(f); await SavedCashHistory(f); await SavedCashHistory(f, zero: true);
        await SavedCashHistory(f, "OTHER"); await SavedCashHistory(f, day: "2000-01-01");
        await f.Execute("UPDATE master_data_sellable_items SET display_name='CURRENT',resolved_price='999'; UPDATE table_sessions SET table_id='CURRENT';");
        var before = await CashHistoryFingerprint(f); var r = await f.Call(HomeCash, principal: LifecyclePrincipal());
        Assert.Equal(200, r.Status); Assert.Equal("no-store", r.CacheControl); Assert.Equal(9, r.Body.EnumerateObject().Count());
        Assert.Equal("BRANCH-01", r.Body.GetProperty("branchId").GetString()); Assert.Equal(CashHistoryDay(), r.Body.GetProperty("businessDate").GetString()); Assert.Equal("Cash", r.Body.GetProperty("paymentMethod").GetString());
        Assert.Equal(3, r.Body.GetProperty("receiptCount").GetInt64()); Assert.Equal("220", r.Body.GetProperty("appliedAmount").GetString()); Assert.Equal("300", r.Body.GetProperty("tenderedAmount").GetString()); Assert.Equal("80", r.Body.GetProperty("changeAmount").GetString());
        Assert.DoesNotContain("HISTORICAL", r.Body.GetRawText()); Assert.DoesNotContain("CURRENT", r.Body.GetRawText()); Assert.Equal(before, await CashHistoryFingerprint(f));
    }
    [Fact]
    public async Task Home_cash_summary_empty_is_confirmed_zero_and_does_not_create_simulation_or_audit_state()
    {
        await using var f = await Fixture.CreateAsync(); var before = await CashHistoryFingerprint(f); var r = await f.Call(HomeCash, principal: LifecyclePrincipal());
        Assert.Equal(200, r.Status); Assert.Equal(0, r.Body.GetProperty("receiptCount").GetInt64()); foreach (var field in new[] { "appliedAmount", "tenderedAmount", "changeAmount" }) Assert.Equal("0", r.Body.GetProperty(field).GetString()); Assert.Equal(before, await CashHistoryFingerprint(f));
    }
    [Theory]
    [InlineData("Mobile")]
    [InlineData("Kitchen")]
    [InlineData("incomplete")]
    [InlineData("anonymous")]
    public async Task Home_cash_summary_requires_complete_pc_identity_without_extra_cash_permission(string mode)
    {
        await using var f = await Fixture.CreateAsync(); await SavedCashHistory(f); var p = mode == "anonymous" ? new ClaimsPrincipal() : LifecyclePrincipal(mode is "Mobile" or "Kitchen" ? mode : "PcPos");
        if (mode == "incomplete") { var identity = (ClaimsIdentity)p.Identity!; identity.RemoveClaim(identity.Claims.Single(c => c.Value == "EMP-1")); }
        var r = await f.Call(HomeCash, principal: p); Assert.Equal(403, r.Status); Assert.Equal("no-store", r.CacheControl);
    }
    [Theory]
    [InlineData("?businessDate=2000-01-01")]
    [InlineData("?branchId=OTHER")]
    [InlineData("?pin=PRIVATE")]
    [InlineData("?limit=1&limit=2")]
    public async Task Home_cash_summary_rejects_query_scope_instead_of_turning_home_into_a_report(string query)
    {
        await using var f = await Fixture.CreateAsync(); var before = await CashHistoryFingerprint(f); var r = await f.Call(HomeCash, principal: LifecyclePrincipal(), query: query); Assert.Equal(400, r.Status); Assert.Equal("no-store", r.CacheControl); Assert.DoesNotContain("PRIVATE", r.Body.GetRawText()); Assert.Equal(before, await CashHistoryFingerprint(f));
    }
    [Theory]
    [InlineData("job")]
    [InlineData("bill")]
    [InlineData("amount")]
    [InlineData("result")]
    public async Task Home_cash_summary_never_returns_partial_totals_when_selected_evidence_is_corrupt(string mode)
    {
        await using var f = await Fixture.CreateAsync(); await SavedCashHistory(f); var saved = await SavedCashHistory(f);
        await f.Execute(mode switch
        {
            "job" => $"DELETE FROM simulated_cash_receipt_jobs WHERE request_id='{saved.Request}';",
            "bill" => $"UPDATE cash_sales SET bill_snapshot_json=json_set(bill_snapshot_json,'$.netTotal',999,'$.items',json('[]')) WHERE request_id='{saved.Request}';",
            "amount" => $"UPDATE cash_sales SET result_json=json_set(result_json,'$.ChangeAmount',999) WHERE request_id='{saved.Request}';",
            _ => $"UPDATE cash_sales SET result_json=json_set(result_json,'$.PrintStatus','FOREIGN') WHERE request_id='{saved.Request}';"
        });
        var before = await CashHistoryFingerprint(f); var r = await f.Call(HomeCash, principal: LifecyclePrincipal()); Assert.Equal(503, r.Status); Assert.Equal("no-store", r.CacheControl); Assert.Equal(JsonValueKind.Undefined, r.Body.ValueKind); Assert.Equal(before, await CashHistoryFingerprint(f));
    }
    [Fact]
    public async Task Home_cash_summary_counts_more_than_a_history_page_in_one_observation()
    {
        await using var f = await Fixture.CreateAsync();
        for (var i = 0; i < 51; i++) await SavedCashHistory(f, financials: false);
        var before = await CashHistoryFingerprint(f); var r = await f.Call(HomeCash, principal: LifecyclePrincipal());
        Assert.Equal(200, r.Status); Assert.Equal(51, r.Body.GetProperty("receiptCount").GetInt64());
        Assert.Equal("5610", r.Body.GetProperty("appliedAmount").GetString()); Assert.Equal("7650", r.Body.GetProperty("tenderedAmount").GetString()); Assert.Equal("2040", r.Body.GetProperty("changeAmount").GetString());
        Assert.Equal(before, await CashHistoryFingerprint(f));
    }
    private static async Task SetHomeCashAmounts(Fixture f, string request, decimal applied, decimal tendered, decimal change)
    {
        var json = await f.Scalar($"SELECT result_json FROM cash_sales WHERE request_id='{request}';"); var saved = JsonSerializer.Deserialize<CashSaleResult>(json!)!;
        var replacement = JsonSerializer.Serialize(saved with { AppliedAmount = applied, TenderedAmount = tendered, ChangeAmount = change }).Replace("'", "''", StringComparison.Ordinal);
        await f.Execute($"UPDATE cash_sales SET result_json='{replacement}',bill_snapshot_json='{{}}' WHERE request_id='{request}';");
    }
    [Fact]
    public async Task Home_cash_summary_keeps_exact_fractional_and_above_decimal_total_precision()
    {
        await using var f = await Fixture.CreateAsync(); var one = await SavedCashHistory(f, financials: false); var two = await SavedCashHistory(f, financials: false);
        await SetHomeCashAmounts(f, one.Request, 0.1000000000000000000000000001m, 1, 0.8999999999999999999999999999m); await SetHomeCashAmounts(f, two.Request, 0.2m, 1, 0.8m);
        var r = await f.Call(HomeCash, principal: LifecyclePrincipal()); Assert.Equal(200, r.Status); Assert.Equal("0.3000000000000000000000000001", r.Body.GetProperty("appliedAmount").GetString()); Assert.Equal("1.6999999999999999999999999999", r.Body.GetProperty("changeAmount").GetString());
        await SetHomeCashAmounts(f, one.Request, decimal.MaxValue, decimal.MaxValue, 0); await SetHomeCashAmounts(f, two.Request, decimal.MaxValue, decimal.MaxValue, 0); r = await f.Call(HomeCash, principal: LifecyclePrincipal()); Assert.Equal(200, r.Status); Assert.Equal("158456325028528675187087900670", r.Body.GetProperty("appliedAmount").GetString());
    }
    [Fact]
    public async Task Home_cash_summary_resolves_branch_midnight_without_inheriting_current_store_or_operator()
    {
        await using var f = await Fixture.CreateAsync(); await SavedCashHistory(f, day: "2026-11-13"); await SavedCashHistory(f, day: "2026-11-14", zero: true);
        var store = new SqliteTableSessionCommandStore(f.Path); var before = await CashHistoryFingerprint(f);
        var old = await store.ReadHomeCashSummaryAsync("BRANCH-01", DateTimeOffset.Parse("2026-11-13T16:59:59.9999999Z", CultureInfo.InvariantCulture)); var next = await store.ReadHomeCashSummaryAsync("BRANCH-01", DateTimeOffset.Parse("2026-11-13T17:00:00Z", CultureInfo.InvariantCulture));
        Assert.Equal("2026-11-13", old.BusinessDate); Assert.Equal("110", old.AppliedAmount); Assert.Equal("2026-11-14", next.BusinessDate); Assert.Equal("0", next.AppliedAmount); Assert.Equal(1, old.ReceiptCount); Assert.Equal(1, next.ReceiptCount); Assert.Equal(before, await CashHistoryFingerprint(f));
    }
    [Fact]
    public async Task Home_cash_summary_rejects_body_and_unencrypted_access_without_writes()
    {
        await using var f = await Fixture.CreateAsync(); var before = await CashHistoryFingerprint(f); Assert.Equal(400, (await f.Call(HomeCash, new { pin = "PRIVATE" }, principal: LifecyclePrincipal())).Status); Assert.Equal(400, (await f.Call(HomeCash, new { pin = "PRIVATE" }, principal: LifecyclePrincipal(), unknownLength: true)).Status); Assert.Equal(400, (await f.Call(HomeCash, principal: LifecyclePrincipal(), https: false)).Status); Assert.Equal(before, await CashHistoryFingerprint(f));
    }
}

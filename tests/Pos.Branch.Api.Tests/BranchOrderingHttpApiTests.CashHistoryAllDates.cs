using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private static async Task<string[]> CashAllDateSetup(Fixture f)
    {
        var ids = await CashShiftSearchSetup(f);
        for (var i = 0; i < ids.Length; i++)
        {
            var day = CashHistoryDay(DateTimeOffset.UtcNow.AddDays(i == 0 ? -2 : i == 1 ? -1 : 0));
            await f.Execute($"UPDATE cash_sales SET result_json=json_set(result_json,'$.BusinessDate','{day}') WHERE request_id='{ids[i]}';");
        }
        return ids;
    }


    public sealed partial class CashReadCases
    {
        [Fact]
        public async Task Cash_all_dates_is_explicit_branch_wide_and_combines_all_captured_attribution_filters()
        {
            await using var f = await Fixture.CreateAsync(); var ids = await CashAllDateSetup(f); var before = await CashHistoryFingerprint(f);
            var normal = await f.Call("GetCashHistory", principal: LifecyclePrincipal()); Assert.Equal(2, normal.Body.GetProperty("items").GetArrayLength()); Assert.False(normal.Body.GetProperty("criteria").TryGetProperty("allDates", out _));
            var all = await f.Call("GetCashHistory", principal: HistoryViewer("device"), query: "?allDates=true"); Assert.Equal(200, all.Status); Assert.Equal("no-store", all.CacheControl); Assert.Equal(4, all.Body.GetProperty("items").GetArrayLength()); Assert.True(all.Body.GetProperty("criteria").GetProperty("allDates").GetBoolean()); Assert.Equal(3, all.Body.GetProperty("items").EnumerateArray().Select(r => r.GetProperty("businessDate").GetString()).Distinct().Count());
            var filtered = await f.Call("GetCashHistory", principal: LifecyclePrincipal(), query: "?allDates=true&employeeId=ORIGINAL-A&storeSessionId=STORE-A&shiftId=SHIFT-A&paymentMethod=Cash&status=Completed"); Assert.Equal(2, filtered.Body.GetProperty("items").GetArrayLength());
            var original = filtered.Body.GetProperty("items")[1]; var session = original.GetProperty("tableSessionId").GetString(); var receipt = original.GetProperty("receiptNumber").GetString();
            Assert.Single((await f.Call("GetCashHistory", principal: LifecyclePrincipal(), query: "?allDates=true&tableSessionId=" + session + "&receiptNumber=" + Uri.EscapeDataString(receipt!))).Body.GetProperty("items").EnumerateArray());
            Assert.Empty((await f.Call("GetCashHistory", principal: LifecyclePrincipal(), query: "?allDates=true&shiftId=MISSING")).Body.GetProperty("items").EnumerateArray()); Assert.Equal(before, await CashHistoryFingerprint(f));
        }
        [Theory]
        [InlineData("allDates=")]
        [InlineData("allDates=false")]
        [InlineData("allDates=True")]
        [InlineData("allDates=1")]
        [InlineData("allDates=true&allDates=true")]
        [InlineData("allDates=true&businessDate=2026-12-15")]
        [InlineData("allDates=true&pin=PRIVATE")]
        public async Task Cash_all_dates_rejects_ambiguous_conflicting_or_private_query_scopes(string query)
        {
            await using var f = await Fixture.CreateAsync(); Assert.Equal(400, (await f.Call("GetCashHistory", principal: LifecyclePrincipal(), query: "?" + query)).Status);
            await Assert.ThrowsAsync<ArgumentException>(() => new SqliteTableSessionCommandStore(f.Path).ReadCashHistoryPageAsync("BRANCH-01", DateTimeOffset.UtcNow, new(BusinessDate: "2026-12-15", AllDates: true)));
        }
        [Fact]
        public async Task Cash_all_dates_cursor_scope_high_water_and_reference_day_stay_pinned_across_midnight_and_appends()
        {
            await using var f = await Fixture.CreateAsync(); var ids = await CashAllDateSetup(f); var store = new SqliteTableSessionCommandStore(f.Path); var now = DateTimeOffset.UtcNow; var query = new CashHistoryQuery(AllDates: true, Limit: 1);
            var first = await store.ReadCashHistoryPageAsync("BRANCH-01", now, query); Assert.Equal(ids[3], Assert.Single(first.Items).RequestId); Assert.NotNull(first.NextCursor);
            var added = await SavedCashHistory(f, day: CashHistoryDay(now.AddDays(-5)));
            await Assert.ThrowsAsync<ArgumentException>(() => store.ReadCashHistoryPageAsync("BRANCH-01", now, query with { AllDates = false, Cursor = first.NextCursor }));
            var page = first; var traversed = new List<string> { first.Items[0].RequestId };
            while (page.NextCursor is not null)
            {
                page = await store.ReadCashHistoryPageAsync("BRANCH-01", now.AddDays(1), query with { Cursor = page.NextCursor }); Assert.Equal(first.BusinessDate, page.BusinessDate); traversed.AddRange(page.Items.Select(r => r.RequestId));
            }
            Assert.Equal(ids.Reverse(), traversed); Assert.DoesNotContain(added.Request, traversed);
            Assert.Equal(5, (await store.ReadCashHistoryPageAsync("BRANCH-01", now, query with { Limit = 50 })).Items.Count);
            var legacy = await store.ReadCashHistoryPageAsync("BRANCH-01", now, new(Limit: 1)); Assert.NotNull(legacy.NextCursor);
            await Assert.ThrowsAsync<ArgumentException>(() => store.ReadCashHistoryPageAsync("BRANCH-01", now, query with { Cursor = legacy.NextCursor }));
        }
        [Theory]
        [InlineData("false")]
        [InlineData("null")]
        [InlineData("string")]
        [InlineData("unknown")]
        public async Task Cash_all_dates_cursor_rejects_false_null_nonboolean_or_unknown_optional_fields(string fault)
        {
            await using var f = await Fixture.CreateAsync(); await CashAllDateSetup(f); var first = await f.Call("GetCashHistory", principal: LifecyclePrincipal(), query: "?allDates=true&limit=1"); var cursor = first.Body.GetProperty("nextCursor").GetString()!;
            var node = JsonNode.Parse(Convert.FromBase64String(cursor.Replace('-', '+').Replace('_', '/') + new string('=', (4 - cursor.Length % 4) % 4)))!;
            if (fault == "unknown") node["Extra"] = true; else node["AllDates"] = fault == "null" ? null : fault == "false" ? JsonValue.Create(false) : JsonValue.Create("true");
            var bad = Convert.ToBase64String(Encoding.UTF8.GetBytes(node.ToJsonString())).TrimEnd('=').Replace('+', '-').Replace('/', '_');
            Assert.Equal(400, (await f.Call("GetCashHistory", principal: LifecyclePrincipal(), query: "?allDates=true&limit=1&cursor=" + bad)).Status);
        }
        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public async Task Cash_all_dates_proves_selected_and_lookahead_retained_payment_evidence(bool lookahead)
        {
            await using var f = await Fixture.CreateAsync(); var ids = await CashAllDateSetup(f); var id = lookahead ? ids[0] : ids[3]; await f.Execute($"UPDATE cash_sales SET result_json=json_set(result_json,'$.ChangeAmount',999) WHERE request_id='{id}';"); var before = await CashHistoryFingerprint(f);
            var page = await f.Call("GetCashHistory", principal: LifecyclePrincipal(), query: "?allDates=true&employeeId=ORIGINAL-A&limit=1"); Assert.Equal(503, page.Status); Assert.Equal("no-store", page.CacheControl); Assert.Equal(before, await CashHistoryFingerprint(f));
        }
        [Fact]
        public async Task Cash_all_dates_keeps_authorization_private_identity_and_omitted_legacy_encodings()
        {
            await using var f = await Fixture.CreateAsync(); await CashAllDateSetup(f);
            Assert.Equal(403, (await f.Call("GetCashHistory", principal: LifecyclePrincipal("Mobile"), query: "?allDates=true")).Status); Assert.Equal(403, (await f.Call("GetCashHistory", principal: new System.Security.Claims.ClaimsPrincipal(), query: "?allDates=true")).Status);
            Assert.Empty((await f.Call("GetCashHistory", principal: HistoryViewer("branch"), query: "?allDates=true")).Body.GetProperty("items").EnumerateArray());
            var page = await f.Call("GetCashHistory", principal: LifecyclePrincipal(), query: "?limit=1"); Assert.Equal(8, page.Body.GetProperty("criteria").EnumerateObject().Count()); var cursor = page.Body.GetProperty("nextCursor").GetString()!; var raw = Encoding.UTF8.GetString(Convert.FromBase64String(cursor.Replace('-', '+').Replace('_', '/') + new string('=', (4 - cursor.Length % 4) % 4))); Assert.DoesNotContain("AllDates", raw); Assert.Equal(14, JsonDocument.Parse(raw).RootElement.EnumerateObject().Count());
            Assert.Equal(200, (await f.Call("GetCashHistory", principal: LifecyclePrincipal(), query: "?limit=1&cursor=" + cursor)).Status);
            var criteria = new CashHistoryCriteria(null, null, null, null, null, "All", "All", 1, "ORIGINAL-A", "STORE-A", "SHIFT-A"); Assert.DoesNotContain("AllDates", JsonSerializer.Serialize(criteria));
        }
        [Fact]
        public async Task Cash_all_dates_combines_exact_captured_table_and_order_with_the_original_store_shift_and_cashier()
        {
            await using var f = await Fixture.CreateAsync(); await CapturedItemHistory(f);
            const string query = "?allDates=true&tableId=A01&tableSessionId=SESSION-1&orderBatchId=BRANCH-01%3AORDER-ITEMS%3Abatch%3A1&employeeId=EMP-1&storeSessionId=STORE-ITEMS&shiftId=SHIFT-ITEMS&paymentMethod=Cash&status=Completed";
            var page = await f.Call("GetCashHistory", principal: HistoryViewer(), query: query); Assert.Equal(200, page.Status); Assert.Equal("CASH-ITEMS", Assert.Single(page.Body.GetProperty("items").EnumerateArray()).GetProperty("requestId").GetString());
            Assert.Empty((await f.Call("GetCashHistory", principal: HistoryViewer(), query: query.Replace("orderBatchId=BRANCH-01%3AORDER-ITEMS%3Abatch%3A1", "orderBatchId=OTHER", StringComparison.Ordinal))).Body.GetProperty("items").EnumerateArray());
        }

    }
}

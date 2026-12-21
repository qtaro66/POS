using System.Globalization;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private static async Task<string[]> CashShiftSearchSetup(Fixture f, int count = 4)
    {
        var ids = new List<string>();
        for (var i = 0; i < count; i++)
        {
            var saved = await SavedCashHistory(f); ids.Add(saved.Request);
            await f.Execute($"UPDATE cash_sales SET result_json=json_set(result_json,'$.EmployeeId','{(i % 3 == 0 ? "ORIGINAL-A" : "ORIGINAL-B")}','$.StoreSessionId','{(i % 3 == 1 ? "STORE-B" : "STORE-A")}','$.ShiftId','{(i % 3 == 2 ? "SHIFT-B" : "SHIFT-A")}') WHERE request_id='{saved.Request}';");
        }
        return ids.ToArray();
    }

    public sealed partial class CashReadCases
    {
        [Theory]
        [InlineData("employeeId=ORIGINAL-A", 2)]
        [InlineData("employeeId=ORIGINAL-B", 2)]
        [InlineData("employeeId=original-a", 0)]
        [InlineData("storeSessionId=STORE-A", 3)]
        [InlineData("storeSessionId=STORE-B", 1)]
        [InlineData("storeSessionId=store-a", 0)]
        [InlineData("shiftId=SHIFT-A", 3)]
        [InlineData("shiftId=SHIFT-B", 1)]
        [InlineData("shiftId=shift-a", 0)]
        public async Task Cash_shift_search_selects_captured_facts_without_current_roster_or_writes(string query, int count)
        {
            await using var f = await Fixture.CreateAsync(); await CashShiftSearchSetup(f); var before = await CashHistoryFingerprint(f);
            var page = await f.Call("GetCashHistory", principal: HistoryViewer("device"), query: "?" + query); Assert.Equal(200, page.Status); Assert.Equal("no-store", page.CacheControl); Assert.Equal(count, page.Body.GetProperty("items").GetArrayLength());
            Assert.Equal(before, await CashHistoryFingerprint(f)); Assert.DoesNotContain("pin", page.Body.GetRawText(), StringComparison.OrdinalIgnoreCase);
            Assert.Equal(403, (await f.Call("GetCashHistory", principal: LifecyclePrincipal("Mobile"), query: "?" + query)).Status);
            Assert.Equal(403, (await f.Call("GetCashHistory", principal: new ClaimsPrincipal(), query: "?" + query)).Status);
            Assert.Empty((await f.Call("GetCashHistory", principal: HistoryViewer("branch"), query: "?" + query)).Body.GetProperty("items").EnumerateArray());
        }
        [Theory]
        [InlineData("employeeId")]
        [InlineData("storeSessionId")]
        [InlineData("shiftId")]
        public async Task Cash_shift_search_rejects_empty_padded_control_oversized_duplicate_and_private_filters(string field)
        {
            await using var f = await Fixture.CreateAsync(); var before = await CashHistoryFingerprint(f);
            foreach (var query in new[] { field + "=", field + "=%20A%20", field + "=%0A", field + "=" + new string('A', 257), field + "=A&" + field + "=B", field + "=A&pin=PRIVATE" })
                Assert.Equal(400, (await f.Call("GetCashHistory", principal: LifecyclePrincipal(), query: "?" + query)).Status);
            Assert.Equal(before, await CashHistoryFingerprint(f));
            await Assert.ThrowsAsync<ArgumentException>(() => new SqliteTableSessionCommandStore(f.Path).ReadCashHistoryPageAsync("BRANCH-01", DateTimeOffset.UtcNow, field == "employeeId" ? new(EmployeeId: " padded ") : field == "shiftId" ? new(ShiftId: " padded ") : new(StoreSessionId: " padded ")));
        }
        [Fact]
        public async Task Cash_shift_search_combines_all_old_filters_with_original_employee_store_and_shift()
        {
            await using var f = await Fixture.CreateAsync(); await CapturedItemHistory(f);
            var query = "?businessDate=" + CashHistoryDay() + "&tableId=A01&tableSessionId=SESSION-1&orderBatchId=BRANCH-01%3AORDER-ITEMS%3Abatch%3A1&paymentMethod=Cash&status=Completed&employeeId=EMP-1&storeSessionId=STORE-ITEMS&shiftId=SHIFT-ITEMS";
            var page = await f.Call("GetCashHistory", principal: LifecyclePrincipal(), query: query); Assert.Equal(200, page.Status); var row = Assert.Single(page.Body.GetProperty("items").EnumerateArray());
            var receipt = row.GetProperty("receiptNumber").GetString()!; Assert.Single((await f.Call("GetCashHistory", principal: HistoryViewer(), query: query + "&receiptNumber=" + Uri.EscapeDataString(receipt))).Body.GetProperty("items").EnumerateArray());
            Assert.Empty((await f.Call("GetCashHistory", principal: LifecyclePrincipal(), query: query.Replace("SHIFT-ITEMS", "MISSING", StringComparison.Ordinal))).Body.GetProperty("items").EnumerateArray());
        }
        [Fact]
        public async Task Cash_shift_search_cursor_pins_every_original_filter_and_high_water_across_appends()
        {
            await using var f = await Fixture.CreateAsync(); await CashShiftSearchSetup(f); const string query = "?employeeId=ORIGINAL-A&storeSessionId=STORE-A&shiftId=SHIFT-A&limit=1";
            var first = await f.Call("GetCashHistory", principal: LifecyclePrincipal(), query: query); var cursor = first.Body.GetProperty("nextCursor").GetString()!; Assert.NotNull(cursor);
            foreach (var field in new[] { "employeeId=ORIGINAL-A", "storeSessionId=STORE-A", "shiftId=SHIFT-A" })
                foreach (var changed in new[] { query.Replace(field, field.Split('=')[0] + "=OTHER", StringComparison.Ordinal), query.Replace(field + "&", "", StringComparison.Ordinal) })
                    Assert.Equal(400, (await f.Call("GetCashHistory", principal: LifecyclePrincipal(), query: changed + "&cursor=" + cursor)).Status);
            var appended = await SavedCashHistory(f); await f.Execute($"UPDATE cash_sales SET result_json=json_set(result_json,'$.EmployeeId','ORIGINAL-A','$.StoreSessionId','STORE-A','$.ShiftId','SHIFT-A') WHERE request_id='{appended.Request}';");
            var next = await f.Call("GetCashHistory", principal: HistoryViewer("device"), query: query + "&cursor=" + cursor); Assert.Equal(200, next.Status); Assert.Single(next.Body.GetProperty("items").EnumerateArray()); Assert.DoesNotContain(next.Body.GetProperty("items").EnumerateArray(), r => r.GetProperty("requestId").GetString() == appended.Request);
            Assert.Equal(3, (await f.Call("GetCashHistory", principal: LifecyclePrincipal(), query: query.Replace("limit=1", "limit=50", StringComparison.Ordinal))).Body.GetProperty("items").GetArrayLength());
            var node = JsonNode.Parse(Convert.FromBase64String(cursor.Replace('-', '+').Replace('_', '/') + new string('=', (4 - cursor.Length % 4) % 4)))!;
            foreach (var field in new[] { "EmployeeId", "Extra" })
            {
                var bad = (JsonObject)node.DeepClone();
                bad[field] = null;
                var malformed = Convert.ToBase64String(Encoding.UTF8.GetBytes(bad.ToJsonString())).TrimEnd('=').Replace('+', '-').Replace('/', '_');
                Assert.Equal(400, (await f.Call("GetCashHistory", principal: LifecyclePrincipal(), query: query + "&cursor=" + malformed)).Status);
            }
        }
        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public async Task Cash_shift_search_selected_or_lookahead_payment_corruption_fails_without_partial_results(bool lookahead)
        {
            await using var f = await Fixture.CreateAsync(); var ids = await CashShiftSearchSetup(f); var id = lookahead ? ids[0] : ids[3];
            await f.Execute($"UPDATE cash_sales SET result_json=json_set(result_json,'$.ChangeAmount',999) WHERE request_id='{id}';"); var before = await CashHistoryFingerprint(f);
            var result = await f.Call("GetCashHistory", principal: LifecyclePrincipal(), query: "?employeeId=ORIGINAL-A&limit=1"); Assert.Equal(503, result.Status); Assert.Equal("no-store", result.CacheControl); Assert.Equal(before, await CashHistoryFingerprint(f));
        }
        [Fact]
        public async Task Cash_shift_search_omitted_fields_preserve_the_old_eight_field_criteria_and_v2_cursor_bytes()
        {
            await using var f = await Fixture.CreateAsync(); await CashShiftSearchSetup(f);
            var page = await f.Call("GetCashHistory", principal: LifecyclePrincipal(), query: "?limit=1"); Assert.Equal(8, page.Body.GetProperty("criteria").EnumerateObject().Count());
            var cursor = page.Body.GetProperty("nextCursor").GetString()!; var raw = Convert.FromBase64String(cursor.Replace('-', '+').Replace('_', '/') + new string('=', (4 - cursor.Length % 4) % 4)); using var doc = JsonDocument.Parse(raw);
            Assert.Equal(14, doc.RootElement.EnumerateObject().Count()); Assert.DoesNotContain("EmployeeId", Encoding.UTF8.GetString(raw));
            var old = new { BusinessDate = (string?)null, ReceiptNumber = (string?)null, TableSessionId = (string?)null, TableId = (string?)null, OrderBatchId = (string?)null, PaymentMethod = "All", Status = "All", Limit = 1 };
            Assert.Equal(JsonSerializer.Serialize(old), JsonSerializer.Serialize(new CashHistoryCriteria(null, null, null, null, null, "All", "All", 1)));
            Assert.Equal(200, (await f.Call("GetCashHistory", principal: HistoryViewer(), query: "?limit=1&cursor=" + cursor)).Status);
        }
        [Fact]
        public async Task Cash_shift_search_continues_on_original_branch_day_after_midnight()
        {
            await using var f = await Fixture.CreateAsync(); await CashShiftSearchSetup(f); var now = DateTimeOffset.UtcNow; var store = new SqliteTableSessionCommandStore(f.Path); var query = new CashHistoryQuery(EmployeeId: "ORIGINAL-A", Limit: 1);
            var first = await store.ReadCashHistoryPageAsync("BRANCH-01", now, query); Assert.NotNull(first.NextCursor);
            var next = await store.ReadCashHistoryPageAsync("BRANCH-01", now.AddDays(1), query with { Cursor = first.NextCursor }); Assert.Equal(first.BusinessDate, next.BusinessDate); Assert.Single(next.Items);
        }

    }
}

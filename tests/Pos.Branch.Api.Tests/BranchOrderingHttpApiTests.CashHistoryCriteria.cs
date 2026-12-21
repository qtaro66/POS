using System.Text.Json;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{

    public sealed partial class CashReadCases
    {
        [Fact]
        public async Task Cash_history_criteria_are_complete_on_empty_filtered_and_default_pages_without_pin_or_writes()
        {
            var pins = new ReprintPins(); await using var fixture = await Fixture.CreateAsync(pinValidator: pins);
            await SavedCashHistory(fixture); var before = await CashHistoryFingerprint(fixture);
            var empty = await fixture.Call("GetCashHistory", principal: LifecyclePrincipal(),
                query: "?businessDate=2026-11-24&receiptNumber=NO-MATCH-%25_&tableSessionId=OLD-SESSION&tableId=A01&orderBatchId=OLD-ORDER&paymentMethod=Cash&status=Completed&limit=7");
            Assert.Equal(200, empty.Status); Assert.Equal("no-store", empty.CacheControl);
            Assert.Empty(empty.Body.GetProperty("items").EnumerateArray());
            var criteria = empty.Body.GetProperty("criteria"); Assert.Equal(8, criteria.EnumerateObject().Count());
            foreach (var (key, expected) in new[] { ("businessDate", "2026-11-24"), ("receiptNumber", "NO-MATCH-%_"),
            ("tableSessionId", "OLD-SESSION"), ("tableId", "A01"), ("orderBatchId", "OLD-ORDER"), ("paymentMethod", "Cash"), ("status", "Completed") })
            { Assert.Equal(expected, criteria.GetProperty(key).GetString()); }
            Assert.Equal(7, criteria.GetProperty("limit").GetInt32());
            var all = await fixture.Call("GetCashHistory", principal: LifecyclePrincipal());
            Assert.Equal(200, all.Status); Assert.Equal(1, all.Body.GetProperty("schemaVersion").GetInt32());
            criteria = all.Body.GetProperty("criteria");
            foreach (var key in new[] { "businessDate", "receiptNumber", "tableSessionId", "tableId", "orderBatchId" })
            { Assert.Equal(JsonValueKind.Null, criteria.GetProperty(key).ValueKind); }
            Assert.Equal("All", criteria.GetProperty("paymentMethod").GetString());
            Assert.Equal("All", criteria.GetProperty("status").GetString()); Assert.Equal(20, criteria.GetProperty("limit").GetInt32());
            Assert.Equal(0, pins.Calls); Assert.Equal(before, await CashHistoryFingerprint(fixture));
        }

    }
}

using System.Text;
using System.Text.Json;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private static string OrderSearchQuery(string key, string value) => "?" + key + "=" + Uri.EscapeDataString(value);

    public sealed partial class CancelledReadCases
    {
        [Theory]
        [InlineData("orderBatchId")]
        [InlineData("orderLineId")]
        [InlineData("productionStationId")]
        public async Task Cancelled_order_search_filters_exact_original_metadata_and_proves_criteria_without_writes(string field)
        {
            await using var f = await Fixture.CreateAsync(); var saved = await CancelledOrdersSetup(f, 3);
            var old = await f.Call(CancelledOrders, commandRequestId: saved.CommandRequestId, principal: HistoryViewer()); var row = old.Body.GetProperty("items")[1]; var value = field == "orderLineId" ? row.GetProperty("orderLineIds")[0].GetString()! : row.GetProperty(field).GetString()!;
            await f.Execute("UPDATE master_data_sellable_items SET display_name='CURRENT',resolved_price='999'; UPDATE order_lines SET display_name='CURRENT';"); var before = await ProductionFingerprint(f);
            var page = await f.Call(CancelledOrders, commandRequestId: saved.CommandRequestId, query: OrderSearchQuery(field, value), principal: HistoryViewer("device")); Assert.Equal(200, page.Status); Assert.Equal("no-store", page.CacheControl); Assert.Equal(field == "productionStationId" ? 3 : 1, page.Body.GetProperty("items").GetArrayLength()); Assert.Equal(value, page.Body.GetProperty("criteria").GetProperty(field).GetString()); Assert.Equal(4, page.Body.GetProperty("criteria").EnumerateObject().Count()); Assert.Equal(before, await ProductionFingerprint(f));
            var empty = await f.Call(CancelledOrders, commandRequestId: saved.CommandRequestId, query: OrderSearchQuery(field, value + "-MISSING"), principal: HistoryViewer()); Assert.Equal(200, empty.Status); Assert.Empty(empty.Body.GetProperty("items").EnumerateArray()); Assert.Equal(value + "-MISSING", empty.Body.GetProperty("criteria").GetProperty(field).GetString());
        }
        [Theory]
        [InlineData("orderBatchId")]
        [InlineData("orderLineId")]
        [InlineData("productionStationId")]
        public async Task Cancelled_order_search_rejects_invalid_duplicate_private_and_detail_filters(string field)
        {
            await using var f = await Fixture.CreateAsync(); var saved = await CancelledOrdersSetup(f); var before = await ProductionFingerprint(f);
            foreach (var query in new[] { field + "=", field + "=%20A%20", field + "=%0A", field + "=" + new string('A', 257), field + "=A&" + field + "=B", field + "=A&pin=PRIVATE" }) Assert.Equal(400, (await f.Call(CancelledOrders, commandRequestId: saved.CommandRequestId, query: "?" + query, principal: HistoryViewer())).Status);
            var page = await f.Call(CancelledOrders, commandRequestId: saved.CommandRequestId, principal: HistoryViewer()); var snapshot = page.Body.GetProperty("items")[0].GetProperty("snapshotId").GetString(); Assert.Equal(400, (await f.Call(CancelledOrder, commandRequestId: saved.CommandRequestId, snapshotId: snapshot, query: "?" + field + "=A", principal: HistoryViewer())).Status); Assert.Equal(before, await ProductionFingerprint(f));
            await Assert.ThrowsAsync<ArgumentException>(() => new SqliteTableSessionCommandStore(f.Path).ReadCancelledBillOrdersAsync("BRANCH-01", saved.CommandRequestId, DateTimeOffset.UtcNow, filters: new(OrderBatchId: " padded ")));
        }
        [Fact]
        public async Task Cancelled_order_search_combines_all_original_filters_and_empty_subjects_honestly()
        {
            await using var f = await Fixture.CreateAsync(); var saved = await CancelledOrdersSetup(f, 3); var page = await f.Call(CancelledOrders, commandRequestId: saved.CommandRequestId, principal: HistoryViewer()); var row = page.Body.GetProperty("items")[2];
            var query = "?orderBatchId=" + Uri.EscapeDataString(row.GetProperty("orderBatchId").GetString()!) + "&orderLineId=" + Uri.EscapeDataString(row.GetProperty("orderLineIds")[0].GetString()!) + "&productionStationId=" + Uri.EscapeDataString(row.GetProperty("productionStationId").GetString()!);
            var filtered = await f.Call(CancelledOrders, commandRequestId: saved.CommandRequestId, query: query, principal: HistoryViewer()); Assert.Equal(200, filtered.Status); Assert.Equal(row.GetRawText(), Assert.Single(filtered.Body.GetProperty("items").EnumerateArray()).GetRawText());
            Assert.Empty((await f.Call(CancelledOrders, commandRequestId: saved.CommandRequestId, query: query.Replace("productionStationId=", "productionStationId=OTHER", StringComparison.Ordinal), principal: HistoryViewer())).Body.GetProperty("items").EnumerateArray());
        }
        [Fact]
        public async Task Cancelled_order_search_cursor_binds_each_filter_and_preserves_old_unfiltered_encoding()
        {
            await using var f = await Fixture.CreateAsync(); var saved = await CancelledOrdersSetup(f, 3); var original = await f.Call(CancelledOrders, commandRequestId: saved.CommandRequestId, query: "?limit=1", principal: HistoryViewer()); Assert.Equal(7, original.Body.EnumerateObject().Count()); var legacyCursor = original.Body.GetProperty("nextCursor").GetString()!;
            using var cursor = JsonDocument.Parse(Convert.FromBase64String(legacyCursor.Replace('-', '+').Replace('_', '/') + new string('=', (4 - legacyCursor.Length % 4) % 4))); Assert.Equal(9, cursor.RootElement.EnumerateObject().Count()); Assert.False(cursor.RootElement.TryGetProperty("OrderBatchId", out _)); Assert.Equal(200, (await f.Call(CancelledOrders, commandRequestId: saved.CommandRequestId, query: "?limit=1&cursor=" + legacyCursor, principal: HistoryViewer())).Status);
            var station = original.Body.GetProperty("items")[0].GetProperty("productionStationId").GetString()!; var query = "?limit=1&productionStationId=" + Uri.EscapeDataString(station); var first = await f.Call(CancelledOrders, commandRequestId: saved.CommandRequestId, query: query, principal: HistoryViewer()); var next = first.Body.GetProperty("nextCursor").GetString()!;
            foreach (var changed in new[] { "?limit=1", query + "&orderBatchId=OTHER", query + "&orderLineId=OTHER", query.Replace(station, "OTHER", StringComparison.Ordinal) }) Assert.Equal(400, (await f.Call(CancelledOrders, commandRequestId: saved.CommandRequestId, query: changed + "&cursor=" + next, principal: HistoryViewer())).Status);
            var continued = await f.Call(CancelledOrders, commandRequestId: saved.CommandRequestId, query: query + "&cursor=" + next, principal: HistoryViewer("device")); Assert.Equal(200, continued.Status); Assert.NotEqual(first.Body.GetProperty("items")[0].GetProperty("snapshotId").GetString(), continued.Body.GetProperty("items")[0].GetProperty("snapshotId").GetString());
            Assert.Equal(400, (await f.Call(CancelledOrders, commandRequestId: saved.CommandRequestId, query: query + "&cursor=" + legacyCursor, principal: HistoryViewer())).Status);
        }
        [Fact]
        public async Task Cancelled_order_search_keeps_branch_pc_identity_and_pin_free_permission_boundary()
        {
            await using var f = await Fixture.CreateAsync(); var saved = await CancelledOrdersSetup(f); await CancelBillPermission(f, 4, false); const string query = "?productionStationId=STATION-1";
            Assert.Equal(200, (await f.Call(CancelledOrders, commandRequestId: saved.CommandRequestId, query: query, principal: HistoryViewer())).Status);
            Assert.Equal(401, (await f.Call(CancelledOrders, commandRequestId: saved.CommandRequestId, query: query, principal: new System.Security.Claims.ClaimsPrincipal())).Status); Assert.Equal(403, (await f.Call(CancelledOrders, commandRequestId: saved.CommandRequestId, query: query, principal: LifecyclePrincipal("Mobile"))).Status); Assert.Equal(404, (await f.Call(CancelledOrders, commandRequestId: saved.CommandRequestId, query: query, principal: HistoryViewer("branch"))).Status);
        }
        [Theory]
        [InlineData("selected")]
        [InlineData("lookahead")]
        [InlineData("skipped")]
        [InlineData("quantity")]
        public async Task Cancelled_order_search_proves_selected_lookahead_and_line_scan_candidates_before_any_page(string fault)
        {
            await using var f = await Fixture.CreateAsync(); var saved = await CancelledOrdersSetup(f, 3); var list = await f.Call(CancelledOrders, commandRequestId: saved.CommandRequestId, principal: HistoryViewer()); var items = list.Body.GetProperty("items"); var target = fault == "lookahead" ? 1 : 0; var snapshot = items[target].GetProperty("snapshotId").GetString()!;
            var query = fault == "skipped" ? OrderSearchQuery("orderLineId", items[2].GetProperty("orderLineIds")[0].GetString()!) : OrderSearchQuery("productionStationId", items[0].GetProperty("productionStationId").GetString()!) + "&limit=1";
            if (fault == "quantity") await f.Execute("DROP TRIGGER cancel_bill_no_update; UPDATE cancel_bill_commands SET evidence_sha256='PRIVATE';"); else await f.Execute($"UPDATE production_order_snapshots SET content_sha256='AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' WHERE snapshot_id='{snapshot}';");
            var before = await ProductionFingerprint(f); var broken = await f.Call(CancelledOrders, commandRequestId: saved.CommandRequestId, query: query, principal: HistoryViewer()); Assert.Equal(503, broken.Status); Assert.DoesNotContain("PRIVATE", broken.Body.GetRawText()); Assert.Equal(before, await ProductionFingerprint(f));
        }
        [Fact]
        public async Task Cancelled_order_search_paging_retains_all_filtered_original_snapshots_and_empty_evidence()
        {
            await using var f = await Fixture.CreateAsync(); var saved = await CancelledOrdersSetup(f, 23); var unfiltered = await f.Call(CancelledOrders, commandRequestId: saved.CommandRequestId, principal: HistoryViewer()); var query = OrderSearchQuery("productionStationId", unfiltered.Body.GetProperty("items")[0].GetProperty("productionStationId").GetString()!);
            var first = await f.Call(CancelledOrders, commandRequestId: saved.CommandRequestId, query: query, principal: HistoryViewer()); Assert.Equal(20, first.Body.GetProperty("items").GetArrayLength()); var next = await f.Call(CancelledOrders, commandRequestId: saved.CommandRequestId, query: query + "&cursor=" + first.Body.GetProperty("nextCursor").GetString(), principal: HistoryViewer()); Assert.Equal(3, next.Body.GetProperty("items").GetArrayLength()); Assert.Equal(23, first.Body.GetProperty("items").EnumerateArray().Concat(next.Body.GetProperty("items").EnumerateArray()).Select(v => v.GetProperty("snapshotId").GetString()).Distinct().Count());
        }
        [Fact]
        public async Task Cancelled_order_search_empty_original_subject_returns_confirmed_empty_filter_not_missing_subject()
        {
            await using var f = await Fixture.CreateAsync(); var saved = await CancelledOrdersSetup(f, 0); var page = await f.Call(CancelledOrders, commandRequestId: saved.CommandRequestId, query: "?orderBatchId=MISSING", principal: HistoryViewer()); Assert.Equal(200, page.Status); Assert.Empty(page.Body.GetProperty("items").EnumerateArray()); Assert.Equal("MISSING", page.Body.GetProperty("criteria").GetProperty("orderBatchId").GetString());
        }

    }
}

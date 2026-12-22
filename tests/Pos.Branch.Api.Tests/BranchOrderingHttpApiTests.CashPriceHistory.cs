using System.Globalization;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Contracts.Ordering;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private const string CashPrices = "GetCashPriceHistory", CashPriceId = "CASH-PRICE-HISTORY";
    private static async Task CashPriceSetup(Fixture fixture, int count = 3, bool cancelledTarget = false)
    {
        var draft = await DraftPriceSetup(fixture); string? previous = null; long version = 1;
        for (var i = 0; i < count; i++)
        {
            var command = draft with { CommandRequestId = Guid.NewGuid().ToString("D"), ExpectedVersion = version, PreviousAuthorizationId = previous, NewUnitPrice = i % 2 == 0 ? 0 : 150, Reason = "Recorded draft approval" };
            var result = await fixture.Call("AuthorizeBranchDraftPrice", rawJson: DraftPriceJson(command, "222222"), principal: LifecyclePrincipal()); Assert.Equal(200, result.Status); previous = command.CommandRequestId; version = result.Body.GetProperty("tableVersion").GetInt64();
        }
        Assert.Equal(200, (await fixture.Call("SubmitBranchOrder", previous is null ? JsonSerializer.SerializeToNode(Submit("PRICE-ORDER")) : DraftPriceSubmit("PRICE-ORDER", previous), principal: LifecyclePrincipal())).Status);
        version = long.Parse((await fixture.Scalar("SELECT version FROM table_sessions;"))!, CultureInfo.InvariantCulture); var line = (await fixture.Scalar("SELECT order_line_id FROM order_lines ORDER BY order_line_id LIMIT 1;"))!;
        for (var i = 0; i < count; i++)
        {
            var kind = i % 3 == 2 ? null : "FixedAmount";
            var discount = new BranchDiscountCommand(1, Guid.NewGuid().ToString("D"), "SESSION-1", version, i == 1 ? null : line, kind, kind is null ? null : 10);
            var changed = await fixture.Call("ApplyBranchDiscount", rawJson: DiscountJson(discount), principal: LifecyclePrincipal()); Assert.Equal(200, changed.Status); version = changed.Body.GetProperty("tableVersion").GetInt64();
            var price = new BranchPriceOverrideCommand(1, Guid.NewGuid().ToString("D"), "SESSION-1", version, line, i % 2 == 0 ? 0 : 150, "Recorded committed price");
            var p = await fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(price), principal: LifecyclePrincipal()); Assert.Equal(200, p.Status); version = p.Body.GetProperty("tableVersion").GetInt64();
        }
        if (cancelledTarget)
        {
            await fixture.Execute("UPDATE order_lines SET active_quantity=0,status='Cancelled';");
            Assert.Equal(200, (await fixture.Call("SubmitBranchOrder", Submit("PRICE-PAID-SIBLING"))).Status);
            version = long.Parse((await fixture.Scalar("SELECT version FROM table_sessions;"))!, CultureInfo.InvariantCulture);
        }
        var payment = await fixture.Call("RequestBranchTablePayment", new { schemaVersion = 1, context = Context("PAY-PRICE-HISTORY", "SESSION-1"), expectedVersion = version }, principal: LifecyclePrincipal()); Assert.Equal(200, payment.Status);
        var store = new SqliteTableSessionCommandStore(fixture.Path); Assert.True(await store.OpenTestCashCycleAsync("BRANCH-01", "PRICE-SHIFT", "PRICE-STORE", DateOnly.ParseExact(CashHistoryDay(), "yyyy-MM-dd", CultureInfo.InvariantCulture), 500, default));
        Assert.Equal(200, (await fixture.Call("CompleteBranchCashSale", new { schemaVersion = 1, context = Context(CashPriceId, "SESSION-1"), expectedVersion = payment.Body.GetProperty("result").GetProperty("tableVersion").GetInt64(), tenderedAmount = 10000m }, principal: LifecyclePrincipal())).Status);
    }

    public sealed partial class CashReadCases
    {
        [Theory]
        [InlineData("Discount")]
        [InlineData("PriceOverride")]
        [InlineData("DraftPrice")]
        public async Task Cash_price_history_returns_original_facts_without_mutation_permission_or_current_reconstruction(string source)
        {
            await using var fixture = await Fixture.CreateAsync(); await CashPriceSetup(fixture);
            var before = await PrintHistoryFingerprint(fixture); var result = await fixture.Call(CashPrices, routeValue: CashPriceId, query: "?source=" + source, principal: HistoryViewer("device")); Assert.Equal(200, result.Status); Assert.Equal("no-store", result.CacheControl);
            Assert.Equal(3, result.Body.GetProperty("items").GetArrayLength()); Assert.Equal("PAY-PRICE-HISTORY", result.Body.GetProperty("paymentRequestId").GetString());
            Assert.DoesNotContain("\"command\"", result.Body.GetRawText()); Assert.DoesNotContain("pin", result.Body.GetRawText(), StringComparison.OrdinalIgnoreCase); Assert.Equal(before, await PrintHistoryFingerprint(fixture));
            if (source != "Discount") { var value = result.Body.GetProperty("items")[0].GetProperty(source == "DraftPrice" ? "draftPrice" : "price"); Assert.Equal(0, value.GetProperty("effectiveUnitPrice").GetDecimal()); Assert.Equal(100, value.GetProperty("masterUnitPrice").GetDecimal()); }
            await fixture.Execute("UPDATE order_lines SET unit_price='999'; UPDATE master_data_sellable_items SET resolved_price='999';");
            var again = await fixture.Call(CashPrices, routeValue: CashPriceId, query: "?source=" + source, principal: HistoryViewer()); Assert.Equal(200, again.Status); Assert.Equal(result.Body.GetProperty("items").GetRawText(), again.Body.GetProperty("items").GetRawText());
        }
        [Theory]
        [InlineData("Discount")]
        [InlineData("PriceOverride")]
        [InlineData("DraftPrice")]
        public async Task Cash_price_history_pages_each_source_after_table_reuse(string source)
        {
            await using var fixture = await Fixture.CreateAsync(); await CashPriceSetup(fixture);
            Assert.Equal(200, (await fixture.Call("OpenBranchTable", Open("PRICE-REUSE", "PRICE-REUSE-SESSION", "A01"))).Status);
            var ids = new HashSet<string>(); string? cursor = null;
            do
            {
                var page = await fixture.Call(CashPrices, routeValue: CashPriceId, query: "?source=" + source + "&limit=1" + (cursor is null ? "" : "&cursor=" + cursor), principal: HistoryViewer()); Assert.Equal(200, page.Status);
                Assert.True(ids.Add(page.Body.GetProperty("items")[0].GetProperty("actionRequestId").GetString()!)); cursor = page.Body.GetProperty("nextCursor").GetString();
            } while (cursor is not null); Assert.Equal(3, ids.Count);
        }
        [Theory]
        [InlineData("source=Other")]
        [InlineData("source=Discount&source=DraftPrice")]
        [InlineData("limit=0")]
        [InlineData("limit=21")]
        [InlineData("cursor=")]
        [InlineData("cursor=bad")]
        [InlineData("pin=PRIVATE")]
        [InlineData("branchId=OTHER")]
        public async Task Cash_price_history_rejects_unknown_private_duplicate_or_invalid_query(string query)
        {
            await using var fixture = await Fixture.CreateAsync(); await CashPriceSetup(fixture, 0);
            Assert.Equal(400, (await fixture.Call(CashPrices, routeValue: CashPriceId, query: "?" + query, principal: HistoryViewer())).Status);
        }
        [Theory]
        [InlineData("BranchId")]
        [InlineData("RequestId")]
        [InlineData("SessionId")]
        [InlineData("PaymentId")]
        [InlineData("Source")]
        [InlineData("Limit")]
        [InlineData("Cookie")]
        [InlineData("High")]
        [InlineData("Anchor")]
        [InlineData("Extra")]
        public async Task Cash_price_history_cursor_binds_source_cash_payment_and_real_anchors(string field)
        {
            await using var fixture = await Fixture.CreateAsync(); await CashPriceSetup(fixture);
            var page = await fixture.Call(CashPrices, routeValue: CashPriceId, query: "?limit=1", principal: HistoryViewer()); Assert.Equal(200, page.Status); var text = page.Body.GetProperty("nextCursor").GetString()!;
            var node = JsonNode.Parse(Convert.FromBase64String(text.Replace('-', '+').Replace('_', '/') + new string('=', (4 - text.Length % 4) % 4)))!;
            if (field is "Limit" or "Cookie" or "High") node[field] = 999999; else node[field] = "FOREIGN";
            var bad = Convert.ToBase64String(Encoding.UTF8.GetBytes(node.ToJsonString(new JsonSerializerOptions { WriteIndented = false }))).TrimEnd('=').Replace('+', '-').Replace('/', '_');
            Assert.Equal(400, (await fixture.Call(CashPrices, routeValue: CashPriceId, query: "?limit=1&cursor=" + bad, principal: HistoryViewer())).Status);
        }
        [Theory]
        [InlineData("Discount", "discount_commands", "discount_command_no_update", "evidence_sha256")]
        [InlineData("PriceOverride", "price_override_commands", "price_override_command_no_update", "evidence_sha256")]
        [InlineData("DraftPrice", "draft_price_authorizations", "draft_price_no_update", "receipt_sha256")]
        public async Task Cash_price_history_corrupt_sources_fail_closed_without_cross_branch_leaks_or_repairs(string source, string table, string trigger, string hash)
        {
            await using var fixture = await Fixture.CreateAsync(); await CashPriceSetup(fixture);
            await fixture.Execute("DROP TRIGGER " + trigger + "; UPDATE " + table + " SET " + hash + "='PRIVATE';");
            var before = await PrintHistoryFingerprint(fixture); Assert.Equal(404, (await fixture.Call(CashPrices, routeValue: CashPriceId, query: "?source=" + source, principal: HistoryViewer("branch"))).Status);
            Assert.Equal(503, (await fixture.Call(CashPrices, routeValue: CashPriceId, query: "?source=" + source, principal: HistoryViewer())).Status); Assert.Equal(before, await PrintHistoryFingerprint(fixture));
        }
        [Theory]
        [InlineData("bill")]
        [InlineData("audit")]
        [InlineData("payment")]
        [InlineData("cloud")]
        public async Task Cash_price_history_requires_captured_root_payment_and_settlement_proof(string fault)
        {
            await using var fixture = await Fixture.CreateAsync(); await CashPriceSetup(fixture, 0);
            if (fault == "bill") await fixture.Execute("UPDATE cash_sales SET bill_snapshot_json='{}';");
            if (fault == "audit") await fixture.Execute("DELETE FROM table_session_audit WHERE action='CompletePayment';");
            if (fault == "cloud") await fixture.Execute("DELETE FROM cloud_sync_outbox WHERE action='CompletePayment';");
            if (fault == "payment") await fixture.Execute("DELETE FROM command_receipts WHERE request_id='PAY-PRICE-HISTORY';");
            Assert.Equal(503, (await fixture.Call(CashPrices, routeValue: CashPriceId, principal: HistoryViewer())).Status);
        }
        [Fact]
        public async Task Cash_price_history_empty_still_requires_pc_identity_https_and_valid_subject()
        {
            await using var fixture = await Fixture.CreateAsync(); await CashPriceSetup(fixture, 0);
            foreach (var source in new[] { "Discount", "PriceOverride", "DraftPrice" }) { var result = await fixture.Call(CashPrices, routeValue: CashPriceId, query: "?source=" + source, principal: HistoryViewer()); Assert.Equal(200, result.Status); Assert.Empty(result.Body.GetProperty("items").EnumerateArray()); }
            Assert.Equal(403, (await fixture.Call(CashPrices, routeValue: CashPriceId, principal: new ClaimsPrincipal())).Status); Assert.Equal(403, (await fixture.Call(CashPrices, routeValue: CashPriceId, principal: LifecyclePrincipal("Mobile"))).Status); Assert.Equal(400, (await fixture.Call(CashPrices, routeValue: CashPriceId, principal: HistoryViewer(), https: false)).Status); Assert.Equal(404, (await fixture.Call(CashPrices, routeValue: "MISSING", principal: HistoryViewer())).Status);
        }
        [Theory]
        [InlineData("Discount", "discount_commands", "discount_command_no_update", "evidence_sha256")]
        [InlineData("PriceOverride", "price_override_commands", "price_override_command_no_update", "evidence_sha256")]
        [InlineData("DraftPrice", "draft_price_authorizations", "draft_price_no_update", "receipt_sha256")]
        public async Task Cash_price_history_validates_lookahead_without_partial_new_pages_or_repairs(string source, string table, string trigger, string hash)
        {
            await using var fixture = await Fixture.CreateAsync(); await CashPriceSetup(fixture);
            await fixture.Execute("DROP TRIGGER " + trigger + "; UPDATE " + table + " SET " + hash + "='PRIVATE' WHERE rowid=(SELECT MAX(rowid)-1 FROM " + table + ");");
            var before = await PrintHistoryFingerprint(fixture); Assert.Equal(503, (await fixture.Call(CashPrices, routeValue: CashPriceId, query: "?source=" + source + "&limit=1", principal: HistoryViewer())).Status); Assert.Equal(before, await PrintHistoryFingerprint(fixture));
        }
        [Fact]
        public async Task Cash_price_history_does_not_infer_empty_evidence_when_captured_bill_proof_is_missing()
        {
            await using var fixture = await Fixture.CreateAsync(); await CashPriceSetup(fixture, 0);
            await fixture.Execute("UPDATE cash_sales SET bill_snapshot_json=json_remove(bill_snapshot_json,'$.items');");
            Assert.Equal(200, (await fixture.Call("GetCashHistoryDetail", routeValue: CashPriceId, principal: HistoryViewer())).Status);
            Assert.Equal(503, (await fixture.Call(CashPrices, routeValue: CashPriceId, principal: HistoryViewer())).Status);
        }
        [Fact]
        public async Task Cash_price_history_shows_original_session_actions_on_cancelled_lines_without_treating_them_as_paid_items()
        {
            await using var fixture = await Fixture.CreateAsync(); await CashPriceSetup(fixture, cancelledTarget: true);
            var detail = await fixture.Call("GetCashHistoryDetail", routeValue: CashPriceId, principal: HistoryViewer()); Assert.Equal(200, detail.Status);
            var page = await fixture.Call(CashPrices, routeValue: CashPriceId, query: "?source=PriceOverride", principal: HistoryViewer()); Assert.Equal(200, page.Status);
            var target = page.Body.GetProperty("items")[0].GetProperty("price").GetProperty("orderLineId").GetString();
            Assert.DoesNotContain(detail.Body.GetProperty("bill").GetProperty("items").EnumerateArray(), line => line.GetProperty("orderLineId").GetString() == target);
        }
        [Fact]
        public async Task Cash_price_history_draft_links_validate_recorded_prices_in_addition_to_hashes()
        {
            await using var fixture = await Fixture.CreateAsync(); await CashPriceSetup(fixture);
            var node = JsonNode.Parse((await fixture.Scalar("SELECT receipt_json FROM draft_price_authorizations ORDER BY rowid DESC LIMIT 1;"))!)!; node["PreviousUnitPrice"] = 999;
            var json = node.ToJsonString(new JsonSerializerOptions { WriteIndented = false }); var hash = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(Encoding.UTF8.GetBytes(json)));
            await fixture.Execute("DROP TRIGGER draft_price_no_update; UPDATE draft_price_authorizations SET receipt_json='" + json.Replace("'", "''", StringComparison.Ordinal) + "',receipt_sha256='" + hash + "' WHERE rowid=(SELECT MAX(rowid) FROM draft_price_authorizations);");
            Assert.Equal(503, (await fixture.Call(CashPrices, routeValue: CashPriceId, query: "?source=DraftPrice", principal: HistoryViewer())).Status);
        }
    }
}

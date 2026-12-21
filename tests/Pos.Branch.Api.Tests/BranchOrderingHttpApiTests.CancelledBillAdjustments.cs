using System.Security.Claims;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Pos.Contracts.Ordering;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private const string CancelledAdjustments = "GetCancelledBillHistoryAdjustments";
    private static async Task<BranchCancelBillCommand> CancelledAdjustmentSetup(Fixture fixture, int count = 1)
    {
        var template = await PriceSetup(fixture); var version = template.ExpectedVersion;
        for (var index = 0; index < count; index++)
        {
            var kind = index % 3 == 2 ? null : index % 3 == 1 ? "Percentage" : "FixedAmount";
            var discount = new BranchDiscountCommand(1, Guid.NewGuid().ToString("D"), "SESSION-1", version, template.OrderLineId, kind, kind is null ? null : kind == "Percentage" ? 25 : 20);
            var d = await fixture.Call("ApplyBranchDiscount", rawJson: DiscountJson(discount), principal: LifecyclePrincipal()); Assert.Equal(200, d.Status); version = d.Body.GetProperty("tableVersion").GetInt64();
            var price = template with { CommandRequestId = Guid.NewGuid().ToString("D"), ExpectedVersion = version, NewUnitPrice = index % 2 == 0 ? 0 : 150, Reason = "Recorded price reason" };
            var p = await fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(price), principal: LifecyclePrincipal()); Assert.Equal(200, p.Status); version = p.Body.GetProperty("tableVersion").GetInt64();
        }
        if (count > 0)
        {
            var bill = new BranchDiscountCommand(1, Guid.NewGuid().ToString("D"), "SESSION-1", version, null, "FixedAmount", 10);
            var result = await fixture.Call("ApplyBranchDiscount", rawJson: DiscountJson(bill), principal: LifecyclePrincipal()); Assert.Equal(200, result.Status); version = result.Body.GetProperty("tableVersion").GetInt64();
        }
        await CancelBillPermission(fixture, 3); await fixture.Execute("UPDATE order_lines SET active_quantity=0,status='Cancelled';");
        var command = new BranchCancelBillCommand(1, Guid.NewGuid().ToString("D"), "SESSION-1", version, "Recorded finalization");
        Assert.Equal(200, (await fixture.Call("CancelBranchBill", rawJson: CancelBillJson(command), principal: LifecyclePrincipal())).Status); return command;
    }

    public sealed partial class CancelledReadCases
    {
        [Theory]
        [InlineData("Discount")]
        [InlineData("PriceOverride")]
        public async Task Cancelled_bill_adjustments_show_validated_original_values_approvers_and_no_writes(string source)
        {
            await using var fixture = await Fixture.CreateAsync(); var saved = await CancelledAdjustmentSetup(fixture, 3); await CancelBillPermission(fixture, 4, false);
            var before = await PrintHistoryFingerprint(fixture);
            var response = await fixture.Call(CancelledAdjustments, commandRequestId: saved.CommandRequestId, query: "?source=" + source, principal: HistoryViewer("device")); Assert.Equal(200, response.Status); Assert.Equal("no-store", response.CacheControl); Assert.Equal(source, response.Body.GetProperty("source").GetString());
            var items = response.Body.GetProperty("items").EnumerateArray().ToArray(); Assert.Equal(source == "Discount" ? 4 : 3, items.Length);
            Assert.All(items, item => { Assert.Equal("EMP-1", item.GetProperty("requesterEmployeeId").GetString()); Assert.Equal("EMP-2", item.GetProperty("approverEmployeeId").GetString()); Assert.True(item.GetProperty("tableVersion").GetInt64() <= saved.ExpectedVersion); });
            if (source == "Discount") { Assert.Equal(JsonValueKind.Null, items[0].GetProperty("discount").GetProperty("orderLineId").ValueKind); Assert.Contains(items, item => item.GetProperty("discount").GetProperty("after").GetProperty("kind").ValueKind == JsonValueKind.Null); }
            else { Assert.Equal(0, items[0].GetProperty("price").GetProperty("effectiveUnitPrice").GetDecimal()); Assert.Equal(100, items[0].GetProperty("price").GetProperty("masterUnitPrice").GetDecimal()); }
            Assert.DoesNotContain("command", items[0].GetRawText(), StringComparison.OrdinalIgnoreCase); Assert.DoesNotContain("pin", response.Body.GetRawText(), StringComparison.OrdinalIgnoreCase); Assert.Equal(before, await PrintHistoryFingerprint(fixture));
            await fixture.Execute("UPDATE order_lines SET display_name='PRIVATE-LIVE',unit_price='999'; UPDATE master_data_sellable_items SET resolved_price='999';");
            var again = await fixture.Call(CancelledAdjustments, commandRequestId: saved.CommandRequestId, query: "?source=" + source, principal: HistoryViewer()); Assert.Equal(200, again.Status); Assert.Equal(response.Body.GetProperty("items").GetRawText(), again.Body.GetProperty("items").GetRawText()); Assert.DoesNotContain("PRIVATE", again.Body.GetRawText());
            Assert.Equal(404, (await fixture.Call("GetBranchBillCancellation", commandRequestId: saved.CommandRequestId, principal: HistoryViewer())).Status);
        }
        [Theory]
        [InlineData("Discount")]
        [InlineData("PriceOverride")]
        public async Task Cancelled_bill_adjustments_page_independently_and_isolate_reused_tables(string source)
        {
            await using var fixture = await Fixture.CreateAsync(); var saved = await CancelledAdjustmentSetup(fixture, 3);
            var page = await fixture.Call(CancelledAdjustments, commandRequestId: saved.CommandRequestId, query: "?source=" + source + "&limit=1", principal: HistoryViewer()); Assert.Equal(200, page.Status);
            Assert.Equal(200, (await fixture.Call("OpenBranchTable", Open("REUSE-ADJUST", "REPLACEMENT", "A01"))).Status); var ids = new HashSet<string>();
            while (true)
            {
                var item = Assert.Single(page.Body.GetProperty("items").EnumerateArray()); Assert.True(ids.Add(item.GetProperty("actionRequestId").GetString()!));
                var cursor = page.Body.GetProperty("nextCursor").GetString(); if (cursor is null) break;
                page = await fixture.Call(CancelledAdjustments, commandRequestId: saved.CommandRequestId, query: "?source=" + source + "&limit=1&cursor=" + cursor, principal: HistoryViewer()); Assert.Equal(200, page.Status);
            }
            Assert.Equal(source == "Discount" ? 4 : 3, ids.Count);
        }
        [Theory]
        [InlineData("source=Unknown")]
        [InlineData("source=Discount&source=PriceOverride")]
        [InlineData("limit=0")]
        [InlineData("limit=21")]
        [InlineData("cursor=")]
        [InlineData("cursor=bad")]
        [InlineData("pin=unused")]
        [InlineData("branchId=OTHER")]
        public async Task Cancelled_bill_adjustments_reject_ambiguous_private_and_unbounded_queries(string query)
        {
            await using var fixture = await Fixture.CreateAsync(); var saved = await CancelledAdjustmentSetup(fixture, 0);
            Assert.Equal(400, (await fixture.Call(CancelledAdjustments, commandRequestId: saved.CommandRequestId, query: "?" + query, principal: HistoryViewer())).Status);
        }
        [Theory]
        [InlineData("BranchId")]
        [InlineData("CommandRequestId")]
        [InlineData("TableSessionId")]
        [InlineData("Source")]
        [InlineData("Limit")]
        [InlineData("Cookie")]
        [InlineData("High")]
        [InlineData("Anchor")]
        [InlineData("Extra")]
        public async Task Cancelled_bill_adjustments_cursors_bind_source_subject_schema_and_real_anchor(string field)
        {
            await using var fixture = await Fixture.CreateAsync(); var saved = await CancelledAdjustmentSetup(fixture, 2);
            var page = await fixture.Call(CancelledAdjustments, commandRequestId: saved.CommandRequestId, query: "?limit=1", principal: HistoryViewer()); var text = page.Body.GetProperty("nextCursor").GetString()!;
            var node = JsonNode.Parse(Encoding.UTF8.GetString(Convert.FromBase64String(text.Replace('-', '+').Replace('_', '/') + new string('=', (4 - text.Length % 4) % 4))))!;
            if (field is "Limit" or "Cookie" or "High") node[field] = 999; else node[field] = field == "Source" ? "PriceOverride" : "FOREIGN";
            var bad = Convert.ToBase64String(Encoding.UTF8.GetBytes(node.ToJsonString())).TrimEnd('=').Replace('+', '-').Replace('/', '_');
            Assert.Equal(400, (await fixture.Call(CancelledAdjustments, commandRequestId: saved.CommandRequestId, query: "?limit=1&cursor=" + bad, principal: HistoryViewer())).Status);
            Assert.Equal(400, (await fixture.Call(CancelledAdjustments, commandRequestId: saved.CommandRequestId, query: "?source=PriceOverride&limit=1&cursor=" + text, principal: HistoryViewer())).Status);
        }
        [Theory]
        [InlineData("Discount", "hash")]
        [InlineData("PriceOverride", "hash")]
        [InlineData("Discount", "audit")]
        [InlineData("PriceOverride", "audit")]
        [InlineData("Discount", "root")]
        [InlineData("PriceOverride", "root")]
        public async Task Cancelled_bill_adjustments_fail_closed_for_corrupt_subject_source_or_audit_without_repairs(string source, string fault)
        {
            await using var fixture = await Fixture.CreateAsync(); var saved = await CancelledAdjustmentSetup(fixture);
            var table = source == "Discount" ? "discount_commands" : "price_override_commands"; var trigger = source == "Discount" ? "discount_command_no_update" : "price_override_command_no_update"; var action = source == "Discount" ? "ApplyDiscount" : "OverrideItemPrice";
            if (fault == "root") await fixture.Execute("DROP TRIGGER cancel_bill_no_update; UPDATE cancel_bill_commands SET evidence_sha256='PRIVATE-BAD';");
            if (fault == "hash") await fixture.Execute("DROP TRIGGER " + trigger + "; UPDATE " + table + " SET evidence_sha256='PRIVATE-BAD';");
            if (fault == "audit") await fixture.Execute("DELETE FROM table_session_audit WHERE action='" + action + "';");
            var before = await PrintHistoryFingerprint(fixture);
            Assert.Equal(404, (await fixture.Call(CancelledAdjustments, commandRequestId: saved.CommandRequestId, query: "?source=" + source, principal: HistoryViewer("branch"))).Status);
            var result = await fixture.Call(CancelledAdjustments, commandRequestId: saved.CommandRequestId, query: "?source=" + source, principal: HistoryViewer()); Assert.Equal(503, result.Status); Assert.DoesNotContain("PRIVATE", result.Body.GetRawText()); Assert.Equal(before, await PrintHistoryFingerprint(fixture));
        }
        [Theory]
        [InlineData("Discount")]
        [InlineData("PriceOverride")]
        public async Task Cancelled_bill_adjustments_empty_requires_valid_pc_subject_and_https(string source)
        {
            await using var fixture = await Fixture.CreateAsync(); var saved = await CancelledAdjustmentSetup(fixture, 0);
            var empty = await fixture.Call(CancelledAdjustments, commandRequestId: saved.CommandRequestId, query: "?source=" + source, principal: HistoryViewer()); Assert.Equal(200, empty.Status); Assert.Empty(empty.Body.GetProperty("items").EnumerateArray());
            Assert.Equal(401, (await fixture.Call(CancelledAdjustments, commandRequestId: saved.CommandRequestId, principal: new ClaimsPrincipal())).Status); Assert.Equal(403, (await fixture.Call(CancelledAdjustments, commandRequestId: saved.CommandRequestId, principal: LifecyclePrincipal("Mobile"))).Status); Assert.Equal(400, (await fixture.Call(CancelledAdjustments, commandRequestId: saved.CommandRequestId, principal: HistoryViewer(), https: false)).Status); Assert.Equal(404, (await fixture.Call(CancelledAdjustments, commandRequestId: Guid.NewGuid().ToString("D"), principal: HistoryViewer())).Status);
        }
        [Fact]
        public async Task Cancelled_bill_adjustments_validate_lookahead_without_repairing_stored_calculations()
        {
            await using var fixture = await Fixture.CreateAsync(); var saved = await CancelledAdjustmentSetup(fixture, 2);
            await fixture.Execute("DROP TRIGGER discount_command_no_update; UPDATE discount_commands SET evidence_sha256='PRIVATE-BAD' WHERE rowid=(SELECT MAX(rowid)-1 FROM discount_commands);");
            var before = await PrintHistoryFingerprint(fixture); Assert.Equal(503, (await fixture.Call(CancelledAdjustments, commandRequestId: saved.CommandRequestId, query: "?limit=1", principal: HistoryViewer())).Status); Assert.Equal(before, await PrintHistoryFingerprint(fixture));
        }

    }
}

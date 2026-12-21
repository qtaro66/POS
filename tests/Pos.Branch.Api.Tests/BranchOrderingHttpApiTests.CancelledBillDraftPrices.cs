using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Pos.Contracts.Ordering;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private const string CancelledDrafts = "GetCancelledBillHistoryDraftPrices";
    private static async Task<BranchCancelBillCommand> CancelledDraftSetup(Fixture fixture, int count = 3, bool consume = false)
    {
        var template = await DraftPriceSetup(fixture); string? previous = null; long version = 1;
        for (var index = 0; index < count; index++)
        {
            var command = template with { CommandRequestId = Guid.NewGuid().ToString("D"), ExpectedVersion = version, PreviousAuthorizationId = previous, NewUnitPrice = index % 2 == 0 ? 0 : 150, Reason = "Recorded draft reason" };
            var result = await fixture.Call("AuthorizeBranchDraftPrice", rawJson: DraftPriceJson(command, "222222"), principal: LifecyclePrincipal()); Assert.Equal(200, result.Status);
            previous = command.CommandRequestId; version = result.Body.GetProperty("tableVersion").GetInt64();
        }
        if (consume && previous is not null)
        {
            Assert.Equal(200, (await fixture.Call("SubmitBranchOrder", DraftPriceSubmit("CANCEL-DRAFT-ORDER", previous), principal: LifecyclePrincipal())).Status);
            version = long.Parse((await fixture.Scalar("SELECT version FROM table_sessions;"))!, System.Globalization.CultureInfo.InvariantCulture);
        }
        await CancelBillPermission(fixture, 3); await fixture.Execute("UPDATE order_lines SET active_quantity=0,status='Cancelled';");
        var final = new BranchCancelBillCommand(1, Guid.NewGuid().ToString("D"), "SESSION-1", version, "Recorded draft finalization");
        Assert.Equal(200, (await fixture.Call("CancelBranchBill", rawJson: CancelBillJson(final), principal: LifecyclePrincipal())).Status); return final;
    }

    public sealed partial class CancelledReadCases
    {
        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public async Task Cancelled_bill_draft_prices_show_recorded_approvals_without_inferring_consumption_or_current_catalog(bool consume)
        {
            await using var fixture = await Fixture.CreateAsync(); var final = await CancelledDraftSetup(fixture, consume: consume);
            var before = await PrintHistoryFingerprint(fixture);
            var page = await fixture.Call(CancelledDrafts, commandRequestId: final.CommandRequestId, principal: HistoryViewer("device"));
            Assert.Equal(200, page.Status); Assert.Equal("no-store", page.CacheControl); Assert.Equal(3, page.Body.GetProperty("items").GetArrayLength());
            var item = page.Body.GetProperty("items")[0]; Assert.Equal(0, item.GetProperty("effectiveUnitPrice").GetDecimal()); Assert.Equal(100, item.GetProperty("masterUnitPrice").GetDecimal()); Assert.Equal("EMP-3", item.GetProperty("approverEmployeeId").GetString());
            Assert.DoesNotContain("\"command\"", page.Body.GetRawText()); Assert.DoesNotContain("pin", page.Body.GetRawText(), StringComparison.OrdinalIgnoreCase); Assert.DoesNotContain("consum", page.Body.GetRawText(), StringComparison.OrdinalIgnoreCase); Assert.Equal(before, await PrintHistoryFingerprint(fixture));
            await fixture.Execute("UPDATE order_lines SET unit_price='999'; UPDATE master_data_sellable_items SET resolved_price='999';");
            var again = await fixture.Call(CancelledDrafts, commandRequestId: final.CommandRequestId, principal: HistoryViewer()); Assert.Equal(200, again.Status); Assert.Equal(page.Body.GetProperty("items").GetRawText(), again.Body.GetProperty("items").GetRawText());
            Assert.Equal(404, (await fixture.Call("GetBranchDraftPrice", commandRequestId: item.GetProperty("actionRequestId").GetString(), principal: HistoryViewer())).Status);
        }
        [Fact]
        public async Task Cancelled_bill_draft_prices_page_independently_of_reused_table()
        {
            await using var fixture = await Fixture.CreateAsync(); var final = await CancelledDraftSetup(fixture);
            Assert.Equal(200, (await fixture.Call("OpenBranchTable", Open("AFTER-DRAFT", "AFTER-DRAFT-SESSION", "A01"))).Status);
            var ids = new HashSet<string>(); string? cursor = null;
            do
            {
                var result = await fixture.Call(CancelledDrafts, commandRequestId: final.CommandRequestId, query: "?limit=1" + (cursor is null ? "" : "&cursor=" + cursor), principal: HistoryViewer()); Assert.Equal(200, result.Status);
                foreach (var item in result.Body.GetProperty("items").EnumerateArray()) Assert.True(ids.Add(item.GetProperty("actionRequestId").GetString()!)); cursor = result.Body.GetProperty("nextCursor").GetString();
            } while (cursor is not null);
            Assert.Equal(3, ids.Count);
        }
        [Theory]
        [InlineData("limit=0")]
        [InlineData("limit=21")]
        [InlineData("limit=1&limit=2")]
        [InlineData("cursor=")]
        [InlineData("cursor=bad")]
        [InlineData("source=Draft")]
        [InlineData("pin=PRIVATE")]
        [InlineData("branchId=OTHER")]
        public async Task Cancelled_bill_draft_prices_reject_private_unknown_duplicate_and_unbounded_queries(string query)
        {
            await using var fixture = await Fixture.CreateAsync(); var final = await CancelledDraftSetup(fixture, 0);
            Assert.Equal(400, (await fixture.Call(CancelledDrafts, commandRequestId: final.CommandRequestId, query: "?" + query, principal: HistoryViewer())).Status);
        }
        [Theory]
        [InlineData("BranchId")]
        [InlineData("CommandRequestId")]
        [InlineData("TableSessionId")]
        [InlineData("Limit")]
        [InlineData("Cookie")]
        [InlineData("High")]
        [InlineData("Anchor")]
        [InlineData("Extra")]
        public async Task Cancelled_bill_draft_prices_cursors_bind_subject_and_real_anchors(string field)
        {
            await using var fixture = await Fixture.CreateAsync(); var final = await CancelledDraftSetup(fixture);
            var page = await fixture.Call(CancelledDrafts, commandRequestId: final.CommandRequestId, query: "?limit=1", principal: HistoryViewer()); var text = page.Body.GetProperty("nextCursor").GetString()!;
            var bytes = Convert.FromBase64String(text.Replace('-', '+').Replace('_', '/') + new string('=', (4 - text.Length % 4) % 4)); var node = JsonNode.Parse(bytes)!;
            if (field is "Limit" or "Cookie" or "High") node[field] = 999999; else node[field] = "FOREIGN";
            var bad = Convert.ToBase64String(Encoding.UTF8.GetBytes(node.ToJsonString(new JsonSerializerOptions { WriteIndented = false }))).TrimEnd('=').Replace('+', '-').Replace('/', '_');
            Assert.Equal(400, (await fixture.Call(CancelledDrafts, commandRequestId: final.CommandRequestId, query: "?limit=1&cursor=" + bad, principal: HistoryViewer())).Status);
        }
        [Theory]
        [InlineData("root")]
        [InlineData("hash")]
        [InlineData("parent")]
        [InlineData("audit")]
        [InlineData("cloud")]
        [InlineData("receipt")]
        [InlineData("session")]
        public async Task Cancelled_bill_draft_prices_fail_closed_without_cross_branch_leaks_or_repairs(string fault)
        {
            await using var fixture = await Fixture.CreateAsync(); var final = await CancelledDraftSetup(fixture);
            if (fault == "root") await fixture.Execute("DROP TRIGGER cancel_bill_no_update; UPDATE cancel_bill_commands SET evidence_sha256='PRIVATE';");
            if (fault is "hash" or "parent") await fixture.Execute("DROP TRIGGER draft_price_no_update; UPDATE draft_price_authorizations SET receipt_sha256='PRIVATE' WHERE rowid=(SELECT " + (fault == "parent" ? "MIN" : "MAX") + "(rowid) FROM draft_price_authorizations);");
            if (fault == "audit") await fixture.Execute("DELETE FROM table_session_audit WHERE request_id IN (SELECT request_id FROM draft_price_authorizations);");
            if (fault == "cloud") await fixture.Execute("DELETE FROM cloud_sync_outbox WHERE request_id IN (SELECT request_id FROM draft_price_authorizations);");
            if (fault == "receipt") await fixture.Execute("DELETE FROM command_receipts WHERE request_id IN (SELECT request_id FROM draft_price_authorizations);");
            if (fault == "session") await fixture.Execute("DROP TRIGGER draft_price_no_update; UPDATE draft_price_authorizations SET table_session_id='FOREIGN';");
            var before = await PrintHistoryFingerprint(fixture); Assert.Equal(404, (await fixture.Call(CancelledDrafts, commandRequestId: final.CommandRequestId, principal: HistoryViewer("branch"))).Status);
            var result = await fixture.Call(CancelledDrafts, commandRequestId: final.CommandRequestId, principal: HistoryViewer()); Assert.Equal(503, result.Status); Assert.DoesNotContain("PRIVATE", result.Body.GetRawText()); Assert.Equal(before, await PrintHistoryFingerprint(fixture));
        }
        [Fact]
        public async Task Cancelled_bill_draft_prices_validate_lookahead_and_predecessor_even_outside_requested_page()
        {
            await using var fixture = await Fixture.CreateAsync(); var final = await CancelledDraftSetup(fixture, 4);
            await fixture.Execute("DROP TRIGGER draft_price_no_update; UPDATE draft_price_authorizations SET receipt_sha256='PRIVATE' WHERE rowid=(SELECT MAX(rowid)-2 FROM draft_price_authorizations);");
            Assert.Equal(503, (await fixture.Call(CancelledDrafts, commandRequestId: final.CommandRequestId, query: "?limit=1", principal: HistoryViewer())).Status);
        }
        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public async Task Cancelled_bill_draft_prices_validate_link_prices_and_root_origins_instead_of_trusting_only_hashes(bool root)
        {
            await using var fixture = await Fixture.CreateAsync(); var final = await CancelledDraftSetup(fixture);
            var selected = root ? "MIN" : "MAX";
            var node = JsonNode.Parse((await fixture.Scalar("SELECT receipt_json FROM draft_price_authorizations WHERE rowid=(SELECT " + selected + "(rowid) FROM draft_price_authorizations);"))!)!; node["PreviousUnitPrice"] = 999;
            var json = node.ToJsonString(new JsonSerializerOptions { WriteIndented = false }); var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(json)));
            await fixture.Execute("DROP TRIGGER draft_price_no_update; UPDATE draft_price_authorizations SET receipt_json='" + json.Replace("'", "''", StringComparison.Ordinal) + "',receipt_sha256='" + hash + "' WHERE rowid=(SELECT " + selected + "(rowid) FROM draft_price_authorizations);");
            Assert.Equal(503, (await fixture.Call(CancelledDrafts, commandRequestId: final.CommandRequestId, query: "?limit=2", principal: HistoryViewer())).Status);
        }
        [Fact]
        public async Task Cancelled_bill_draft_prices_require_valid_subject_pc_identity_and_https_for_empty_history()
        {
            await using var fixture = await Fixture.CreateAsync(); var final = await CancelledDraftSetup(fixture, 0);
            var empty = await fixture.Call(CancelledDrafts, commandRequestId: final.CommandRequestId, principal: HistoryViewer()); Assert.Equal(200, empty.Status); Assert.Empty(empty.Body.GetProperty("items").EnumerateArray());
            Assert.Equal(401, (await fixture.Call(CancelledDrafts, commandRequestId: final.CommandRequestId, principal: new ClaimsPrincipal())).Status); Assert.Equal(403, (await fixture.Call(CancelledDrafts, commandRequestId: final.CommandRequestId, principal: LifecyclePrincipal("Mobile"))).Status); Assert.Equal(400, (await fixture.Call(CancelledDrafts, commandRequestId: final.CommandRequestId, principal: HistoryViewer(), https: false)).Status); Assert.Equal(404, (await fixture.Call(CancelledDrafts, commandRequestId: Guid.NewGuid().ToString("D"), principal: HistoryViewer())).Status);
        }

    }
}

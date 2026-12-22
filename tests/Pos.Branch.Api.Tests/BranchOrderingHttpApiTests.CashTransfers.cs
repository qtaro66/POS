using System.Security.Claims;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Pos.Contracts.Ordering;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private const string CashTransfers = "GetCashHistoryTransfers";
    private static async Task<string> CashTransferSetup(Fixture fixture, bool incoming = false, int count = 1)
    {
        var template = await TransferSetup(fixture, count + 2);
        for (var index = 0; index < count; index++)
        {
            var source = long.Parse((await fixture.Scalar("SELECT version FROM table_sessions WHERE table_session_id='SESSION-1';"))!, System.Globalization.CultureInfo.InvariantCulture);
            var destination = long.Parse((await fixture.Scalar("SELECT version FROM table_sessions WHERE table_session_id='SESSION-2';"))!, System.Globalization.CultureInfo.InvariantCulture);
            var request = await PreviewTransfer(fixture, template with { CommandRequestId = Guid.NewGuid().ToString("D"), SourceVersion = source, DestinationVersion = destination });
            Assert.Equal(200, (await fixture.Call("CommitTransferItems", request, principal: CancelPaymentPrincipal())).Status);
        }
        var session = incoming ? "SESSION-2" : "SESSION-1";
        if (incoming && count == 0) { var sibling = JsonSerializer.SerializeToNode(Submit("PAID-SIBLING"))!; sibling["context"]!["tableSessionId"] = session; Assert.Equal(200, (await fixture.Call("SubmitBranchOrder", sibling)).Status); }
        var version = long.Parse((await fixture.Scalar("SELECT version FROM table_sessions WHERE table_session_id='" + session + "';"))!, System.Globalization.CultureInfo.InvariantCulture);
        var payment = await fixture.Call("RequestBranchTablePayment", new { schemaVersion = 1, context = Context("PAY-TRANSFER-HISTORY", session), expectedVersion = version }, principal: LifecyclePrincipal()); Assert.Equal(200, payment.Status);
        var store = new Pos.Branch.Infrastructure.Sqlite.SqliteTableSessionCommandStore(fixture.Path); Assert.True(await store.OpenTestCashCycleAsync("BRANCH-01", "TRANSFER-SHIFT", "TRANSFER-STORE", DateOnly.ParseExact(CashHistoryDay(), "yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture), 500, default));
        const string id = "CASH-TRANSFER-HISTORY";
        Assert.Equal(200, (await fixture.Call("CompleteBranchCashSale", new { schemaVersion = 1, context = Context(id, session), expectedVersion = payment.Body.GetProperty("result").GetProperty("tableVersion").GetInt64(), tenderedAmount = 10000m }, principal: LifecyclePrincipal())).Status); return id;
    }

    public sealed partial class CashReadCases
    {
        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public async Task Cash_transfers_project_incoming_and_outgoing_originals_without_owner_privilege_or_writes(bool incoming)
        {
            await using var fixture = await Fixture.CreateAsync(); var saved = await CashTransferSetup(fixture, incoming); await CancelBillPermission(fixture, 4, false);
            var before = await PrintHistoryFingerprint(fixture);
            var page = await fixture.Call(CashTransfers, routeValue: saved, principal: HistoryViewer("device")); Assert.Equal(200, page.Status); Assert.Equal("no-store", page.CacheControl);
            var item = Assert.Single(page.Body.GetProperty("items").EnumerateArray()); Assert.Equal(incoming ? "Incoming" : "Outgoing", item.GetProperty("direction").GetString()); Assert.Equal("EMP-1", item.GetProperty("employeeId").GetString());
            var line = Assert.Single(item.GetProperty("lines").EnumerateArray()); Assert.Equal(3, line.GetProperty("availableQuantity").GetInt32()); Assert.Equal(1, line.GetProperty("movedQuantity").GetInt32()); Assert.Equal(2, line.GetProperty("remainingQuantity").GetInt32()); Assert.Equal("test", line.GetProperty("comment").GetString()); Assert.Equal("Test option", Assert.Single(line.GetProperty("options").EnumerateArray()).GetProperty("displayName").GetString());
            Assert.DoesNotContain("previewToken", page.Body.GetRawText(), StringComparison.OrdinalIgnoreCase); Assert.DoesNotContain("discount", page.Body.GetRawText(), StringComparison.OrdinalIgnoreCase); Assert.DoesNotContain("unitPrice", page.Body.GetRawText(), StringComparison.OrdinalIgnoreCase); Assert.Equal(before, await PrintHistoryFingerprint(fixture));
            await fixture.Execute("UPDATE order_lines SET display_name='PRIVATE-CURRENT'; UPDATE master_data_sellable_items SET display_name='PRIVATE-CATALOG';");
            var again = await fixture.Call(CashTransfers, routeValue: saved, principal: HistoryViewer()); Assert.Equal(200, again.Status); Assert.Equal(page.Body.GetProperty("items").GetRawText(), again.Body.GetProperty("items").GetRawText()); Assert.DoesNotContain("PRIVATE", again.Body.GetRawText());

        }
        [Fact]
        public async Task Cash_transfers_have_bounded_stable_pages_after_table_reuse()
        {
            await using var fixture = await Fixture.CreateAsync(); var saved = await CashTransferSetup(fixture, count: 3);
            var page = await fixture.Call(CashTransfers, routeValue: saved, query: "?limit=1", principal: HistoryViewer()); Assert.Equal(200, page.Status);
            Assert.Equal(200, (await fixture.Call("OpenBranchTable", Open("REUSE", "REPLACEMENT", "A01"))).Status); var ids = new HashSet<string>();
            while (true)
            {
                var item = Assert.Single(page.Body.GetProperty("items").EnumerateArray()); Assert.Equal("SESSION-1", item.GetProperty("sourceSessionId").GetString()); Assert.True(ids.Add(item.GetProperty("transferRequestId").GetString()!));
                var cursor = page.Body.GetProperty("nextCursor").GetString(); if (cursor is null) break;
                page = await fixture.Call(CashTransfers, routeValue: saved, query: "?limit=1&cursor=" + cursor, principal: HistoryViewer()); Assert.Equal(200, page.Status);
            }
            Assert.Equal(3, ids.Count);
        }
        [Theory]
        [InlineData("limit=0")]
        [InlineData("limit=21")]
        [InlineData("limit=1&limit=2")]
        [InlineData("cursor=")]
        [InlineData("cursor=bad")]
        [InlineData("branchId=OTHER")]
        [InlineData("pin=unused")]
        public async Task Cash_transfers_reject_invalid_or_private_queries(string query)
        {
            await using var fixture = await Fixture.CreateAsync(); var saved = await CashTransferSetup(fixture, count: 0);
            Assert.Equal(400, (await fixture.Call(CashTransfers, routeValue: saved, query: "?" + query, principal: HistoryViewer())).Status);
        }
        [Theory]
        [InlineData("BranchId")]
        [InlineData("RequestId")]
        [InlineData("TableSessionId")]
        [InlineData("PaymentRequestId")]
        [InlineData("Limit")]
        [InlineData("Cookie")]
        [InlineData("High")]
        [InlineData("Anchor")]
        [InlineData("Extra")]
        public async Task Cash_transfers_cursor_binds_subject_branch_schema_and_real_anchor(string field)
        {
            await using var fixture = await Fixture.CreateAsync(); var saved = await CashTransferSetup(fixture, count: 2);
            var page = await fixture.Call(CashTransfers, routeValue: saved, query: "?limit=1", principal: HistoryViewer()); var text = page.Body.GetProperty("nextCursor").GetString()!;
            var node = JsonNode.Parse(Encoding.UTF8.GetString(Convert.FromBase64String(text.Replace('-', '+').Replace('_', '/') + new string('=', (4 - text.Length % 4) % 4))))!;
            if (field is "Limit" or "Cookie" or "High") node[field] = 999; else node[field] = "FOREIGN";
            var bad = Convert.ToBase64String(Encoding.UTF8.GetBytes(node.ToJsonString())).TrimEnd('=').Replace('+', '-').Replace('/', '_');
            Assert.Equal(400, (await fixture.Call(CashTransfers, routeValue: saved, query: "?limit=1&cursor=" + bad, principal: HistoryViewer())).Status);
        }
        [Theory]
        [InlineData("root")]
        [InlineData("transfer")]
        [InlineData("lineage")]
        [InlineData("audit")]
        public async Task Cash_transfers_fail_closed_for_corrupt_subject_and_transfer_evidence(string fault)
        {
            await using var fixture = await Fixture.CreateAsync(); var saved = await CashTransferSetup(fixture);
            if (fault == "root") await fixture.Execute("DELETE FROM table_session_audit WHERE action='CompletePayment';");
            if (fault == "transfer") await fixture.Execute("DROP TRIGGER transfer_items_command_no_update; UPDATE transfer_items_commands SET request_json=json_set(request_json,'$.Reason','PRIVATE-BAD');");
            if (fault == "lineage") await fixture.Execute("DROP TRIGGER transfer_items_line_no_update; UPDATE transfer_items_lines SET original_snapshot_json=json_set(original_snapshot_json,'$.Comment','PRIVATE-BAD');");
            if (fault == "audit") await fixture.Execute("DELETE FROM table_session_audit WHERE action='TransferItems';");
            var before = await PrintHistoryFingerprint(fixture);
            Assert.Equal(404, (await fixture.Call(CashTransfers, routeValue: saved, principal: HistoryViewer("branch"))).Status);
            var result = await fixture.Call(CashTransfers, routeValue: saved, principal: HistoryViewer()); Assert.Equal(503, result.Status); Assert.Equal(JsonValueKind.Undefined, result.Body.ValueKind); Assert.Equal(before, await PrintHistoryFingerprint(fixture));
        }
        [Fact]
        public async Task Cash_transfers_require_pc_https_and_validate_empty_subject()
        {
            await using var fixture = await Fixture.CreateAsync(); var saved = await CashTransferSetup(fixture, count: 0);
            var empty = await fixture.Call(CashTransfers, routeValue: saved, principal: HistoryViewer()); Assert.Equal(200, empty.Status); Assert.Empty(empty.Body.GetProperty("items").EnumerateArray());
            Assert.Equal(403, (await fixture.Call(CashTransfers, routeValue: saved, principal: new ClaimsPrincipal())).Status);
            Assert.Equal(403, (await fixture.Call(CashTransfers, routeValue: saved, principal: LifecyclePrincipal("Mobile"))).Status);
            Assert.Equal(400, (await fixture.Call(CashTransfers, routeValue: saved, principal: HistoryViewer(), https: false)).Status);
            Assert.Equal(404, (await fixture.Call(CashTransfers, routeValue: "MISSING", principal: HistoryViewer())).Status);
        }
        [Fact]
        public async Task Cash_transfers_validate_corrupt_lookahead_before_returning_partial_page()
        {
            await using var fixture = await Fixture.CreateAsync(); var saved = await CashTransferSetup(fixture, count: 2);
            await fixture.Execute("DROP TRIGGER transfer_items_command_no_update; UPDATE transfer_items_commands SET request_json=json_set(request_json,'$.Reason','PRIVATE-BAD') WHERE rowid=(SELECT MIN(rowid) FROM transfer_items_commands);");
            var before = await PrintHistoryFingerprint(fixture);
            Assert.Equal(503, (await fixture.Call(CashTransfers, routeValue: saved, query: "?limit=1", principal: HistoryViewer())).Status); Assert.Equal(before, await PrintHistoryFingerprint(fixture));
        }
    }
}

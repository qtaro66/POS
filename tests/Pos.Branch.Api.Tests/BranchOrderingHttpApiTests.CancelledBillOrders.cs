using System.Security.Claims;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Pos.Contracts.Ordering;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private const string CancelledOrders = "GetCancelledBillHistoryOrders", CancelledOrder = "GetCancelledBillHistoryOrderDetail";
    private static async Task<BranchCancelBillCommand> CancelledOrdersSetup(Fixture fixture, int count = 1)
    {
        var command = await CancelBillSetup(fixture);
        for (var i = 0; i < count; i++) Assert.Equal(200, (await fixture.Call("SubmitBranchOrder", Submit("CANCELLED-ORDER-" + i))).Status);
        await fixture.Execute("UPDATE order_lines SET active_quantity=0,status='Cancelled';");
        command = command with { ExpectedVersion = long.Parse((await fixture.Scalar("SELECT version FROM table_sessions WHERE table_session_id='SESSION-1';"))!, System.Globalization.CultureInfo.InvariantCulture) };
        Assert.Equal(200, (await fixture.Call("CancelBranchBill", rawJson: CancelBillJson(command), principal: LifecyclePrincipal())).Status); return command;
    }

    public sealed partial class CancelledReadCases
    {
        [Fact]
        public async Task Cancelled_bill_orders_project_original_options_and_fulfillment_without_writes_or_current_catalog()
        {
            await using var fixture = await Fixture.CreateAsync(); var saved = await CancelledOrdersSetup(fixture); await CancelBillPermission(fixture, 4, false);
            var before = await ProductionFingerprint(fixture);
            var page = await fixture.Call(CancelledOrders, commandRequestId: saved.CommandRequestId, principal: HistoryViewer());
            Assert.Equal(200, page.Status); Assert.Equal("no-store", page.CacheControl); Assert.Equal(saved.CommandRequestId, page.Body.GetProperty("commandRequestId").GetString());
            var item = Assert.Single(page.Body.GetProperty("items").EnumerateArray()); var id = item.GetProperty("snapshotId").GetString()!;
            var detail = await fixture.Call(CancelledOrder, commandRequestId: saved.CommandRequestId, snapshotId: id, principal: HistoryViewer());
            Assert.Equal(200, detail.Status); Assert.Equal("no-store", detail.CacheControl); Assert.Equal(item.GetRawText(), detail.Body.GetProperty("snapshot").GetRawText());
            var lines = detail.Body.GetProperty("lines").EnumerateArray().ToArray(); Assert.Equal(2, lines.Length);
            Assert.Equal(new[] { "DineIn", "Takeaway" }, lines.Select(line => line.GetProperty("fulfillmentType").GetString()));
            Assert.All(lines, line => { Assert.Equal("Test item", line.GetProperty("displayName").GetString()); Assert.Equal("test", line.GetProperty("comment").GetString()); Assert.Equal("Test option", Assert.Single(line.GetProperty("options").EnumerateArray()).GetProperty("displayName").GetString()); });
            Assert.Equal(before, await ProductionFingerprint(fixture));
            await fixture.Execute("UPDATE order_lines SET display_name='PRIVATE-CURRENT',original_quantity=99; UPDATE master_data_sellable_items SET display_name='PRIVATE-CATALOG';");
            var again = await fixture.Call(CancelledOrder, commandRequestId: saved.CommandRequestId, snapshotId: id, principal: HistoryViewer()); Assert.Equal(200, again.Status); Assert.Equal(detail.Body.GetProperty("lines").GetRawText(), again.Body.GetProperty("lines").GetRawText()); Assert.DoesNotContain("PRIVATE", again.Body.GetRawText()); Assert.DoesNotContain("contentJson", again.Body.GetRawText());
        }
        [Fact]
        public async Task Cancelled_bill_orders_page_stably_and_detail_isolates_other_session_after_table_reuse()
        {
            await using var fixture = await Fixture.CreateAsync(); var saved = await CancelledOrdersSetup(fixture, 3);
            var page = await fixture.Call(CancelledOrders, commandRequestId: saved.CommandRequestId, query: "?limit=1", principal: HistoryViewer()); Assert.Equal(200, page.Status);
            Assert.Equal(200, (await fixture.Call("OpenBranchTable", Open("REOPEN-ORDER", "REPLACEMENT", "A01"))).Status);
            var submission = JsonNode.Parse(JsonSerializer.Serialize(Submit("NEW-ORDER")))!;
            submission["context"] = JsonSerializer.SerializeToNode(Context("NEW-ORDER", "REPLACEMENT"));
            Assert.Equal(200, (await fixture.Call("SubmitBranchOrder", submission)).Status);
            var foreignId = (await fixture.Scalar("SELECT snapshot_id FROM production_order_snapshots WHERE table_session_id='REPLACEMENT';"))!;
            Assert.Equal(404, (await fixture.Call(CancelledOrder, commandRequestId: saved.CommandRequestId, snapshotId: foreignId, principal: HistoryViewer())).Status);
            var ids = new HashSet<string>();
            while (true)
            {
                Assert.True(ids.Add(Assert.Single(page.Body.GetProperty("items").EnumerateArray()).GetProperty("snapshotId").GetString()!));
                var cursor = page.Body.GetProperty("nextCursor").GetString(); if (cursor is null) break;
                page = await fixture.Call(CancelledOrders, commandRequestId: saved.CommandRequestId, query: "?limit=1&cursor=" + cursor, principal: HistoryViewer()); Assert.Equal(200, page.Status);
            }
            Assert.Equal(3, ids.Count);
        }
        [Fact]
        public async Task Cancelled_bill_orders_validate_lookahead_without_scanning_unrelated_session_snapshots()
        {
            await using var fixture = await Fixture.CreateAsync(); var saved = await CancelledOrdersSetup(fixture, 2);
            Assert.Equal(200, (await fixture.Call("OpenBranchTable", Open("OTHER-OPEN", "OTHER-SESSION", "A02"))).Status);
            var submission = JsonNode.Parse(JsonSerializer.Serialize(Submit("OTHER-ORDER")))!;
            submission["context"] = JsonSerializer.SerializeToNode(Context("OTHER-ORDER", "OTHER-SESSION"));
            Assert.Equal(200, (await fixture.Call("SubmitBranchOrder", submission)).Status);
            await fixture.Execute("UPDATE production_order_snapshots SET content_sha256='AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' WHERE table_session_id='OTHER-SESSION';");
            Assert.Equal(200, (await fixture.Call(CancelledOrders, commandRequestId: saved.CommandRequestId, query: "?limit=1", principal: HistoryViewer())).Status);
            await fixture.Execute("UPDATE production_order_snapshots SET content_sha256='AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' WHERE rowid=(SELECT MIN(rowid) FROM production_order_snapshots WHERE table_session_id='SESSION-1');");
            Assert.Equal(503, (await fixture.Call(CancelledOrders, commandRequestId: saved.CommandRequestId, query: "?limit=1", principal: HistoryViewer())).Status);
        }
        [Theory]
        [InlineData("limit=0")]
        [InlineData("limit=51")]
        [InlineData("limit=1.0")]
        [InlineData("limit=1&limit=2")]
        [InlineData("cursor=")]
        [InlineData("cursor=bad")]
        [InlineData("branchId=OTHER")]
        [InlineData("pin=unused")]
        public async Task Cancelled_bill_orders_reject_invalid_or_private_queries(string query)
        {
            await using var fixture = await Fixture.CreateAsync(); var saved = await CancelledOrdersSetup(fixture, 0);
            Assert.Equal(400, (await fixture.Call(CancelledOrders, commandRequestId: saved.CommandRequestId, query: "?" + query, principal: HistoryViewer())).Status);
        }
        [Theory]
        [InlineData("BranchId")]
        [InlineData("CommandRequestId")]
        [InlineData("TableSessionId")]
        [InlineData("Limit")]
        [InlineData("SchemaCookie")]
        [InlineData("HighWater")]
        [InlineData("AnchorId")]
        [InlineData("Extra")]
        public async Task Cancelled_bill_orders_cursor_binds_subject_branch_schema_limit_and_actual_anchor(string field)
        {
            await using var fixture = await Fixture.CreateAsync(); var saved = await CancelledOrdersSetup(fixture, 2);
            var page = await fixture.Call(CancelledOrders, commandRequestId: saved.CommandRequestId, query: "?limit=1", principal: HistoryViewer()); var cursor = page.Body.GetProperty("nextCursor").GetString()!;
            var node = JsonNode.Parse(Encoding.UTF8.GetString(Convert.FromBase64String(cursor.Replace('-', '+').Replace('_', '/') + new string('=', (4 - cursor.Length % 4) % 4))))!;
            if (field is "Limit" or "SchemaCookie" or "HighWater") node[field] = 999; else node[field] = "FOREIGN";
            var bad = Convert.ToBase64String(Encoding.UTF8.GetBytes(node.ToJsonString())).TrimEnd('=').Replace('+', '-').Replace('/', '_');
            Assert.Equal(400, (await fixture.Call(CancelledOrders, commandRequestId: saved.CommandRequestId, query: "?limit=1&cursor=" + bad, principal: HistoryViewer())).Status);
        }
        [Theory]
        [InlineData("hash")]
        [InlineData("root")]
        [InlineData("metadata")]
        [InlineData("quantity")]
        [InlineData("foreign-line")]
        public async Task Cancelled_bill_orders_fail_closed_for_corrupt_subject_or_selected_snapshot(string fault)
        {
            await using var fixture = await Fixture.CreateAsync(); var saved = await CancelledOrdersSetup(fixture);
            var id = (await fixture.Scalar("SELECT snapshot_id FROM production_order_snapshots LIMIT 1;"))!;
            if (fault == "root") await fixture.Execute("DROP TRIGGER cancel_bill_no_update; UPDATE cancel_bill_commands SET evidence_sha256='PRIVATE-BAD';");
            else if (fault == "hash") await fixture.Execute("UPDATE production_order_snapshots SET content_sha256='AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';");
            else if (fault == "metadata") await fixture.Execute("UPDATE production_order_snapshots SET production_station_id='FOREIGN';");
            else
            {
                await fixture.Execute(fault == "quantity" ? "UPDATE production_order_snapshots SET content_json=json_set(content_json,'$.lines[0].quantity',999);" : "UPDATE production_order_snapshots SET content_json=json_set(content_json,'$.lines[0].orderLineId','FOREIGN');");
                var json = (await fixture.Scalar("SELECT content_json FROM production_order_snapshots LIMIT 1;"))!;
                var hash = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(Encoding.UTF8.GetBytes(json)));
                await fixture.Execute("UPDATE production_order_snapshots SET content_sha256='" + hash + "';");
            }
            var before = await ProductionFingerprint(fixture);
            foreach (var endpoint in new[] { CancelledOrders, CancelledOrder })
            {
                Assert.Equal(404, (await fixture.Call(endpoint, commandRequestId: saved.CommandRequestId, snapshotId: id, principal: HistoryViewer("branch"))).Status);
                var response = await fixture.Call(endpoint, commandRequestId: saved.CommandRequestId, snapshotId: id, principal: HistoryViewer()); Assert.Equal(503, response.Status); Assert.DoesNotContain("PRIVATE", response.Body.GetRawText());
            }
            Assert.Equal(before, await ProductionFingerprint(fixture));
        }
        [Theory]
        [InlineData(CancelledOrders)]
        [InlineData(CancelledOrder)]
        public async Task Cancelled_bill_orders_enforce_pc_identity_https_and_exact_detail_query(string endpoint)
        {
            await using var fixture = await Fixture.CreateAsync(); var saved = await CancelledOrdersSetup(fixture);
            var id = (await fixture.Scalar("SELECT snapshot_id FROM production_order_snapshots LIMIT 1;"))!;
            Assert.Equal(401, (await fixture.Call(endpoint, commandRequestId: saved.CommandRequestId, snapshotId: id, principal: new ClaimsPrincipal())).Status);
            Assert.Equal(403, (await fixture.Call(endpoint, commandRequestId: saved.CommandRequestId, snapshotId: id, principal: LifecyclePrincipal("Mobile"))).Status);
            Assert.Equal(400, (await fixture.Call(endpoint, commandRequestId: saved.CommandRequestId, snapshotId: id, principal: HistoryViewer(), https: false)).Status);
            Assert.Equal(404, (await fixture.Call(endpoint, commandRequestId: Guid.NewGuid().ToString("D"), snapshotId: id, principal: HistoryViewer())).Status);
            Assert.Equal(400, (await fixture.Call(endpoint, commandRequestId: saved.CommandRequestId, snapshotId: id, query: "?pin=unused", principal: HistoryViewer())).Status);
        }
        [Fact]
        public async Task Cancelled_bill_orders_empty_source_still_requires_a_valid_subject()
        {
            await using var fixture = await Fixture.CreateAsync(); var saved = await CancelledOrdersSetup(fixture, 0);
            var response = await fixture.Call(CancelledOrders, commandRequestId: saved.CommandRequestId, principal: HistoryViewer()); Assert.Equal(200, response.Status); Assert.Empty(response.Body.GetProperty("items").EnumerateArray()); Assert.Equal(JsonValueKind.Null, response.Body.GetProperty("nextCursor").ValueKind);
            Assert.Equal(404, (await fixture.Call(CancelledOrder, commandRequestId: saved.CommandRequestId, snapshotId: "MISSING", principal: HistoryViewer())).Status);
        }

    }
}

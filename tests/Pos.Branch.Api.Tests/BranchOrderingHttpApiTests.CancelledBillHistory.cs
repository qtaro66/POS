using System.Security.Claims;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Pos.Branch.Api.Security;
using Pos.Contracts.Ordering;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private static async Task<BranchCancelBillCommand[]> CancelledHistorySetup(Fixture fixture, int count = 3)
    {
        var first = await CancelBillSetup(fixture); var commands = new List<BranchCancelBillCommand>();
        for (var index = 0; index < count; index++)
        {
            var command = first with { CommandRequestId = Guid.NewGuid().ToString("D"), TableSessionId = index == 0 ? "SESSION-1" : $"HISTORY-{index}", Reason = index == 0 ? null : $"Recorded {index}" };
            if (index > 0) Assert.Equal(200, (await fixture.Call("OpenBranchTable", Open($"HISTORY-OPEN-{index}", command.TableSessionId, "A01"))).Status);
            Assert.Equal(200, (await fixture.Call("CancelBranchBill", rawJson: CancelBillJson(command), principal: LifecyclePrincipal())).Status); commands.Add(command);
        }
        return commands.ToArray();
    }
    private static ClaimsPrincipal HistoryViewer(string? changed = null)
    {
        var principal = LifecyclePrincipal(); var identity = (ClaimsIdentity)principal.Identity!;
        var type = changed == "branch" ? BranchPosClaimTypes.BranchId : changed == "device" ? BranchPosClaimTypes.DeviceId : BranchPosClaimTypes.EmployeeId;
        identity.RemoveClaim(identity.FindFirst(type)!); identity.AddClaim(new(type, changed == "branch" ? "OTHER" : "OTHER-VIEWER")); return principal;
    }

    public sealed partial class CancelledReadCases
    {
        [Fact]
        public async Task Cancelled_bill_history_is_branch_wide_pin_free_read_only_and_does_not_expand_private_recovery()
        {
            await using var fixture = await Fixture.CreateAsync(); var commands = await CancelledHistorySetup(fixture); await CancelBillPermission(fixture, 4, false);
            var before = await fixture.Scalar("SELECT (SELECT COUNT(*) FROM table_session_audit)||':'||(SELECT COUNT(*) FROM cloud_sync_outbox)||':'||(SELECT COUNT(*) FROM command_receipts)||':'||(SELECT COUNT(*) FROM cancel_bill_commands);");
            foreach (var viewer in new[] { HistoryViewer(), HistoryViewer("device") })
            {
                var page = await fixture.Call("GetCancelledBillHistory", principal: viewer); Assert.Equal(200, page.Status); Assert.Equal("no-store", page.CacheControl); Assert.Equal(3, page.Body.GetProperty("items").GetArrayLength());
                var detail = await fixture.Call("GetCancelledBillHistoryDetail", commandRequestId: commands[0].CommandRequestId, principal: viewer); Assert.Equal(200, detail.Status); Assert.Equal("EMP-1", detail.Body.GetProperty("receipt").GetProperty("requesterEmployeeId").GetString()); Assert.Equal(0, detail.Body.GetProperty("lines").GetArrayLength());
                Assert.Equal(404, (await fixture.Call("GetBranchBillCancellation", commandRequestId: commands[0].CommandRequestId, principal: viewer)).Status);
                Assert.DoesNotContain("111111", detail.Body.GetRawText(), StringComparison.Ordinal);
            }
            Assert.Equal(before, await fixture.Scalar("SELECT (SELECT COUNT(*) FROM table_session_audit)||':'||(SELECT COUNT(*) FROM cloud_sync_outbox)||':'||(SELECT COUNT(*) FROM command_receipts)||':'||(SELECT COUNT(*) FROM cancel_bill_commands);")); Assert.Equal("50", await fixture.Scalar("PRAGMA user_version;"));
        }
        [Fact]
        public async Task Cancelled_bill_history_filters_exact_saved_ids_and_pages_stably_across_new_cancellations()
        {
            await using var fixture = await Fixture.CreateAsync(); var commands = await CancelledHistorySetup(fixture);
            var first = await fixture.Call("GetCancelledBillHistory", query: "?limit=1&tableId=A01", principal: HistoryViewer()); Assert.Equal(200, first.Status); Assert.Equal(commands[2].CommandRequestId, first.Body.GetProperty("items")[0].GetProperty("command").GetProperty("commandRequestId").GetString());
            Assert.Equal(200, (await fixture.Call("OpenBranchTable", Open("NEW-OPEN", "NEW-SESSION", "A01"))).Status);
            var newer = commands[0] with { CommandRequestId = Guid.NewGuid().ToString("D"), TableSessionId = "NEW-SESSION" }; Assert.Equal(200, (await fixture.Call("CancelBranchBill", rawJson: CancelBillJson(newer), principal: LifecyclePrincipal())).Status);
            var cursor = first.Body.GetProperty("nextCursor").GetString(); var second = await fixture.Call("GetCancelledBillHistory", query: "?limit=1&tableId=A01&cursor=" + cursor, principal: HistoryViewer()); Assert.Equal(200, second.Status); Assert.Equal(commands[1].CommandRequestId, second.Body.GetProperty("items")[0].GetProperty("command").GetProperty("commandRequestId").GetString());
            var last = await fixture.Call("GetCancelledBillHistory", query: "?limit=1&tableId=A01&cursor=" + second.Body.GetProperty("nextCursor").GetString(), principal: HistoryViewer()); Assert.Equal(commands[0].CommandRequestId, last.Body.GetProperty("items")[0].GetProperty("command").GetProperty("commandRequestId").GetString()); Assert.Equal(JsonValueKind.Null, last.Body.GetProperty("nextCursor").ValueKind);
            foreach (var filter in new[] { "tableSessionId=SESSION-1", "commandRequestId=" + commands[0].CommandRequestId }) { var page = await fixture.Call("GetCancelledBillHistory", query: "?" + filter, principal: HistoryViewer()); Assert.Equal(1, page.Body.GetProperty("items").GetArrayLength()); }
            Assert.Equal(0, (await fixture.Call("GetCancelledBillHistory", query: "?tableId=A0", principal: HistoryViewer())).Body.GetProperty("items").GetArrayLength());
        }
        [Theory]
        [InlineData("limit=0")]
        [InlineData("limit=51")]
        [InlineData("limit=01x")]
        [InlineData("limit=1&limit=2")]
        [InlineData("branchId=OTHER")]
        [InlineData("pin=unused")]
        [InlineData("cursor=")]
        [InlineData("cursor=bad")]
        [InlineData("tableId=%20A01%20")]
        [InlineData("tableSessionId=")]
        [InlineData("commandRequestId=wrong")]
        public async Task Cancelled_bill_history_rejects_unknown_duplicate_empty_and_unbounded_queries(string query)
        {
            await using var fixture = await Fixture.CreateAsync(); Assert.Equal(400, (await fixture.Call("GetCancelledBillHistory", query: "?" + query, principal: HistoryViewer())).Status);
        }
        [Theory]
        [InlineData("branch")]
        [InlineData("criteria")]
        [InlineData("anchor")]
        [InlineData("high")]
        [InlineData("extra")]
        public async Task Cancelled_bill_history_rejects_foreign_or_tampered_cursor(string changed)
        {
            await using var fixture = await Fixture.CreateAsync(); await CancelledHistorySetup(fixture);
            var first = await fixture.Call("GetCancelledBillHistory", query: "?limit=1", principal: HistoryViewer()); var cursor = first.Body.GetProperty("nextCursor").GetString()!;
            var decoded = JsonNode.Parse(Encoding.UTF8.GetString(Convert.FromBase64String(cursor.Replace('-', '+').Replace('_', '/') + new string('=', (4 - cursor.Length % 4) % 4))))!;
            if (changed == "branch") decoded["BranchId"] = "OTHER";
            if (changed == "criteria") decoded["Key"] = "bad";
            if (changed == "anchor") decoded["AnchorId"] = Guid.NewGuid().ToString("D");
            if (changed == "high") decoded["HighWater"] = 999;
            if (changed == "extra") decoded["Pin"] = "PRIVATE";
            var bad = Convert.ToBase64String(Encoding.UTF8.GetBytes(decoded.ToJsonString())).TrimEnd('=').Replace('+', '-').Replace('/', '_');
            Assert.Equal(400, (await fixture.Call("GetCancelledBillHistory", query: "?limit=1&cursor=" + bad, principal: HistoryViewer())).Status);
            Assert.Equal(400, (await fixture.Call("GetCancelledBillHistory", query: "?limit=2&cursor=" + cursor, principal: HistoryViewer())).Status);
        }
        [Theory]
        [InlineData("hash")]
        [InlineData("audit")]
        [InlineData("cloud")]
        [InlineData("receipt")]
        [InlineData("command")]
        public async Task Cancelled_bill_history_validates_provenance_but_filters_foreign_branch_before_parsing(string fault)
        {
            await using var fixture = await Fixture.CreateAsync(); var command = (await CancelledHistorySetup(fixture, 1))[0];
            if (fault == "hash") await fixture.Execute("DROP TRIGGER cancel_bill_no_update; UPDATE cancel_bill_commands SET evidence_sha256='bad';");
            if (fault == "command") await fixture.Execute("DROP TRIGGER cancel_bill_no_update; UPDATE cancel_bill_commands SET receipt_json=json_set(receipt_json,'$.Command.SchemaVersion',2);");
            if (fault == "audit") await fixture.Execute("DELETE FROM table_session_audit WHERE action='CancelBill';");
            if (fault == "cloud") await fixture.Execute("DELETE FROM cloud_sync_outbox WHERE action='CancelBill';");
            if (fault == "receipt") await fixture.Execute($"DELETE FROM command_receipts WHERE request_id='{command.CommandRequestId}';");
            Assert.Equal(0, (await fixture.Call("GetCancelledBillHistory", principal: HistoryViewer("branch"))).Body.GetProperty("items").GetArrayLength());
            Assert.Equal(404, (await fixture.Call("GetCancelledBillHistoryDetail", commandRequestId: command.CommandRequestId, principal: HistoryViewer("branch"))).Status);
            Assert.Equal(503, (await fixture.Call("GetCancelledBillHistory", principal: HistoryViewer())).Status); Assert.Equal(503, (await fixture.Call("GetCancelledBillHistoryDetail", commandRequestId: command.CommandRequestId, principal: HistoryViewer())).Status);
        }
        [Fact]
        public async Task Cancelled_bill_history_reads_captured_lines_after_live_catalog_and_line_changes_without_repair()
        {
            await using var fixture = await Fixture.CreateAsync(); var command = await CancelBillSetup(fixture); Assert.Equal(200, (await fixture.Call("SubmitBranchOrder", Submit("HISTORY-ORDER"))).Status);
            await fixture.Execute("UPDATE order_lines SET status='Cancelled',active_quantity=0;");
            var version = long.Parse((await fixture.Scalar("SELECT version FROM table_sessions;"))!, System.Globalization.CultureInfo.InvariantCulture); command = command with { ExpectedVersion = version };
            Assert.Equal(200, (await fixture.Call("CancelBranchBill", rawJson: CancelBillJson(command), principal: LifecyclePrincipal())).Status);
            await fixture.Execute("UPDATE order_lines SET display_name='Changed later',unit_price='999'; UPDATE master_data_sellable_items SET resolved_price='999';");
            var detail = await fixture.Call("GetCancelledBillHistoryDetail", commandRequestId: command.CommandRequestId, principal: HistoryViewer()); Assert.Equal(200, detail.Status); var lines = detail.Body.GetProperty("lines"); Assert.True(lines.GetArrayLength() > 0); Assert.Equal(100, lines[0].GetProperty("unitPrice").GetDecimal()); Assert.Equal(0, lines[0].GetProperty("activeQuantity").GetInt32()); Assert.NotEqual("Changed later", lines[0].GetProperty("displayName").GetString()); Assert.Equal("999", await fixture.Scalar("SELECT unit_price FROM order_lines LIMIT 1;"));
        }
        [Fact]
        public async Task Cancelled_bill_history_requires_authenticated_pc_https_and_read_only_query_shapes()
        {
            await using var fixture = await Fixture.CreateAsync(); var id = (await CancelledHistorySetup(fixture, 1))[0].CommandRequestId;
            Assert.Equal(401, (await fixture.Call("GetCancelledBillHistory", principal: new ClaimsPrincipal())).Status); Assert.Equal(403, (await fixture.Call("GetCancelledBillHistory", principal: LifecyclePrincipal("Mobile"))).Status); Assert.Equal(400, (await fixture.Call("GetCancelledBillHistory", principal: HistoryViewer(), https: false)).Status);
            Assert.Equal(400, (await fixture.Call("GetCancelledBillHistoryDetail", commandRequestId: id, query: "?pin=x", principal: HistoryViewer())).Status); Assert.Equal(400, (await fixture.Call("GetCancelledBillHistoryDetail", commandRequestId: "bad", principal: HistoryViewer())).Status);
            Assert.Equal(401, (await fixture.Call("GetCancelledBillHistoryDetail", commandRequestId: id, principal: new ClaimsPrincipal())).Status); Assert.Equal(403, (await fixture.Call("GetCancelledBillHistoryDetail", commandRequestId: id, principal: LifecyclePrincipal("Mobile"))).Status); Assert.Equal(400, (await fixture.Call("GetCancelledBillHistoryDetail", commandRequestId: id, principal: HistoryViewer(), https: false)).Status);
            Assert.Equal(404, (await fixture.Call("GetCancelledBillHistoryDetail", commandRequestId: Guid.NewGuid().ToString("D"), principal: HistoryViewer())).Status);
        }

    }
}

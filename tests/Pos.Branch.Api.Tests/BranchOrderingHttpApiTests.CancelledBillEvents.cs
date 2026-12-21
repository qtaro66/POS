using System.Security.Claims;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Pos.Contracts.Ordering;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private static async Task<BranchCancelBillCommand> CancelledEventsSetup(Fixture fixture, bool lines = true)
    {
        var command = await CancelBillSetup(fixture);
        if (lines)
        {
            Assert.Equal(200, (await fixture.Call("SubmitBranchOrder", Submit("EVENT-ORDER"))).Status);
            await fixture.Execute("""
                INSERT INTO cancellation_requests VALUES('BRANCH-01','EVENT-CANCEL','SESSION-1','Confirmed');
                INSERT INTO cancellation_confirmations SELECT 'BRANCH-01','EVENT-CANCEL','OLD-CASHIER','2026-12-07T00:00:00Z',
                  json_group_array(json_object('Checked',json_object('OrderLineId',order_line_id,'NotStarted',original_quantity,'InProgress',0,'Completed',0,'NotApplicable',0),
                    'Cancelled',json_object('OrderLineId',order_line_id,'NotStarted',original_quantity,'InProgress',0,'Completed',0,'NotApplicable',0),
                    'RequestedQuantity',original_quantity,'NotCancelledQuantity',0))
                  FROM order_lines WHERE table_session_id='SESSION-1';
                UPDATE order_lines SET active_quantity=0,status='Cancelled';
                """);
        }
        command = command with { ExpectedVersion = long.Parse((await fixture.Scalar("SELECT version FROM table_sessions WHERE table_session_id='SESSION-1';"))!, System.Globalization.CultureInfo.InvariantCulture) };
        Assert.Equal(200, (await fixture.Call("CancelBranchBill", rawJson: CancelBillJson(command), principal: LifecyclePrincipal())).Status); return command;
    }

    public sealed partial class CancelledReadCases
    {
        [Theory]
        [InlineData("Session")]
        [InlineData("Cancellation")]
        public async Task Cancelled_bill_events_are_branch_wide_read_only_and_bound_to_validated_finalization(string source)
        {
            await using var fixture = await Fixture.CreateAsync(); var command = await CancelledEventsSetup(fixture); await CancelBillPermission(fixture, 4, false);
            var before = await CashEventFingerprint(fixture);
            var page = await fixture.Call("GetCancelledBillHistoryEvents", commandRequestId: command.CommandRequestId, query: "?source=" + source, principal: HistoryViewer());
            Assert.Equal(200, page.Status); Assert.Equal("no-store", page.CacheControl); Assert.Equal(command.CommandRequestId, page.Body.GetProperty("commandRequestId").GetString()); Assert.Equal("SESSION-1", page.Body.GetProperty("tableSessionId").GetString()); Assert.NotEmpty(page.Body.GetProperty("events").EnumerateArray());
            Assert.Equal(before, await CashEventFingerprint(fixture)); Assert.DoesNotContain("111111", page.Body.GetRawText(), StringComparison.Ordinal);
            if (source == "Session") Assert.Equal("CancelBill", page.Body.GetProperty("events")[0].GetProperty("session").GetProperty("action").GetString());
            else Assert.Equal("Confirmed", page.Body.GetProperty("events")[0].GetProperty("cancellation").GetProperty("outcome").GetString());
        }
        [Fact]
        public async Task Cancelled_bill_events_use_captured_d06_counts_despite_current_line_or_catalog_changes()
        {
            await using var fixture = await Fixture.CreateAsync(); var command = await CancelledEventsSetup(fixture);
            var first = await fixture.Call("GetCancelledBillHistoryEvents", commandRequestId: command.CommandRequestId, query: "?source=Cancellation", principal: HistoryViewer());
            await fixture.Execute("UPDATE order_lines SET display_name='PRIVATE-CURRENT-NAME',unit_price='999'; UPDATE master_data_sellable_items SET resolved_price='999';");
            var next = await fixture.Call("GetCancelledBillHistoryEvents", commandRequestId: command.CommandRequestId, query: "?source=Cancellation", principal: HistoryViewer());
            Assert.Equal(200, next.Status); Assert.Equal(first.Body.GetProperty("events").GetRawText(), next.Body.GetProperty("events").GetRawText()); Assert.DoesNotContain("PRIVATE", next.Body.GetRawText(), StringComparison.Ordinal); Assert.DoesNotContain("amount", next.Body.GetRawText(), StringComparison.OrdinalIgnoreCase);
        }
        [Fact]
        public async Task Cancelled_bill_events_page_stably_and_isolate_replacement_sessions_on_same_table()
        {
            await using var fixture = await Fixture.CreateAsync(); var command = await CancelledEventsSetup(fixture, false);
            var first = await fixture.Call("GetCancelledBillHistoryEvents", commandRequestId: command.CommandRequestId, query: "?limit=1", principal: HistoryViewer()); Assert.Equal(1, first.Body.GetProperty("events").GetArrayLength());
            Assert.Equal(200, (await fixture.Call("OpenBranchTable", Open("REPLACEMENT", "NEW-SESSION", "A01"))).Status);
            var cursor = first.Body.GetProperty("nextCursor").GetString()!; var next = await fixture.Call("GetCancelledBillHistoryEvents", commandRequestId: command.CommandRequestId, query: "?limit=1&cursor=" + cursor, principal: HistoryViewer());
            Assert.Equal(200, next.Status); Assert.Equal("OpenTable", next.Body.GetProperty("events")[0].GetProperty("session").GetProperty("action").GetString()); Assert.Equal(JsonValueKind.Null, next.Body.GetProperty("nextCursor").ValueKind); Assert.DoesNotContain("REPLACEMENT", next.Body.GetRawText(), StringComparison.Ordinal);
        }
        [Theory]
        [InlineData("source=Unknown")]
        [InlineData("source=Session&source=Cancellation")]
        [InlineData("limit=0")]
        [InlineData("limit=51")]
        [InlineData("cursor=")]
        [InlineData("cursor=bad")]
        [InlineData("branchId=OTHER")]
        [InlineData("pin=unused")]
        public async Task Cancelled_bill_events_reject_invalid_unbounded_duplicate_and_unknown_queries(string query)
        {
            await using var fixture = await Fixture.CreateAsync(); var command = await CancelledEventsSetup(fixture, false); Assert.Equal(400, (await fixture.Call("GetCancelledBillHistoryEvents", commandRequestId: command.CommandRequestId, query: "?" + query, principal: HistoryViewer())).Status);
        }
        [Theory]
        [InlineData("Source")]
        [InlineData("BranchId")]
        [InlineData("CommandRequestId")]
        [InlineData("TableSessionId")]
        [InlineData("Limit")]
        [InlineData("SchemaCookie")]
        [InlineData("HighWater")]
        [InlineData("AnchorId")]
        [InlineData("Extra")]
        public async Task Cancelled_bill_events_cursors_bind_subject_source_schema_branch_and_real_anchors(string field)
        {
            await using var fixture = await Fixture.CreateAsync(); var command = await CancelledEventsSetup(fixture, false);
            var first = await fixture.Call("GetCancelledBillHistoryEvents", commandRequestId: command.CommandRequestId, query: "?limit=1", principal: HistoryViewer()); var token = first.Body.GetProperty("nextCursor").GetString()!;
            var payload = JsonNode.Parse(Encoding.UTF8.GetString(Convert.FromBase64String(token.Replace('-', '+').Replace('_', '/') + new string('=', (4 - token.Length % 4) % 4))))!;
            if (field is "Limit" or "SchemaCookie" or "HighWater") payload[field] = 999;
            else payload[field] = field == "Source" ? "Cancellation" : "FOREIGN";
            var bad = Convert.ToBase64String(Encoding.UTF8.GetBytes(payload.ToJsonString())).TrimEnd('=').Replace('+', '-').Replace('/', '_');
            Assert.Equal(400, (await fixture.Call("GetCancelledBillHistoryEvents", commandRequestId: command.CommandRequestId, query: "?limit=1&cursor=" + bad, principal: HistoryViewer())).Status);
            Assert.Equal(400, (await fixture.Call("GetCancelledBillHistoryEvents", commandRequestId: command.CommandRequestId, query: "?source=Cancellation&limit=1&cursor=" + token, principal: HistoryViewer())).Status);
        }
        [Theory]
        [InlineData("hash")]
        [InlineData("session")]
        [InlineData("future-version")]
        [InlineData("counts")]
        [InlineData("foreign-line")]
        [InlineData("orphan")]
        public async Task Cancelled_bill_events_reject_corrupt_anchor_or_selected_evidence_without_repair(string fault)
        {
            await using var fixture = await Fixture.CreateAsync(); var command = await CancelledEventsSetup(fixture);
            var source = fault is "counts" or "foreign-line" or "orphan" ? "Cancellation" : "Session";
            if (fault == "hash") await fixture.Execute("DROP TRIGGER cancel_bill_no_update; UPDATE cancel_bill_commands SET evidence_sha256='bad';");
            if (fault == "session") await fixture.Execute("UPDATE table_session_audit SET occurred_at='PRIVATE-BAD' WHERE action='OpenTable';");
            if (fault == "future-version") await fixture.Execute("UPDATE table_session_audit SET table_version=999 WHERE action='OpenTable';");
            if (fault == "counts") await fixture.Execute("DROP TRIGGER cancellation_confirmations_no_update; UPDATE cancellation_confirmations SET details_json=json_set(details_json,'$[0].Cancelled.NotStarted',999);");
            if (fault == "foreign-line") await fixture.Execute("DROP TRIGGER cancellation_confirmations_no_update; UPDATE cancellation_confirmations SET details_json=json_set(details_json,'$[0].Cancelled.OrderLineId','FOREIGN','$[0].Checked.OrderLineId','FOREIGN');");
            if (fault == "orphan") await fixture.Execute("PRAGMA foreign_keys=OFF; DELETE FROM cancellation_requests;");
            var before = await CashEventFingerprint(fixture);
            var foreign = await fixture.Call("GetCancelledBillHistoryEvents", commandRequestId: command.CommandRequestId, query: "?source=" + source, principal: HistoryViewer("branch")); Assert.Equal(404, foreign.Status);
            var page = await fixture.Call("GetCancelledBillHistoryEvents", commandRequestId: command.CommandRequestId, query: "?source=" + source, principal: HistoryViewer()); Assert.Equal(503, page.Status); Assert.DoesNotContain("PRIVATE", page.Body.GetRawText(), StringComparison.Ordinal); Assert.Equal(before, await CashEventFingerprint(fixture));
        }
        [Fact]
        public async Task Cancelled_bill_events_empty_cancellation_source_requires_valid_subject_and_pc_https()
        {
            await using var fixture = await Fixture.CreateAsync(); var command = await CancelledEventsSetup(fixture, false);
            var page = await fixture.Call("GetCancelledBillHistoryEvents", commandRequestId: command.CommandRequestId, query: "?source=Cancellation", principal: HistoryViewer()); Assert.Equal(200, page.Status); Assert.Empty(page.Body.GetProperty("events").EnumerateArray());
            Assert.Equal(401, (await fixture.Call("GetCancelledBillHistoryEvents", commandRequestId: command.CommandRequestId, principal: new ClaimsPrincipal())).Status); Assert.Equal(403, (await fixture.Call("GetCancelledBillHistoryEvents", commandRequestId: command.CommandRequestId, principal: LifecyclePrincipal("Mobile"))).Status); Assert.Equal(400, (await fixture.Call("GetCancelledBillHistoryEvents", commandRequestId: command.CommandRequestId, principal: HistoryViewer(), https: false)).Status);
            Assert.Equal(404, (await fixture.Call("GetCancelledBillHistoryEvents", commandRequestId: Guid.NewGuid().ToString("D"), principal: HistoryViewer())).Status); Assert.Equal(400, (await fixture.Call("GetCancelledBillHistoryEvents", commandRequestId: "bad", principal: HistoryViewer())).Status);
        }

    }
}

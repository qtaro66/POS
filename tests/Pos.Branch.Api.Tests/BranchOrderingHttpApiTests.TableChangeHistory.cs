using System.Security.Claims;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Contracts.Ordering;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private static string ChangeHistoryRoute(bool cancelled) => cancelled ? "GetCancelledTableChanges" : "GetCashTableChanges";
    private static async Task<string> TableChangeHistorySetup(Fixture fixture, bool cancelled, int count = 1, bool emptySnapshot = false, bool rejected = false)
    {
        await ChangeRegistry(fixture); Assert.Equal(200, (await fixture.Call("OpenBranchTable", Open("OPEN-CHANGE-HISTORY", "SESSION-1", "A01"))).Status);
        if (!emptySnapshot) Assert.Equal(200, (await fixture.Call("SubmitBranchOrder", Submit("ORDER-CHANGE-HISTORY"))).Status);
        for (var i = 0; i < count; i++) Assert.Equal(200, (await fixture.Call("ChangeBranchTable", Change("HISTORY-MOVE-" + i, i % 2 == 0 ? "A02" : "A01", i + 1), principal: CancelPaymentPrincipal())).Status);
        if (emptySnapshot) Assert.Equal(200, (await fixture.Call("SubmitBranchOrder", Submit("ORDER-CHANGE-HISTORY"))).Status);
        if (rejected) Assert.Equal(409, (await fixture.Call("ChangeBranchTable", Change("REJECTED-MOVE", "UNREGISTERED", count + 1), principal: CancelPaymentPrincipal())).Status);
        if (cancelled)
        {
            await PricePermission(fixture); await CancelBillPermission(fixture); await fixture.Execute("UPDATE order_lines SET active_quantity=0,status='Cancelled';");
            var command = new BranchCancelBillCommand(1, Guid.NewGuid().ToString("D"), "SESSION-1", count + 1, "Recorded finalization");
            Assert.Equal(200, (await fixture.Call("CancelBranchBill", rawJson: CancelBillJson(command), principal: LifecyclePrincipal())).Status); return command.CommandRequestId;
        }
        var payment = await fixture.Call("RequestBranchTablePayment", new { schemaVersion = 1, context = Context("PAY-CHANGE-HISTORY", "SESSION-1"), expectedVersion = count + 1 }, principal: LifecyclePrincipal()); Assert.Equal(200, payment.Status);
        Assert.True(await new SqliteTableSessionCommandStore(fixture.Path).OpenTestCashCycleAsync("BRANCH-01", "CHANGE-SHIFT", "CHANGE-STORE", DateOnly.ParseExact(CashHistoryDay(), "yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture), 100, default));
        const string id = "CASH-CHANGE-HISTORY"; Assert.Equal(200, (await fixture.Call("CompleteBranchCashSale", new { schemaVersion = 1, context = Context(id, "SESSION-1"), expectedVersion = payment.Body.GetProperty("result").GetProperty("tableVersion").GetInt64(), tenderedAmount = 10000m }, principal: LifecyclePrincipal())).Status); return id;
    }

    public sealed partial class TableChangeReadCases
    {
        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public async Task Table_change_history_reads_real_closed_subject_and_original_line_option_snapshots_without_privilege_or_writes(bool cancelled)
        {
            await using var f = await Fixture.CreateAsync(); var id = await TableChangeHistorySetup(f, cancelled); await CancelBillPermission(f, 4, false);
            var before = await PrintHistoryFingerprint(f); var result = await f.Call(ChangeHistoryRoute(cancelled), routeValue: id, principal: HistoryViewer("device")); Assert.Equal(200, result.Status); Assert.Equal("no-store", result.CacheControl);
            Assert.Equal(cancelled ? "CancelledBill" : "CashSale", result.Body.GetProperty("subjectKind").GetString()); Assert.Equal(id, result.Body.GetProperty("subjectRequestId").GetString()); Assert.Equal("SESSION-1", result.Body.GetProperty("tableSessionId").GetString());
            Assert.Equal(cancelled, result.Body.GetProperty("paymentRequestId").ValueKind == System.Text.Json.JsonValueKind.Null);
            var item = Assert.Single(result.Body.GetProperty("items").EnumerateArray()); Assert.Equal("A01", item.GetProperty("sourceTableId").GetString()); Assert.Equal("A02", item.GetProperty("destinationTableId").GetString()); Assert.Equal("EMP-1", item.GetProperty("employeeId").GetString()); Assert.Equal(2, item.GetProperty("tableVersion").GetInt64()); Assert.Equal("Guest moved", item.GetProperty("reason").GetString());
            Assert.Equal(2, item.GetProperty("lines").GetArrayLength()); var line = item.GetProperty("lines")[0]; Assert.Equal("Test item", line.GetProperty("displayName").GetString()); Assert.Equal("test", line.GetProperty("comment").GetString()); Assert.Equal("Test option", Assert.Single(line.GetProperty("options").EnumerateArray()).GetProperty("displayName").GetString()); Assert.Equal(1, line.GetProperty("notifyQuantity").GetInt32());
            foreach (var hidden in new[] { "payload", "lease", "printerId", "unitPrice", "previewToken", "pin", "commandJson" }) Assert.DoesNotContain(hidden, result.Body.GetRawText(), StringComparison.OrdinalIgnoreCase);
            Assert.Equal(before, await PrintHistoryFingerprint(f));
            Assert.Equal(200, (await f.Call("OpenBranchTable", Open("CHANGE-REUSE", "REPLACEMENT", "A02"))).Status);
            await f.Execute("UPDATE order_lines SET display_name='PRIVATE-CURRENT'; UPDATE master_data_sellable_items SET display_name='PRIVATE-CATALOG';");
            var again = await f.Call(ChangeHistoryRoute(cancelled), routeValue: id, principal: HistoryViewer()); Assert.Equal(200, again.Status); Assert.Equal(result.Body.GetProperty("items").GetRawText(), again.Body.GetProperty("items").GetRawText());
        }
        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public async Task Table_change_history_has_stable_bounded_pages_with_unambiguous_original_and_finalized_identities(bool cancelled)
        {
            await using var f = await Fixture.CreateAsync(); var id = await TableChangeHistorySetup(f, cancelled, count: 3); var before = await PrintHistoryFingerprint(f); var ids = new HashSet<string>();
            var page = await f.Call(ChangeHistoryRoute(cancelled), routeValue: id, query: "?limit=1", principal: HistoryViewer()); var previous = long.MaxValue;
            while (true)
            {
                Assert.Equal(200, page.Status); var item = Assert.Single(page.Body.GetProperty("items").EnumerateArray()); Assert.True(ids.Add(item.GetProperty("requestId").GetString()!)); var version = item.GetProperty("tableVersion").GetInt64(); Assert.True(version < previous); previous = version;
                var cursor = page.Body.GetProperty("nextCursor").GetString(); if (cursor is null) break;
                page = await f.Call(ChangeHistoryRoute(cancelled), routeValue: id, query: "?limit=1&cursor=" + cursor, principal: HistoryViewer());
            }
            Assert.Equal(3, ids.Count); Assert.Equal(before, await PrintHistoryFingerprint(f));
        }
        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public async Task Table_change_history_preserves_valid_empty_history_and_empty_original_snapshot(bool cancelled)
        {
            await using var empty = await Fixture.CreateAsync(); var id = await TableChangeHistorySetup(empty, cancelled, count: 0, rejected: true);
            var result = await empty.Call(ChangeHistoryRoute(cancelled), routeValue: id, principal: HistoryViewer()); Assert.Equal(200, result.Status); Assert.Empty(result.Body.GetProperty("items").EnumerateArray());
            await using var lines = await Fixture.CreateAsync(); var saved = await TableChangeHistorySetup(lines, cancelled, emptySnapshot: true);
            var original = await lines.Call(ChangeHistoryRoute(cancelled), routeValue: saved, principal: HistoryViewer()); Assert.Equal(200, original.Status); Assert.Empty(Assert.Single(original.Body.GetProperty("items").EnumerateArray()).GetProperty("lines").EnumerateArray());
        }
        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public async Task Table_change_history_requires_pc_https_claims_and_real_same_branch_subject(bool cancelled)
        {
            await using var f = await Fixture.CreateAsync(); var id = await TableChangeHistorySetup(f, cancelled); var route = ChangeHistoryRoute(cancelled);
            Assert.Equal(cancelled ? 401 : 403, (await f.Call(route, routeValue: id, principal: new ClaimsPrincipal())).Status);
            Assert.Equal(403, (await f.Call(route, routeValue: id, principal: LifecyclePrincipal("Mobile"))).Status);
            Assert.Equal(400, (await f.Call(route, routeValue: id, principal: HistoryViewer(), https: false)).Status);
            Assert.Equal(404, (await f.Call(route, routeValue: id, principal: HistoryViewer("branch"))).Status);
            Assert.Equal(404, (await f.Call(route, routeValue: Guid.NewGuid().ToString("D"), principal: HistoryViewer())).Status);
        }
        [Theory]
        [InlineData("limit=0")]
        [InlineData("limit=21")]
        [InlineData("limit=1&limit=2")]
        [InlineData("cursor=")]
        [InlineData("cursor=bad")]
        [InlineData("pin=PRIVATE")]
        [InlineData("branchId=OTHER")]
        public async Task Table_change_history_rejects_private_or_invalid_query(string query)
        {
            await using var f = await Fixture.CreateAsync(); var id = await TableChangeHistorySetup(f, false, count: 0);
            Assert.Equal(400, (await f.Call(ChangeHistoryRoute(false), routeValue: id, query: "?" + query, principal: HistoryViewer())).Status);
        }
        [Theory]
        [InlineData("Scope")]
        [InlineData("Limit")]
        [InlineData("Cookie")]
        [InlineData("High")]
        [InlineData("Before")]
        [InlineData("Anchor")]
        [InlineData("Extra")]
        public async Task Table_change_history_cursors_bind_subject_limit_schema_high_water_and_real_anchor(string field)
        {
            await using var f = await Fixture.CreateAsync(); var id = await TableChangeHistorySetup(f, false, count: 2);
            var page = await f.Call(ChangeHistoryRoute(false), routeValue: id, query: "?limit=1", principal: HistoryViewer()); Assert.Equal(200, page.Status);
            var changed = ChangeNoticeHistoryCursor(page.Body.GetProperty("nextCursor").GetString()!, n => { if (field is "Scope" or "Anchor" or "Extra") n[field] = "OTHER"; else n[field] = 99999; });
            Assert.Equal(400, (await f.Call(ChangeHistoryRoute(false), routeValue: id, query: "?limit=1&cursor=" + changed, principal: HistoryViewer())).Status);
        }
        [Theory]
        [InlineData("command")]
        [InlineData("receipt")]
        [InlineData("audit")]
        [InlineData("outbox")]
        [InlineData("event")]
        [InlineData("document")]
        [InlineData("missing-document")]
        [InlineData("orphan")]
        [InlineData("boundary")]
        [InlineData("selection")]
        [InlineData("blank-metadata")]
        [InlineData("receipt-only-relation")]
        public async Task Table_change_history_fails_closed_for_corrupt_selected_and_lookahead_original_proof(string fault)
        {
            await using var f = await Fixture.CreateAsync(); var id = await TableChangeHistorySetup(f, true, count: 2);
            if (fault == "command") await f.Execute("UPDATE change_table_requests SET request_json=json_set(request_json,'$.Reason','PRIVATE') WHERE request_id='HISTORY-MOVE-0';");
            if (fault == "receipt") await f.Execute("UPDATE command_receipts SET employee_id='PRIVATE' WHERE request_id='HISTORY-MOVE-0';");
            if (fault == "audit") await f.Execute("DELETE FROM table_session_audit WHERE request_id='HISTORY-MOVE-0' AND action='ChangeTable';");
            if (fault == "outbox") await f.Execute("DELETE FROM cloud_sync_outbox WHERE request_id='HISTORY-MOVE-0' AND action='ChangeTable';");
            if (fault == "event") await f.Execute("DROP TRIGGER transfer_notice_event_no_update; UPDATE transfer_notice_events SET event_json=json_set(event_json,'$.Context.Reason','PRIVATE') WHERE request_id='HISTORY-MOVE-0';");
            if (fault == "document") await f.Execute("DROP TRIGGER transfer_notice_snapshot_no_update; UPDATE transfer_notice_outbox SET content_sha256=printf('%064d',1) WHERE transfer_event_id=(SELECT transfer_event_id FROM transfer_notice_events WHERE request_id='HISTORY-MOVE-0');");
            if (fault == "missing-document") await f.Execute("DROP TRIGGER transfer_notice_snapshot_no_delete; DELETE FROM transfer_notice_outbox WHERE transfer_event_id=(SELECT transfer_event_id FROM transfer_notice_events WHERE request_id='HISTORY-MOVE-0') AND target_station_id IS NULL;");
            if (fault == "orphan") await f.Execute("PRAGMA foreign_keys=OFF; DELETE FROM change_table_requests WHERE request_id='HISTORY-MOVE-0';");
            if (fault == "boundary") await f.Execute("UPDATE change_table_requests SET request_json=json_set(request_json,'$.ExpectedVersion',3) WHERE request_id='HISTORY-MOVE-0';");
            if (fault == "selection") await f.Execute("UPDATE change_table_requests SET request_json=json_set(request_json,'$.NotificationSelections',json('[]')) WHERE request_id='HISTORY-MOVE-0';");
            if (fault == "blank-metadata") await f.Execute("UPDATE change_table_requests SET request_json=json_set(request_json,'$.Metadata.DeviceId','') WHERE request_id='HISTORY-MOVE-0';");
            if (fault == "receipt-only-relation") await f.Execute("PRAGMA foreign_keys=OFF; DROP TRIGGER transfer_notice_snapshot_no_delete; DROP TRIGGER transfer_notice_event_no_delete; DELETE FROM transfer_notice_outbox WHERE transfer_event_id=(SELECT transfer_event_id FROM transfer_notice_events WHERE request_id='HISTORY-MOVE-0'); DELETE FROM transfer_notice_events WHERE request_id='HISTORY-MOVE-0'; DELETE FROM table_session_audit WHERE request_id='HISTORY-MOVE-0'; UPDATE change_table_requests SET request_json=json_set(request_json,'$.Metadata.TableSessionId.Value','OTHER') WHERE request_id='HISTORY-MOVE-0';");
            var before = await PrintHistoryFingerprint(f); var result = await f.Call(ChangeHistoryRoute(true), routeValue: id, query: "?limit=1", principal: HistoryViewer()); Assert.Equal(503, result.Status); Assert.DoesNotContain("PRIVATE", result.Body.GetRawText()); Assert.Equal(before, await PrintHistoryFingerprint(f));
        }
        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public async Task Table_change_history_rejects_corrupt_root_before_projecting_any_change(bool cancelled)
        {
            await using var f = await Fixture.CreateAsync(); var id = await TableChangeHistorySetup(f, cancelled);
            if (cancelled) await f.Execute("DROP TRIGGER cancel_bill_no_update; UPDATE cancel_bill_commands SET evidence_sha256='PRIVATE';");
            else await f.Execute("DELETE FROM table_session_audit WHERE action='CompletePayment';");
            Assert.Equal(503, (await f.Call(ChangeHistoryRoute(cancelled), routeValue: id, principal: HistoryViewer())).Status);
        }
        [Fact]
        public async Task Table_change_history_excludes_real_transfer_items_and_rejects_cross_kind_cursors()
        {
            await using var cash = await Fixture.CreateAsync(); var cashId = await CashTransferSetup(cash);
            var page = await cash.Call(ChangeHistoryRoute(false), routeValue: cashId, principal: HistoryViewer()); Assert.Equal(200, page.Status); Assert.Empty(page.Body.GetProperty("items").EnumerateArray());
            await using var c = await Fixture.CreateAsync(); var cancel = await CancelledTransferSetup(c);
            var other = await c.Call(ChangeHistoryRoute(true), routeValue: cancel.CommandRequestId, principal: HistoryViewer()); Assert.Equal(200, other.Status); Assert.Empty(other.Body.GetProperty("items").EnumerateArray());
            await using var a = await Fixture.CreateAsync(); var aId = await TableChangeHistorySetup(a, false, count: 2);
            await using var b = await Fixture.CreateAsync(); var bId = await TableChangeHistorySetup(b, true, count: 2);
            var first = await a.Call(ChangeHistoryRoute(false), routeValue: aId, query: "?limit=1", principal: HistoryViewer()); Assert.Equal(200, first.Status); var cursor = first.Body.GetProperty("nextCursor").GetString(); Assert.NotNull(cursor);
            Assert.Equal(400, (await b.Call(ChangeHistoryRoute(true), routeValue: bId, query: "?limit=1&cursor=" + cursor, principal: HistoryViewer())).Status);
            var lowest = ChangeNoticeHistoryCursor(cursor, n => { n["Before"] = 1; n["Anchor"] = "HISTORY-MOVE-0"; });
            Assert.Equal(400, (await a.Call(ChangeHistoryRoute(false), routeValue: aId, query: "?limit=1&cursor=" + lowest, principal: HistoryViewer())).Status);
        }
    }
}

using System.Security.Claims;
using Microsoft.Extensions.DependencyInjection;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private static string ChangeCopyRoute(bool cancelled, bool attempts = false) => "Get" + (cancelled ? "Cancelled" : "Cash") + "TableChange" + (attempts ? "CopyAttempts" : "Copies");
    private static async Task<(string Id, string Transfer, string Job, string Copy)> ChangeCopiesSetup(Fixture fixture, bool cancelled, int count = 1, int attempts = 0)
    {
        var s = await ChangePrintSetup(fixture, cancelled, 1, true); const string change = "HISTORY-MOVE-0";
        var clock = new RecoveryClock(); clock.Advance(DateTimeOffset.UtcNow - clock.GetUtcNow() + TimeSpan.FromMinutes(2));
        using var provider = RecoveryProvider(fixture, new RecoveryRenderer(), new RecoveryAdapter(after: (_, _, _) => throw new IOException("PRIVATE")), clock, "NOTICE-CASHIER");
        var store = new SqliteTableSessionCommandStore(fixture.Path); string copy = "MISSING";
        for (var i = 0; i < count; i++)
        {
            clock.Advance(TimeSpan.FromSeconds(1));
            var receipt = await store.WriteNoticeReprintAsync("BRANCH-01", new(Guid.NewGuid().ToString("D"), change, s.Job, "RECORDED-DEVICE", "RECORDED-EMPLOYEE", "Recorded copy reason\nInspected original", true, true, clock.GetUtcNow())); Assert.NotNull(receipt); if (i == 0) copy = receipt.ReprintPrintJobId;
        }
        if (attempts > 0)
        {
            clock.Advance(TimeSpan.FromSeconds(1)); await provider.GetRequiredService<PersistedTransferNoticeWorker>().ProcessNextAsync("NOTICE-CASHIER", "CHANGE-COPY-HISTORY", TimeSpan.FromMinutes(1));
            Assert.Equal("1", await fixture.Scalar($"SELECT COUNT(*) FROM transfer_notice_attempts WHERE print_job_id='{copy}';"));
            for (var i = 1; i < attempts; i++) await AppendCashCopyAttempt(fixture, copy, "COPY-ATTEMPT-" + i);
        }
        return (s.Id, change, s.Job, copy);
    }


    public sealed partial class TableChangeReadCases
    {
        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public async Task Table_change_copy_history_reads_original_audit_facts_and_source_identity_without_owner_permission_or_writes(bool cancelled)
        {
            await using var fixture = await Fixture.CreateAsync(); var s = await ChangeCopiesSetup(fixture, cancelled);
            var before = await PrintHistoryFingerprint(fixture); var result = await fixture.Call(ChangeCopyRoute(cancelled), routeValue: s.Id, changeRequestId: s.Transfer, printJobId: s.Job, principal: HistoryViewer("device"));
            Assert.Equal(200, result.Status); Assert.Equal("no-store", result.CacheControl); Assert.Equal("SESSION-1", result.Body.GetProperty("tableSessionId").GetString());
            var copy = Assert.Single(result.Body.GetProperty("items").EnumerateArray()); Assert.Equal(s.Copy, copy.GetProperty("reprintPrintJobId").GetString()); Assert.Equal("RECORDED-EMPLOYEE", copy.GetProperty("employeeId").GetString()); Assert.Equal("RECORDED-DEVICE", copy.GetProperty("deviceId").GetString()); Assert.Contains("Recorded copy reason", copy.GetProperty("reason").GetString()); Assert.True(copy.GetProperty("printerInspected").GetBoolean()); Assert.True(copy.GetProperty("duplicateRiskAccepted").GetBoolean()); Assert.Equal("DuplicateRiskAccepted", copy.GetProperty("resolution").GetString()); Assert.Equal("PrintQueued", copy.GetProperty("status").GetString());
            foreach (var hidden in new[] { "command\"", "receipt\"", "host", "payload", "lease", "pin", "previewToken" }) Assert.DoesNotContain(hidden, result.Body.GetRawText(), StringComparison.OrdinalIgnoreCase);
            Assert.Equal(before, await PrintHistoryFingerprint(fixture));
            Assert.Equal(200, (await fixture.Call("OpenBranchTable", Open("COPY-REUSE", "COPY-REPLACEMENT", cancelled ? "A02" : "A01"))).Status); await fixture.Execute("UPDATE order_lines SET display_name='PRIVATE-CURRENT'; UPDATE master_data_sellable_items SET display_name='PRIVATE-CATALOG';");
            var again = await fixture.Call(ChangeCopyRoute(cancelled), routeValue: s.Id, changeRequestId: s.Transfer, printJobId: s.Job, principal: HistoryViewer()); Assert.Equal(200, again.Status); Assert.Equal(result.Body.GetProperty("items").GetRawText(), again.Body.GetProperty("items").GetRawText());
            Assert.Equal(404, (await fixture.Call("GetTransferNoticeReprint", routeValue: copy.GetProperty("commandRequestId").GetString(), principal: HistoryViewer())).Status);
        }
        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public async Task Table_change_copy_history_pages_freeze_membership_and_copy_attempts_preserve_distinct_original_job(bool cancelled)
        {
            await using var fixture = await Fixture.CreateAsync(); var s = await ChangeCopiesSetup(fixture, cancelled, count: 3, attempts: 3);
            var before = await PrintHistoryFingerprint(fixture); var page = await fixture.Call(ChangeCopyRoute(cancelled), routeValue: s.Id, changeRequestId: s.Transfer, printJobId: s.Job, query: "?limit=1", principal: HistoryViewer()); var ids = new HashSet<string>();
            while (true)
            {
                Assert.Equal(200, page.Status); Assert.Equal(3, page.Body.GetProperty("totalCount").GetInt32()); var item = Assert.Single(page.Body.GetProperty("items").EnumerateArray()); Assert.True(ids.Add(item.GetProperty("reprintPrintJobId").GetString()!)); var cursor = page.Body.GetProperty("nextCursor").GetString(); if (cursor is null) break;
                page = await fixture.Call(ChangeCopyRoute(cancelled), routeValue: s.Id, changeRequestId: s.Transfer, printJobId: s.Job, query: "?limit=1&cursor=" + cursor, principal: HistoryViewer());
            }
            Assert.Equal(3, ids.Count); var history = await fixture.Call(ChangeCopyRoute(cancelled, true), routeValue: s.Id, changeRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Copy, query: "?limit=1", principal: HistoryViewer()); var attempts = new HashSet<string>();
            while (true)
            {
                Assert.Equal(200, history.Status); Assert.Equal(s.Job, history.Body.GetProperty("originalPrintJobId").GetString()); var p = history.Body.GetProperty("history"); Assert.Equal(s.Copy, p.GetProperty("printJobId").GetString()); Assert.Equal("SESSION-1", p.GetProperty("tableSessionId").GetString()); Assert.Equal("SESSION-1", history.Body.GetProperty("tableSessionId").GetString()); Assert.True(attempts.Add(Assert.Single(p.GetProperty("items").EnumerateArray()).GetProperty("printAttemptId").GetString()!)); var cursor = p.GetProperty("nextCursor").GetString(); if (cursor is null) break;
                history = await fixture.Call(ChangeCopyRoute(cancelled, true), routeValue: s.Id, changeRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Copy, query: "?limit=1&cursor=" + cursor, principal: HistoryViewer());
            }
            Assert.Equal(3, attempts.Count); Assert.Equal(before, await PrintHistoryFingerprint(fixture));
        }
        [Theory]
        [InlineData(false, "limit=0")]
        [InlineData(true, "limit=0")]
        [InlineData(false, "limit=51")]
        [InlineData(true, "limit=51")]
        [InlineData(false, "limit=1&limit=2")]
        [InlineData(true, "limit=1&limit=2")]
        [InlineData(false, "cursor=")]
        [InlineData(true, "cursor=")]
        [InlineData(false, "cursor=bad")]
        [InlineData(true, "cursor=bad")]
        [InlineData(false, "branchId=OTHER")]
        [InlineData(true, "branchId=OTHER")]
        [InlineData(false, "pin=PRIVATE")]
        [InlineData(true, "pin=PRIVATE")]
        public async Task Table_change_copy_history_rejects_invalid_or_private_query_parameters(bool cancelled, string query)
        {
            await using var fixture = await Fixture.CreateAsync(); var s = await ChangeCopiesSetup(fixture, cancelled);
            foreach (var route in new[] { ChangeCopyRoute(cancelled), ChangeCopyRoute(cancelled, true) }) Assert.Equal(400, (await fixture.Call(route, routeValue: s.Id, changeRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Copy, query: "?" + query, principal: HistoryViewer())).Status);
        }
        [Theory]
        [InlineData(false, "command")]
        [InlineData(true, "command")]
        [InlineData(false, "audit")]
        [InlineData(true, "audit")]
        [InlineData(false, "copy-document")]
        [InlineData(true, "copy-document")]
        [InlineData(false, "original")]
        [InlineData(true, "original")]
        [InlineData(false, "cash")]
        [InlineData(true, "cash")]
        [InlineData(false, "move")]
        [InlineData(true, "move")]
        public async Task Table_change_copy_history_fails_closed_for_corrupt_copy_parent_audit_and_immutable_documents(bool cancelled, string fault)
        {
            await using var fixture = await Fixture.CreateAsync(); var s = await ChangeCopiesSetup(fixture, cancelled);
            if (fault is "command" or "move") await fixture.Execute("DROP TRIGGER notice_reprint_no_update; UPDATE transfer_notice_reprints SET " + (fault == "command" ? "command_json=json_set(command_json,'$.Reason','PRIVATE')" : "move_request_id='PRIVATE'") + ";");
            if (fault == "audit") await fixture.Execute("DROP TRIGGER notice_reprint_audit_no_update; UPDATE transfer_notice_reprint_audit SET reason='PRIVATE';");
            if (fault == "copy-document") await fixture.Execute("DROP TRIGGER transfer_notice_snapshot_no_update; UPDATE transfer_notice_outbox SET content_sha256=printf('%064d',1) WHERE print_job_id LIKE 'notice-copy:%';");
            if (fault == "original") await fixture.Execute("DROP TRIGGER transfer_notice_snapshot_no_update; UPDATE transfer_notice_outbox SET content_sha256=printf('%064d',1) WHERE print_job_id NOT LIKE 'notice-copy:%';");
            if (fault == "cash") await fixture.Execute(cancelled ? "DELETE FROM table_session_audit WHERE action='CancelBill';" : "DELETE FROM table_session_audit WHERE action='CompletePayment';");
            var before = await PrintHistoryFingerprint(fixture);
            Assert.Equal(404, (await fixture.Call(ChangeCopyRoute(cancelled), routeValue: s.Id, changeRequestId: s.Transfer, printJobId: s.Job, principal: HistoryViewer("branch"))).Status);
            foreach (var route in new[] { ChangeCopyRoute(cancelled), ChangeCopyRoute(cancelled, true) }) { var result = await fixture.Call(route, routeValue: s.Id, changeRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Copy, principal: HistoryViewer()); Assert.Equal(503, result.Status); Assert.DoesNotContain("PRIVATE", result.Body.GetRawText()); }
            Assert.Equal(before, await PrintHistoryFingerprint(fixture));
        }
        [Theory]
        [InlineData(false, "Scope")]
        [InlineData(true, "Scope")]
        [InlineData(false, "Limit")]
        [InlineData(true, "Limit")]
        [InlineData(false, "Cookie")]
        [InlineData(true, "Cookie")]
        [InlineData(false, "High")]
        [InlineData(true, "High")]
        [InlineData(false, "Anchor")]
        [InlineData(true, "Anchor")]
        [InlineData(false, "Extra")]
        [InlineData(true, "Extra")]
        public async Task Table_change_copy_history_cursors_bind_cash_payment_transfer_original_job_schema_and_real_records(bool cancelled, string field)
        {
            await using var fixture = await Fixture.CreateAsync(); var s = await ChangeCopiesSetup(fixture, cancelled, count: 2);
            var page = await fixture.Call(ChangeCopyRoute(cancelled), routeValue: s.Id, changeRequestId: s.Transfer, printJobId: s.Job, query: "?limit=1", principal: HistoryViewer()); Assert.Equal(200, page.Status); var cursor = page.Body.GetProperty("nextCursor").GetString()!;
            var changed = ChangeNoticeHistoryCursor(cursor, node => { if (field is "Scope" or "Anchor" or "Extra") node[field] = "FOREIGN"; else node[field] = 99999; });
            Assert.Equal(400, (await fixture.Call(ChangeCopyRoute(cancelled), routeValue: s.Id, changeRequestId: s.Transfer, printJobId: s.Job, query: "?limit=1&cursor=" + changed, principal: HistoryViewer())).Status);
        }
        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public async Task Table_change_copy_history_requires_pc_https_and_distinguishes_empty_from_foreign_or_unrelated_data(bool cancelled)
        {
            await using var fixture = await Fixture.CreateAsync(); var s = await ChangeCopiesSetup(fixture, cancelled, count: 0);
            var empty = await fixture.Call(ChangeCopyRoute(cancelled), routeValue: s.Id, changeRequestId: s.Transfer, printJobId: s.Job, principal: HistoryViewer()); Assert.Equal(200, empty.Status); Assert.Empty(empty.Body.GetProperty("items").EnumerateArray());
            foreach (var route in new[] { ChangeCopyRoute(cancelled), ChangeCopyRoute(cancelled, true) })
            {
                Assert.Equal(cancelled ? 401 : 403, (await fixture.Call(route, routeValue: s.Id, changeRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Copy, principal: new ClaimsPrincipal())).Status);
                Assert.Equal(403, (await fixture.Call(route, routeValue: s.Id, changeRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Copy, principal: LifecyclePrincipal("Mobile"))).Status);
                Assert.Equal(400, (await fixture.Call(route, routeValue: s.Id, changeRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Copy, principal: HistoryViewer(), https: false)).Status);
                Assert.Equal(404, (await fixture.Call(route, routeValue: cancelled ? Guid.NewGuid().ToString("D") : "MISSING", changeRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Copy, principal: HistoryViewer())).Status);
                Assert.Equal(404, (await fixture.Call(route, routeValue: s.Id, changeRequestId: s.Transfer, printJobId: "FOREIGN", copyPrintJobId: s.Copy, principal: HistoryViewer())).Status);
            }
        }
        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public async Task Table_change_copy_history_checks_corrupt_lookahead_before_returning_partial_results(bool cancelled)
        {
            await using var fixture = await Fixture.CreateAsync(); var s = await ChangeCopiesSetup(fixture, cancelled, count: 2);
            await fixture.Execute("DROP TRIGGER notice_reprint_no_update; UPDATE transfer_notice_reprints SET reason='PRIVATE' WHERE rowid=(SELECT MIN(rowid) FROM transfer_notice_reprints);");
            Assert.Equal(503, (await fixture.Call(ChangeCopyRoute(cancelled), routeValue: s.Id, changeRequestId: s.Transfer, printJobId: s.Job, query: "?limit=1", principal: HistoryViewer())).Status);
        }
        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public async Task Table_change_copy_history_excludes_appends_from_old_pages_until_explicit_refresh(bool cancelled)
        {
            await using var fixture = await Fixture.CreateAsync(); var s = await ChangeCopiesSetup(fixture, cancelled, count: 2);
            var first = await fixture.Call(ChangeCopyRoute(cancelled), routeValue: s.Id, changeRequestId: s.Transfer, printJobId: s.Job, query: "?limit=1", principal: HistoryViewer()); Assert.Equal(200, first.Status);
            var cursor = first.Body.GetProperty("nextCursor").GetString()!;
            var added = await new SqliteTableSessionCommandStore(fixture.Path).WriteNoticeReprintAsync("BRANCH-01", new(Guid.NewGuid().ToString("D"), s.Transfer, s.Job, "LATER-DEVICE", "LATER-EMPLOYEE", "Added later", true, true, DateTimeOffset.UtcNow)); Assert.NotNull(added);
            var before = await PrintHistoryFingerprint(fixture);
            var next = await fixture.Call(ChangeCopyRoute(cancelled), routeValue: s.Id, changeRequestId: s.Transfer, printJobId: s.Job, query: "?limit=1&cursor=" + cursor, principal: HistoryViewer()); Assert.Equal(200, next.Status); Assert.Equal(2, next.Body.GetProperty("totalCount").GetInt32()); Assert.Null(next.Body.GetProperty("nextCursor").GetString()); Assert.DoesNotContain(added.ReprintPrintJobId, next.Body.GetRawText());
            var refreshed = await fixture.Call(ChangeCopyRoute(cancelled), routeValue: s.Id, changeRequestId: s.Transfer, printJobId: s.Job, principal: HistoryViewer()); Assert.Equal(3, refreshed.Body.GetProperty("totalCount").GetInt32()); Assert.Contains(added.ReprintPrintJobId, refreshed.Body.GetRawText()); Assert.Equal(before, await PrintHistoryFingerprint(fixture));
        }
        [Theory]
        [InlineData(false, "Scope")]
        [InlineData(true, "Scope")]
        [InlineData(false, "Limit")]
        [InlineData(true, "Limit")]
        [InlineData(false, "Cookie")]
        [InlineData(true, "Cookie")]
        [InlineData(false, "Before")]
        [InlineData(true, "Before")]
        public async Task Table_change_copy_history_attempt_cursors_cannot_cross_cash_original_copy_or_schema(bool cancelled, string field)
        {
            await using var fixture = await Fixture.CreateAsync(); var s = await ChangeCopiesSetup(fixture, cancelled, attempts: 3);
            var page = await fixture.Call(ChangeCopyRoute(cancelled, true), routeValue: s.Id, changeRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Copy, query: "?limit=1", principal: HistoryViewer()); Assert.Equal(200, page.Status);
            var changed = ChangeNoticeHistoryCursor(page.Body.GetProperty("history").GetProperty("nextCursor").GetString()!, node => { if (field == "Scope") node[field] = "FOREIGN"; else node[field] = 99999; });
            Assert.Equal(400, (await fixture.Call(ChangeCopyRoute(cancelled, true), routeValue: s.Id, changeRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Copy, query: "?limit=1&cursor=" + changed, principal: HistoryViewer())).Status);
            Assert.Equal(404, (await fixture.Call(ChangeCopyRoute(cancelled, true), routeValue: s.Id, changeRequestId: s.Transfer, printJobId: s.Copy, copyPrintJobId: s.Copy, principal: HistoryViewer())).Status);
        }
        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public async Task Table_change_copy_history_validates_attempt_lookahead_and_detached_audits(bool cancelled)
        {
            await using var fixture = await Fixture.CreateAsync(); var s = await ChangeCopiesSetup(fixture, cancelled, attempts: 3);
            await fixture.Execute("DROP TRIGGER transfer_notice_attempt_identity; DROP TRIGGER transfer_notice_attempt_terminal; UPDATE transfer_notice_attempts SET started_at='2099-01-01T00:00:00Z' WHERE attempt_id='COPY-ATTEMPT-1';");
            Assert.Equal(503, (await fixture.Call(ChangeCopyRoute(cancelled, true), routeValue: s.Id, changeRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Copy, query: "?limit=1", principal: HistoryViewer())).Status);
            await using var orphan = await Fixture.CreateAsync(); var o = await ChangeCopiesSetup(orphan, cancelled);
            await orphan.Execute("PRAGMA foreign_keys=OFF; DROP TRIGGER notice_reprint_no_delete; DROP TRIGGER transfer_notice_snapshot_no_delete; DELETE FROM transfer_notice_outbox WHERE print_job_id LIKE 'notice-copy:%'; DELETE FROM transfer_notice_reprints;");
            foreach (var route in new[] { ChangeCopyRoute(cancelled), ChangeCopyRoute(cancelled, true) }) Assert.Equal(503, (await orphan.Call(route, routeValue: o.Id, changeRequestId: o.Transfer, printJobId: o.Job, copyPrintJobId: o.Copy, principal: HistoryViewer())).Status);
        }
        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public async Task Table_change_copy_history_rejects_original_as_copy_and_copy_as_original_parent(bool cancelled)
        {
            await using var f = await Fixture.CreateAsync(); var s = await ChangeCopiesSetup(f, cancelled); var before = await PrintHistoryFingerprint(f);
            Assert.Equal(404, (await f.Call(ChangeCopyRoute(cancelled, true), routeValue: s.Id, changeRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Job, principal: HistoryViewer())).Status);
            foreach (var route in new[] { ChangeCopyRoute(cancelled), ChangeCopyRoute(cancelled, true) })
                Assert.Equal(404, (await f.Call(route, routeValue: s.Id, changeRequestId: s.Transfer, printJobId: s.Copy, copyPrintJobId: s.Copy, principal: HistoryViewer())).Status);
            Assert.Equal(before, await PrintHistoryFingerprint(f));
        }
    }
}

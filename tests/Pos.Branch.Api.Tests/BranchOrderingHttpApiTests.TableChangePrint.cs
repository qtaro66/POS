using System.Security.Claims;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private static string ChangePrintRoute(bool cancelled, bool attempts = false) => "Get" + (cancelled ? "Cancelled" : "Cash") + "TableChange" + (attempts ? "Attempts" : "Print");
    private static async Task<(string Id, string Job)> ChangePrintSetup(Fixture f, bool cancelled, int attempts = 0, bool unknown = false)
    {
        var id = await TableChangeHistorySetup(f, cancelled); var job = (await f.Scalar("SELECT print_job_id FROM transfer_notice_outbox WHERE target_station_id IS NULL LIMIT 1;"))!;
        if (attempts > 0)
        {
            await SeedRecoveryCashier(f); var clock = new RecoveryClock(); clock.Advance(DateTimeOffset.UtcNow - clock.GetUtcNow() + TimeSpan.FromMinutes(1));
            using var provider = RecoveryProvider(f, new RecoveryRenderer(), unknown ? new RecoveryAdapter(after: (_, _, _) => throw new IOException("PRIVATE")) : new RecoveryAdapter(before: (_, _, _) => throw new IOException("PRIVATE")), clock, "NOTICE-CASHIER");
            await provider.GetRequiredService<PersistedTransferNoticeWorker>().ProcessNextAsync("NOTICE-CASHIER", "CHANGE-PRINT-WORKER", TimeSpan.FromMinutes(1));
            for (var i = 1; i < attempts; i++) await AppendCashCopyAttempt(f, job, "CHANGE-ATTEMPT-" + i);
        }
        return (id, job);
    }

    public sealed partial class TableChangeReadCases
    {
        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public async Task Table_change_print_reads_real_root_original_jobs_and_empty_attempts_without_privilege_or_writes(bool cancelled)
        {
            await using var f = await Fixture.CreateAsync(); var s = await ChangePrintSetup(f, cancelled); await CancelBillPermission(f, 4, false); var before = await PrintHistoryFingerprint(f);
            var result = await f.Call(ChangePrintRoute(cancelled), routeValue: s.Id, changeRequestId: "HISTORY-MOVE-0", principal: HistoryViewer("device")); Assert.Equal(200, result.Status); Assert.Equal("no-store", result.CacheControl);
            Assert.Equal(cancelled ? "CancelledBill" : "CashSale", result.Body.GetProperty("subjectKind").GetString()); Assert.Equal(s.Id, result.Body.GetProperty("subjectRequestId").GetString());
            Assert.Equal(2, result.Body.GetProperty("jobs").GetArrayLength()); foreach (var job in result.Body.GetProperty("jobs").EnumerateArray()) { Assert.Equal("PrintQueued", job.GetProperty("status").GetString()); Assert.Equal(0, job.GetProperty("attemptCount").GetInt32()); Assert.Equal("SESSION-1", job.GetProperty("tableSessionId").GetString()); }
            var page = await f.Call(ChangePrintRoute(cancelled, true), routeValue: s.Id, changeRequestId: "HISTORY-MOVE-0", printJobId: s.Job, principal: HistoryViewer()); Assert.Equal(200, page.Status); Assert.Equal(0, page.Body.GetProperty("history").GetProperty("totalCount").GetInt32());
            foreach (var hidden in new[] { "payload", "lease", "host", "printerId", "pin", "previewToken", "employeeId" }) Assert.DoesNotContain(hidden, result.Body.GetRawText());
            Assert.Equal(before, await PrintHistoryFingerprint(f));
            await f.Execute("UPDATE order_lines SET display_name='PRIVATE-CURRENT'; UPDATE master_data_sellable_items SET display_name='PRIVATE-CATALOG';");
            var again = await f.Call(ChangePrintRoute(cancelled), routeValue: s.Id, changeRequestId: "HISTORY-MOVE-0", principal: HistoryViewer()); Assert.Equal(200, again.Status); Assert.Equal(result.Body.GetProperty("jobs").GetRawText(), again.Body.GetProperty("jobs").GetRawText());
        }
        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public async Task Table_change_print_unknown_is_observation_and_copy_jobs_never_join_originals(bool cancelled)
        {
            await using var f = await Fixture.CreateAsync(); var s = await ChangePrintSetup(f, cancelled, 1, true);
            var copy = await new SqliteTableSessionCommandStore(f.Path).WriteNoticeReprintAsync("BRANCH-01", new(Guid.NewGuid().ToString("D"), "HISTORY-MOVE-0", s.Job, "RECORDED-D", "RECORDED-E", "Inspected original", true, true, DateTimeOffset.UtcNow.AddMinutes(2))); Assert.NotNull(copy);
            var before = await PrintHistoryFingerprint(f); var result = await f.Call(ChangePrintRoute(cancelled), routeValue: s.Id, changeRequestId: "HISTORY-MOVE-0", principal: HistoryViewer()); Assert.Equal(200, result.Status);
            var original = result.Body.GetProperty("jobs").EnumerateArray().Single(j => j.GetProperty("printJobId").GetString() == s.Job); Assert.Equal("Unknown", original.GetProperty("status").GetString()); Assert.False(original.GetProperty("latestAttempt").GetProperty("automaticRetryAllowed").GetBoolean()); Assert.Equal(2, result.Body.GetProperty("jobs").GetArrayLength());
            Assert.Equal(404, (await f.Call(ChangePrintRoute(cancelled, true), routeValue: s.Id, changeRequestId: "HISTORY-MOVE-0", printJobId: copy.ReprintPrintJobId, principal: HistoryViewer())).Status); Assert.Equal(before, await PrintHistoryFingerprint(f));
        }
        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public async Task Table_change_attempts_pin_scope_and_high_water_across_appends(bool cancelled)
        {
            await using var f = await Fixture.CreateAsync(); var s = await ChangePrintSetup(f, cancelled, 3); var ids = new HashSet<string>();
            var page = await f.Call(ChangePrintRoute(cancelled, true), routeValue: s.Id, changeRequestId: "HISTORY-MOVE-0", printJobId: s.Job, query: "?limit=1", principal: HistoryViewer()); Assert.Equal(200, page.Status);
            var firstCursor = page.Body.GetProperty("history").GetProperty("nextCursor").GetString()!; await AppendCashCopyAttempt(f, s.Job, "APPENDED-CHANGE-ATTEMPT");
            while (true)
            {
                Assert.Equal(200, page.Status); Assert.Equal("no-store", page.CacheControl); var h = page.Body.GetProperty("history"); Assert.Equal(3, h.GetProperty("totalCount").GetInt32()); Assert.True(ids.Add(Assert.Single(h.GetProperty("items").EnumerateArray()).GetProperty("printAttemptId").GetString()!));
                var cursor = h.GetProperty("nextCursor").GetString(); if (cursor is null) break;
                page = await f.Call(ChangePrintRoute(cancelled, true), routeValue: s.Id, changeRequestId: "HISTORY-MOVE-0", printJobId: s.Job, query: HistoryQuery(cursor), principal: HistoryViewer("device"));
            }
            Assert.Equal(3, ids.Count); Assert.DoesNotContain("APPENDED-CHANGE-ATTEMPT", ids);
            foreach (var query in new[] { HistoryQuery(firstCursor, 2), HistoryQuery(ChangeNoticeHistoryCursor(firstCursor, v => v["Scope"] = "FOREIGN")), HistoryQuery(ChangeNoticeHistoryCursor(firstCursor, v => v["Before"] = 999999)), "?limit=1&cursor=bad" })
                Assert.Equal(400, (await f.Call(ChangePrintRoute(cancelled, true), routeValue: s.Id, changeRequestId: "HISTORY-MOVE-0", printJobId: s.Job, query: query, principal: HistoryViewer())).Status);
        }
        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public async Task Table_change_print_enforces_branch_pc_https_and_related_job_membership(bool cancelled)
        {
            await using var f = await Fixture.CreateAsync(); var s = await ChangePrintSetup(f, cancelled);
            foreach (var attempts in new[] { false, true })
            {
                var route = ChangePrintRoute(cancelled, attempts);
                Assert.Equal(cancelled ? 401 : 403, (await f.Call(route, routeValue: s.Id, changeRequestId: "HISTORY-MOVE-0", printJobId: s.Job, principal: new ClaimsPrincipal())).Status);
                Assert.Equal(403, (await f.Call(route, routeValue: s.Id, changeRequestId: "HISTORY-MOVE-0", printJobId: s.Job, principal: LifecyclePrincipal("Mobile"))).Status);
                Assert.Equal(400, (await f.Call(route, routeValue: s.Id, changeRequestId: "HISTORY-MOVE-0", printJobId: s.Job, principal: HistoryViewer(), https: false)).Status);
                Assert.Equal(404, (await f.Call(route, routeValue: s.Id, changeRequestId: "HISTORY-MOVE-0", printJobId: s.Job, principal: HistoryViewer("branch"))).Status);
                Assert.Equal(404, (await f.Call(route, routeValue: s.Id, changeRequestId: "UNRELATED", printJobId: s.Job, principal: HistoryViewer())).Status);
            }
            Assert.Equal(404, (await f.Call(ChangePrintRoute(cancelled, true), routeValue: s.Id, changeRequestId: "HISTORY-MOVE-0", printJobId: "UNRELATED", principal: HistoryViewer())).Status);
            foreach (var query in new[] { "limit=0", "limit=51", "limit=1&limit=2", "cursor=", "pin=PRIVATE", "branchId=OTHER" })
            {
                Assert.Equal(400, (await f.Call(ChangePrintRoute(cancelled), routeValue: s.Id, changeRequestId: "HISTORY-MOVE-0", query: "?" + query, principal: HistoryViewer())).Status);
                Assert.Equal(400, (await f.Call(ChangePrintRoute(cancelled, true), routeValue: s.Id, changeRequestId: "HISTORY-MOVE-0", printJobId: s.Job, query: "?" + query, principal: HistoryViewer())).Status);
            }
        }
        [Theory]
        [InlineData(false, "root")]
        [InlineData(true, "root")]
        [InlineData(false, "event")]
        [InlineData(true, "event")]
        [InlineData(false, "document")]
        [InlineData(true, "document")]
        [InlineData(false, "missing")]
        [InlineData(true, "missing")]
        [InlineData(false, "audit")]
        [InlineData(true, "audit")]
        [InlineData(false, "status")]
        [InlineData(true, "status")]
        [InlineData(false, "attempt")]
        [InlineData(true, "attempt")]
        [InlineData(false, "lookahead")]
        [InlineData(true, "lookahead")]
        public async Task Table_change_print_reproves_captured_root_command_event_documents_and_selected_attempts(bool cancelled, string fault)
        {
            await using var f = await Fixture.CreateAsync(); var s = await ChangePrintSetup(f, cancelled, fault is "attempt" or "lookahead" ? 3 : 0);
            if (fault == "root") await f.Execute(cancelled ? "DELETE FROM table_session_audit WHERE action='CancelBill';" : "DELETE FROM table_session_audit WHERE action='CompletePayment';");
            if (fault == "event") await f.Execute("DROP TRIGGER transfer_notice_event_no_update; UPDATE transfer_notice_events SET event_json=json_set(event_json,'$.Context.Reason','PRIVATE');");
            if (fault == "document") await f.Execute("DROP TRIGGER transfer_notice_snapshot_no_update; UPDATE transfer_notice_outbox SET content_sha256=printf('%064d',1);");
            if (fault == "missing") await f.Execute("DROP TRIGGER transfer_notice_snapshot_no_delete; DELETE FROM transfer_notice_outbox;");
            if (fault == "audit") await f.Execute("DELETE FROM table_session_audit WHERE action='ChangeTable';");
            if (fault == "status") await f.Execute("PRAGMA ignore_check_constraints=ON; UPDATE transfer_notice_outbox SET status='PRIVATE';");
            if (fault is "attempt" or "lookahead") await f.Execute("DROP TRIGGER transfer_notice_attempt_terminal; UPDATE transfer_notice_attempts SET finished_at='PRIVATE' WHERE rowid=(SELECT " + (fault == "attempt" ? "MAX" : "MIN") + "(rowid) FROM transfer_notice_attempts);");
            var before = await PrintHistoryFingerprint(f);
            var result = await f.Call(ChangePrintRoute(cancelled, true), routeValue: s.Id, changeRequestId: "HISTORY-MOVE-0", printJobId: s.Job, query: "?limit=2", principal: HistoryViewer()); Assert.Equal(503, result.Status); Assert.Equal("no-store", result.CacheControl); Assert.DoesNotContain("PRIVATE", result.Body.GetRawText()); Assert.Equal(before, await PrintHistoryFingerprint(f));
        }
    }
}

using System.Security.Claims;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private const string CashTransferPrint = "GetCashTransferPrintEvidence", CashTransferAttempts = "GetCashTransferPrintAttempts";
    private static async Task<(string Cash, string Transfer, string Job)> CashTransferPrintSetup(Fixture fixture, bool incoming = false, bool attempts = false)
    {
        var cash = await CashTransferSetup(fixture, incoming);
        var transfer = (await fixture.Scalar("SELECT request_id FROM transfer_items_commands LIMIT 1;"))!;
        var job = (await fixture.Scalar("SELECT print_job_id FROM transfer_notice_outbox WHERE target_station_id IS NULL LIMIT 1;"))!;
        if (attempts)
        {
            await SeedRecoveryCashier(fixture);
            var clock = new RecoveryClock(); clock.Advance(DateTimeOffset.UtcNow - clock.GetUtcNow() + TimeSpan.FromMinutes(1));
            using var provider = RecoveryProvider(fixture, new RecoveryRenderer(), new RecoveryAdapter(before: (_, _, _) => throw new IOException("PRIVATE-DIAGNOSTIC")), clock, "NOTICE-CASHIER");
            await provider.GetRequiredService<PersistedTransferNoticeWorker>().ProcessNextAsync("NOTICE-CASHIER", "CASH-HISTORY-WORKER", TimeSpan.FromMinutes(1));
            Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_attempts;"));
            await AppendNoticeHistory(fixture, "CASH-NOTICE-HISTORY-2"); await AppendNoticeHistory(fixture, "CASH-NOTICE-HISTORY-3");
        }
        return (cash, transfer, job);
    }


    public sealed partial class CashReadCases
    {
        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public async Task Cash_transfer_print_preserves_original_subject_jobs_without_owner_permission_or_writes(bool incoming)
        {
            await using var fixture = await Fixture.CreateAsync(); var s = await CashTransferPrintSetup(fixture, incoming);
            var before = await PrintHistoryFingerprint(fixture);
            var result = await fixture.Call(CashTransferPrint, routeValue: s.Cash, commandRequestId: s.Transfer, principal: HistoryViewer("device"));
            Assert.Equal(200, result.Status); Assert.Equal("no-store", result.CacheControl);
            Assert.Equal(incoming ? "SESSION-2" : "SESSION-1", result.Body.GetProperty("tableSessionId").GetString());
            Assert.Equal(2, result.Body.GetProperty("jobs").GetArrayLength());
            foreach (var job in result.Body.GetProperty("jobs").EnumerateArray()) { Assert.Equal("SESSION-1", job.GetProperty("tableSessionId").GetString()); Assert.Equal("PrintQueued", job.GetProperty("status").GetString()); Assert.Equal(0, job.GetProperty("attemptCount").GetInt32()); }
            foreach (var hidden in new[] { "payload", "lease", "printerId", "host", "previewToken", "employeeId" }) Assert.DoesNotContain(hidden, result.Body.GetRawText());
            Assert.Equal(before, await PrintHistoryFingerprint(fixture));
            Assert.Equal(200, (await fixture.Call("OpenBranchTable", Open("REUSE-NOTICE", "NEW-NOTICE-SESSION", incoming ? "A02" : "A01"))).Status);
            await fixture.Execute("UPDATE order_lines SET display_name='PRIVATE-CURRENT'; UPDATE master_data_sellable_items SET display_name='PRIVATE-CATALOG';");
            var again = await fixture.Call(CashTransferPrint, routeValue: s.Cash, commandRequestId: s.Transfer, principal: HistoryViewer()); Assert.Equal(200, again.Status); Assert.Equal(result.Body.GetProperty("jobs").GetRawText(), again.Body.GetProperty("jobs").GetRawText());
        }
        [Fact]
        public async Task Cash_transfer_print_attempts_page_recorded_history_in_original_source_session_even_for_incoming_cash()
        {
            await using var fixture = await Fixture.CreateAsync(); var s = await CashTransferPrintSetup(fixture, true, true);
            var page = await fixture.Call(CashTransferAttempts, routeValue: s.Cash, commandRequestId: s.Transfer, printJobId: s.Job, query: "?limit=1", principal: HistoryViewer()); var ids = new HashSet<string>();
            await AppendNoticeHistory(fixture, "CASH-NOTICE-ADDED-LATER");
            while (true)
            {
                Assert.Equal(200, page.Status); Assert.Equal("no-store", page.CacheControl); var history = page.Body.GetProperty("history"); Assert.Equal("SESSION-2", page.Body.GetProperty("tableSessionId").GetString()); Assert.Equal("SESSION-1", history.GetProperty("tableSessionId").GetString()); Assert.Equal(3, history.GetProperty("totalCount").GetInt32());
                var item = Assert.Single(history.GetProperty("items").EnumerateArray()); Assert.True(ids.Add(item.GetProperty("printAttemptId").GetString()!)); Assert.Equal("Failed", item.GetProperty("status").GetString()); Assert.DoesNotContain("PRIVATE", page.Body.GetRawText());
                var cursor = history.GetProperty("nextCursor").GetString(); if (cursor is null) break;
                page = await fixture.Call(CashTransferAttempts, routeValue: s.Cash, commandRequestId: s.Transfer, printJobId: s.Job, query: "?limit=1&cursor=" + cursor, principal: HistoryViewer("device"));
            }
            Assert.Equal(3, ids.Count);
        }
        [Theory]
        [InlineData("cash")]
        [InlineData("transfer")]
        [InlineData("event")]
        [InlineData("job")]
        [InlineData("missing-job")]
        [InlineData("job-id")]
        [InlineData("audit")]
        [InlineData("line")]
        public async Task Cash_transfer_print_fails_closed_on_unproven_roots_and_notice_documents(string fault)
        {
            await using var fixture = await Fixture.CreateAsync(); var s = await CashTransferPrintSetup(fixture);
            if (fault == "cash") await fixture.Execute("DELETE FROM table_session_audit WHERE action='CompletePayment';");
            if (fault == "transfer") await fixture.Execute("DROP TRIGGER transfer_items_command_no_update; UPDATE transfer_items_commands SET request_json=json_set(request_json,'$.Reason','PRIVATE');");
            if (fault == "event") await fixture.Execute("DROP TRIGGER transfer_notice_event_no_update; UPDATE transfer_notice_events SET event_json=json_set(event_json,'$.Context.Reason','PRIVATE');");
            if (fault == "job") await fixture.Execute("DROP TRIGGER transfer_notice_snapshot_no_update; UPDATE transfer_notice_outbox SET content_sha256=printf('%064d',1);");
            if (fault == "job-id") await fixture.Execute("DROP TRIGGER transfer_notice_snapshot_no_update; UPDATE transfer_notice_outbox SET print_job_id='bad'||char(10)||'job' WHERE target_station_id IS NULL;");
            if (fault == "missing-job") await fixture.Execute("DROP TRIGGER transfer_notice_snapshot_no_delete; DELETE FROM transfer_notice_outbox;");
            if (fault == "audit") await fixture.Execute("DELETE FROM table_session_audit WHERE action='TransferItems';");
            if (fault == "line") await fixture.Execute("DROP TRIGGER transfer_items_line_no_update; UPDATE transfer_items_lines SET original_snapshot_json=json_set(original_snapshot_json,'$.Comment','PRIVATE');");
            var before = await PrintHistoryFingerprint(fixture);
            Assert.Equal(404, (await fixture.Call(CashTransferPrint, routeValue: s.Cash, commandRequestId: s.Transfer, principal: HistoryViewer("branch"))).Status);
            var result = await fixture.Call(CashTransferPrint, routeValue: s.Cash, commandRequestId: s.Transfer, principal: HistoryViewer()); Assert.Equal(503, result.Status); Assert.Equal(JsonValueKind.Undefined, result.Body.ValueKind); Assert.Equal(before, await PrintHistoryFingerprint(fixture));
        }
        [Theory]
        [InlineData("limit=0")]
        [InlineData("limit=51")]
        [InlineData("limit=1&limit=2")]
        [InlineData("cursor=")]
        [InlineData("cursor=bad")]
        [InlineData("pin=PRIVATE")]
        [InlineData("branchId=OTHER")]
        public async Task Cash_transfer_print_rejects_private_unknown_and_unbounded_queries(string query)
        {
            await using var fixture = await Fixture.CreateAsync(); var s = await CashTransferPrintSetup(fixture);
            Assert.Equal(400, (await fixture.Call(CashTransferAttempts, routeValue: s.Cash, commandRequestId: s.Transfer, printJobId: s.Job, query: "?" + query, principal: HistoryViewer())).Status);
            Assert.Equal(400, (await fixture.Call(CashTransferPrint, routeValue: s.Cash, commandRequestId: s.Transfer, query: "?" + query, principal: HistoryViewer())).Status);
        }
        [Fact]
        public async Task Cash_transfer_print_requires_pc_https_and_excludes_missing_foreign_or_unrelated_subjects()
        {
            await using var fixture = await Fixture.CreateAsync(); var s = await CashTransferPrintSetup(fixture);
            foreach (var route in new[] { CashTransferPrint, CashTransferAttempts })
            {
                Assert.Equal(403, (await fixture.Call(route, routeValue: s.Cash, commandRequestId: s.Transfer, printJobId: s.Job, principal: new ClaimsPrincipal())).Status);
                Assert.Equal(403, (await fixture.Call(route, routeValue: s.Cash, commandRequestId: s.Transfer, printJobId: s.Job, principal: LifecyclePrincipal("Mobile"))).Status);
                Assert.Equal(400, (await fixture.Call(route, routeValue: s.Cash, commandRequestId: s.Transfer, printJobId: s.Job, https: false, principal: HistoryViewer())).Status);
                Assert.Equal(404, (await fixture.Call(route, routeValue: "MISSING", commandRequestId: s.Transfer, printJobId: s.Job, principal: HistoryViewer())).Status);
                Assert.Equal(404, (await fixture.Call(route, routeValue: s.Cash, commandRequestId: Guid.NewGuid().ToString("D"), printJobId: s.Job, principal: HistoryViewer())).Status);
            }
            Assert.Equal(404, (await fixture.Call(CashTransferAttempts, routeValue: s.Cash, commandRequestId: s.Transfer, printJobId: "UNRELATED", principal: HistoryViewer())).Status);
        }
        [Theory]
        [InlineData("Scope")]
        [InlineData("Limit")]
        [InlineData("Cookie")]
        [InlineData("Before")]
        [InlineData("High")]
        [InlineData("Extra")]
        public async Task Cash_transfer_print_attempts_bind_cursor_to_cash_transfer_job_and_schema(string field)
        {
            await using var fixture = await Fixture.CreateAsync(); var s = await CashTransferPrintSetup(fixture, attempts: true);
            var page = await fixture.Call(CashTransferAttempts, routeValue: s.Cash, commandRequestId: s.Transfer, printJobId: s.Job, query: "?limit=1", principal: HistoryViewer()); Assert.Equal(200, page.Status);
            var cursor = page.Body.GetProperty("history").GetProperty("nextCursor").GetString()!;
            var bad = ChangeNoticeHistoryCursor(cursor, node => { if (field is "Scope" or "Extra") node[field] = "FOREIGN"; else node[field] = 99999; });
            Assert.Equal(400, (await fixture.Call(CashTransferAttempts, routeValue: s.Cash, commandRequestId: s.Transfer, printJobId: s.Job, query: "?limit=1&cursor=" + bad, principal: HistoryViewer())).Status);
        }
        [Fact]
        public async Task Cash_transfer_print_attempts_validate_lookahead_before_returning_partial_history()
        {
            await using var fixture = await Fixture.CreateAsync(); var s = await CashTransferPrintSetup(fixture, attempts: true);
            await fixture.Execute("DROP TRIGGER transfer_notice_attempt_identity; DROP TRIGGER transfer_notice_attempt_terminal; UPDATE transfer_notice_attempts SET started_at='2099-01-01T00:00:00Z' WHERE rowid=(SELECT MIN(rowid)+1 FROM transfer_notice_attempts);");
            var before = await PrintHistoryFingerprint(fixture); var result = await fixture.Call(CashTransferAttempts, routeValue: s.Cash, commandRequestId: s.Transfer, printJobId: s.Job, query: "?limit=1", principal: HistoryViewer()); Assert.Equal(503, result.Status); Assert.Equal(before, await PrintHistoryFingerprint(fixture));
        }
    }
}

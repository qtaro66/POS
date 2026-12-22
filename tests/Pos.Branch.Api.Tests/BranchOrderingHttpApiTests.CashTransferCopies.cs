using System.Security.Claims;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.DependencyInjection;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private const string CashCopies = "GetCashTransferCopies", CashCopyAttempts = "GetCashTransferCopyAttempts";
    private static async Task<(string Cash, string Transfer, string Job, string Copy)> CashCopiesSetup(Fixture fixture, bool incoming = false, int count = 1, int attempts = 0)
    {
        var s = await CashTransferPrintSetup(fixture, incoming); await SeedRecoveryCashier(fixture);
        var clock = new RecoveryClock(); clock.Advance(DateTimeOffset.UtcNow - clock.GetUtcNow() + TimeSpan.FromMinutes(1));
        using var provider = RecoveryProvider(fixture, new RecoveryRenderer(), new RecoveryAdapter(after: (_, _, _) => throw new IOException("PRIVATE")), clock, "NOTICE-CASHIER");
        await provider.GetRequiredService<PersistedTransferNoticeWorker>().ProcessNextAsync("NOTICE-CASHIER", "COPY-HISTORY-WORKER", TimeSpan.FromMinutes(1));
        var store = new SqliteTableSessionCommandStore(fixture.Path); string copy = "MISSING";
        for (var i = 0; i < count; i++)
        {
            clock.Advance(TimeSpan.FromSeconds(1));
            var receipt = await store.WriteNoticeReprintAsync("BRANCH-01", new(Guid.NewGuid().ToString("D"), s.Transfer, s.Job, "RECORDED-DEVICE", "RECORDED-EMPLOYEE", "Recorded copy reason\nInspected original", true, true, clock.GetUtcNow())); Assert.NotNull(receipt); if (i == 0) copy = receipt.ReprintPrintJobId;
        }
        if (attempts > 0)
        {
            clock.Advance(TimeSpan.FromSeconds(1));
            await provider.GetRequiredService<PersistedTransferNoticeWorker>().ProcessNextAsync("NOTICE-CASHIER", "COPY-HISTORY-WORKER", TimeSpan.FromMinutes(1));
            Assert.Equal("1", await fixture.Scalar($"SELECT COUNT(*) FROM transfer_notice_attempts WHERE print_job_id='{copy}';"));
            for (var i = 1; i < attempts; i++) await AppendCashCopyAttempt(fixture, copy, "COPY-ATTEMPT-" + i);
        }
        return (s.Cash, s.Transfer, s.Job, copy);
    }
    private static Task AppendCashCopyAttempt(Fixture fixture, string copy, string id) => fixture.Execute($"""
        INSERT INTO transfer_notice_attempts(attempt_id,print_job_id,printer_id,lease_id,payload_sha256,status,started_at,first_byte_at,finished_at)
        SELECT '{id}',print_job_id,printer_id,lease_id,payload_sha256,status,started_at,first_byte_at,finished_at
        FROM transfer_notice_attempts WHERE print_job_id='{copy}' ORDER BY rowid LIMIT 1;
        """);

    public sealed partial class CashReadCases
    {
        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public async Task Cash_copy_history_reads_original_audit_facts_and_source_identity_without_owner_permission_or_writes(bool incoming)
        {
            await using var fixture = await Fixture.CreateAsync(); var s = await CashCopiesSetup(fixture, incoming);
            var before = await PrintHistoryFingerprint(fixture); var result = await fixture.Call(CashCopies, routeValue: s.Cash, commandRequestId: s.Transfer, printJobId: s.Job, principal: HistoryViewer("device"));
            Assert.Equal(200, result.Status); Assert.Equal("no-store", result.CacheControl); Assert.Equal(incoming ? "SESSION-2" : "SESSION-1", result.Body.GetProperty("tableSessionId").GetString()); Assert.Equal("SESSION-1", result.Body.GetProperty("noticeTableSessionId").GetString());
            var copy = Assert.Single(result.Body.GetProperty("items").EnumerateArray()); Assert.Equal(s.Copy, copy.GetProperty("reprintPrintJobId").GetString()); Assert.Equal("RECORDED-EMPLOYEE", copy.GetProperty("employeeId").GetString()); Assert.Equal("RECORDED-DEVICE", copy.GetProperty("deviceId").GetString()); Assert.Contains("Recorded copy reason", copy.GetProperty("reason").GetString()); Assert.True(copy.GetProperty("printerInspected").GetBoolean()); Assert.True(copy.GetProperty("duplicateRiskAccepted").GetBoolean()); Assert.Equal("DuplicateRiskAccepted", copy.GetProperty("resolution").GetString()); Assert.Equal("PrintQueued", copy.GetProperty("status").GetString());
            foreach (var hidden in new[] { "command\"", "receipt\"", "host", "payload", "lease", "pin", "previewToken" }) Assert.DoesNotContain(hidden, result.Body.GetRawText(), StringComparison.OrdinalIgnoreCase);
            Assert.Equal(before, await PrintHistoryFingerprint(fixture));
            Assert.Equal(200, (await fixture.Call("OpenBranchTable", Open("COPY-REUSE", "COPY-REPLACEMENT", incoming ? "A02" : "A01"))).Status); await fixture.Execute("UPDATE order_lines SET display_name='PRIVATE-CURRENT'; UPDATE master_data_sellable_items SET display_name='PRIVATE-CATALOG';");
            var again = await fixture.Call(CashCopies, routeValue: s.Cash, commandRequestId: s.Transfer, printJobId: s.Job, principal: HistoryViewer()); Assert.Equal(200, again.Status); Assert.Equal(result.Body.GetProperty("items").GetRawText(), again.Body.GetProperty("items").GetRawText());
            Assert.Equal(404, (await fixture.Call("GetTransferNoticeReprint", routeValue: copy.GetProperty("commandRequestId").GetString(), principal: HistoryViewer())).Status);
        }
        [Fact]
        public async Task Cash_copy_history_pages_freeze_membership_and_copy_attempts_preserve_distinct_original_job()
        {
            await using var fixture = await Fixture.CreateAsync(); var s = await CashCopiesSetup(fixture, true, count: 3, attempts: 3);
            var before = await PrintHistoryFingerprint(fixture); var page = await fixture.Call(CashCopies, routeValue: s.Cash, commandRequestId: s.Transfer, printJobId: s.Job, query: "?limit=1", principal: HistoryViewer()); var ids = new HashSet<string>();
            while (true)
            {
                Assert.Equal(200, page.Status); Assert.Equal(3, page.Body.GetProperty("totalCount").GetInt32()); var item = Assert.Single(page.Body.GetProperty("items").EnumerateArray()); Assert.True(ids.Add(item.GetProperty("reprintPrintJobId").GetString()!)); var cursor = page.Body.GetProperty("nextCursor").GetString(); if (cursor is null) break;
                page = await fixture.Call(CashCopies, routeValue: s.Cash, commandRequestId: s.Transfer, printJobId: s.Job, query: "?limit=1&cursor=" + cursor, principal: HistoryViewer());
            }
            Assert.Equal(3, ids.Count); var history = await fixture.Call(CashCopyAttempts, routeValue: s.Cash, commandRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Copy, query: "?limit=1", principal: HistoryViewer()); var attempts = new HashSet<string>();
            while (true)
            {
                Assert.Equal(200, history.Status); Assert.Equal(s.Job, history.Body.GetProperty("originalPrintJobId").GetString()); var p = history.Body.GetProperty("history"); Assert.Equal(s.Copy, p.GetProperty("printJobId").GetString()); Assert.Equal("SESSION-1", p.GetProperty("tableSessionId").GetString()); Assert.Equal("SESSION-2", history.Body.GetProperty("tableSessionId").GetString()); Assert.True(attempts.Add(Assert.Single(p.GetProperty("items").EnumerateArray()).GetProperty("printAttemptId").GetString()!)); var cursor = p.GetProperty("nextCursor").GetString(); if (cursor is null) break;
                history = await fixture.Call(CashCopyAttempts, routeValue: s.Cash, commandRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Copy, query: "?limit=1&cursor=" + cursor, principal: HistoryViewer());
            }
            Assert.Equal(3, attempts.Count); Assert.Equal(before, await PrintHistoryFingerprint(fixture));
        }
        [Theory]
        [InlineData("limit=0")]
        [InlineData("limit=51")]
        [InlineData("limit=1&limit=2")]
        [InlineData("cursor=")]
        [InlineData("cursor=bad")]
        [InlineData("branchId=OTHER")]
        [InlineData("pin=PRIVATE")]
        public async Task Cash_copy_history_rejects_invalid_or_private_query_parameters(string query)
        {
            await using var fixture = await Fixture.CreateAsync(); var s = await CashCopiesSetup(fixture);
            foreach (var route in new[] { CashCopies, CashCopyAttempts }) Assert.Equal(400, (await fixture.Call(route, routeValue: s.Cash, commandRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Copy, query: "?" + query, principal: HistoryViewer())).Status);
        }
        [Theory]
        [InlineData("command")]
        [InlineData("audit")]
        [InlineData("copy-document")]
        [InlineData("original")]
        [InlineData("cash")]
        [InlineData("move")]
        public async Task Cash_copy_history_fails_closed_for_corrupt_copy_parent_audit_and_immutable_documents(string fault)
        {
            await using var fixture = await Fixture.CreateAsync(); var s = await CashCopiesSetup(fixture);
            if (fault is "command" or "move") await fixture.Execute("DROP TRIGGER notice_reprint_no_update; UPDATE transfer_notice_reprints SET " + (fault == "command" ? "command_json=json_set(command_json,'$.Reason','PRIVATE')" : "move_request_id='PRIVATE'") + ";");
            if (fault == "audit") await fixture.Execute("DROP TRIGGER notice_reprint_audit_no_update; UPDATE transfer_notice_reprint_audit SET reason='PRIVATE';");
            if (fault == "copy-document") await fixture.Execute("DROP TRIGGER transfer_notice_snapshot_no_update; UPDATE transfer_notice_outbox SET content_sha256=printf('%064d',1) WHERE print_job_id LIKE 'notice-copy:%';");
            if (fault == "original") await fixture.Execute("DROP TRIGGER transfer_notice_snapshot_no_update; UPDATE transfer_notice_outbox SET content_sha256=printf('%064d',1) WHERE print_job_id NOT LIKE 'notice-copy:%';");
            if (fault == "cash") await fixture.Execute("DELETE FROM table_session_audit WHERE action='CompletePayment';");
            var before = await PrintHistoryFingerprint(fixture);
            Assert.Equal(404, (await fixture.Call(CashCopies, routeValue: s.Cash, commandRequestId: s.Transfer, printJobId: s.Job, principal: HistoryViewer("branch"))).Status);
            foreach (var route in new[] { CashCopies, CashCopyAttempts }) { var result = await fixture.Call(route, routeValue: s.Cash, commandRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Copy, principal: HistoryViewer()); Assert.Equal(503, result.Status); Assert.Equal(JsonValueKind.Undefined, result.Body.ValueKind); }
            Assert.Equal(before, await PrintHistoryFingerprint(fixture));
        }
        [Theory]
        [InlineData("Scope")]
        [InlineData("Limit")]
        [InlineData("Cookie")]
        [InlineData("High")]
        [InlineData("Anchor")]
        [InlineData("Extra")]
        public async Task Cash_copy_history_cursors_bind_cash_payment_transfer_original_job_schema_and_real_records(string field)
        {
            await using var fixture = await Fixture.CreateAsync(); var s = await CashCopiesSetup(fixture, count: 2);
            var page = await fixture.Call(CashCopies, routeValue: s.Cash, commandRequestId: s.Transfer, printJobId: s.Job, query: "?limit=1", principal: HistoryViewer()); Assert.Equal(200, page.Status); var cursor = page.Body.GetProperty("nextCursor").GetString()!;
            var changed = ChangeNoticeHistoryCursor(cursor, node => { if (field is "Scope" or "Anchor" or "Extra") node[field] = "FOREIGN"; else node[field] = 99999; });
            Assert.Equal(400, (await fixture.Call(CashCopies, routeValue: s.Cash, commandRequestId: s.Transfer, printJobId: s.Job, query: "?limit=1&cursor=" + changed, principal: HistoryViewer())).Status);
        }
        [Fact]
        public async Task Cash_copy_history_requires_pc_https_and_distinguishes_empty_from_foreign_or_unrelated_data()
        {
            await using var fixture = await Fixture.CreateAsync(); var s = await CashCopiesSetup(fixture, count: 0);
            var empty = await fixture.Call(CashCopies, routeValue: s.Cash, commandRequestId: s.Transfer, printJobId: s.Job, principal: HistoryViewer()); Assert.Equal(200, empty.Status); Assert.Empty(empty.Body.GetProperty("items").EnumerateArray());
            foreach (var route in new[] { CashCopies, CashCopyAttempts })
            {
                Assert.Equal(403, (await fixture.Call(route, routeValue: s.Cash, commandRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Copy, principal: new ClaimsPrincipal())).Status);
                Assert.Equal(403, (await fixture.Call(route, routeValue: s.Cash, commandRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Copy, principal: LifecyclePrincipal("Mobile"))).Status);
                Assert.Equal(400, (await fixture.Call(route, routeValue: s.Cash, commandRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Copy, principal: HistoryViewer(), https: false)).Status);
                Assert.Equal(404, (await fixture.Call(route, routeValue: "MISSING", commandRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Copy, principal: HistoryViewer())).Status);
                Assert.Equal(404, (await fixture.Call(route, routeValue: s.Cash, commandRequestId: s.Transfer, printJobId: "FOREIGN", copyPrintJobId: s.Copy, principal: HistoryViewer())).Status);
            }
        }
        [Fact]
        public async Task Cash_copy_history_checks_corrupt_lookahead_before_returning_partial_results()
        {
            await using var fixture = await Fixture.CreateAsync(); var s = await CashCopiesSetup(fixture, count: 2);
            await fixture.Execute("DROP TRIGGER notice_reprint_no_update; UPDATE transfer_notice_reprints SET reason='PRIVATE' WHERE rowid=(SELECT MIN(rowid) FROM transfer_notice_reprints);");
            Assert.Equal(503, (await fixture.Call(CashCopies, routeValue: s.Cash, commandRequestId: s.Transfer, printJobId: s.Job, query: "?limit=1", principal: HistoryViewer())).Status);
        }
        [Fact]
        public async Task Cash_original_notice_attempts_default_to_documented_twenty_without_explicit_query()
        {
            await using var fixture = await Fixture.CreateAsync(); var s = await CashTransferPrintSetup(fixture, attempts: true);
            for (var i = 0; i < 18; i++) await AppendNoticeHistory(fixture, "DEFAULT-ATTEMPT-" + i);
            var page = await fixture.Call(CashTransferAttempts, routeValue: s.Cash, commandRequestId: s.Transfer, printJobId: s.Job, principal: HistoryViewer()); Assert.Equal(200, page.Status); Assert.Equal(20, page.Body.GetProperty("history").GetProperty("items").GetArrayLength()); Assert.NotNull(page.Body.GetProperty("history").GetProperty("nextCursor").GetString());
        }
        [Fact]
        public async Task Cash_copy_history_excludes_appends_from_old_pages_until_explicit_refresh()
        {
            await using var fixture = await Fixture.CreateAsync(); var s = await CashCopiesSetup(fixture, count: 2);
            var first = await fixture.Call(CashCopies, routeValue: s.Cash, commandRequestId: s.Transfer, printJobId: s.Job, query: "?limit=1", principal: HistoryViewer()); Assert.Equal(200, first.Status);
            var cursor = first.Body.GetProperty("nextCursor").GetString()!;
            var added = await new SqliteTableSessionCommandStore(fixture.Path).WriteNoticeReprintAsync("BRANCH-01", new(Guid.NewGuid().ToString("D"), s.Transfer, s.Job, "LATER-DEVICE", "LATER-EMPLOYEE", "Added later", true, true, DateTimeOffset.UtcNow)); Assert.NotNull(added);
            var before = await PrintHistoryFingerprint(fixture);
            var next = await fixture.Call(CashCopies, routeValue: s.Cash, commandRequestId: s.Transfer, printJobId: s.Job, query: "?limit=1&cursor=" + cursor, principal: HistoryViewer()); Assert.Equal(200, next.Status); Assert.Equal(2, next.Body.GetProperty("totalCount").GetInt32()); Assert.Null(next.Body.GetProperty("nextCursor").GetString()); Assert.DoesNotContain(added.ReprintPrintJobId, next.Body.GetRawText());
            var refreshed = await fixture.Call(CashCopies, routeValue: s.Cash, commandRequestId: s.Transfer, printJobId: s.Job, principal: HistoryViewer()); Assert.Equal(3, refreshed.Body.GetProperty("totalCount").GetInt32()); Assert.Contains(added.ReprintPrintJobId, refreshed.Body.GetRawText()); Assert.Equal(before, await PrintHistoryFingerprint(fixture));
        }
        [Theory]
        [InlineData("Scope")]
        [InlineData("Limit")]
        [InlineData("Cookie")]
        [InlineData("Before")]
        public async Task Cash_copy_history_attempt_cursors_cannot_cross_cash_original_copy_or_schema(string field)
        {
            await using var fixture = await Fixture.CreateAsync(); var s = await CashCopiesSetup(fixture, attempts: 3);
            var page = await fixture.Call(CashCopyAttempts, routeValue: s.Cash, commandRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Copy, query: "?limit=1", principal: HistoryViewer()); Assert.Equal(200, page.Status);
            var changed = ChangeNoticeHistoryCursor(page.Body.GetProperty("history").GetProperty("nextCursor").GetString()!, node => { if (field == "Scope") node[field] = "FOREIGN"; else node[field] = 99999; });
            Assert.Equal(400, (await fixture.Call(CashCopyAttempts, routeValue: s.Cash, commandRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Copy, query: "?limit=1&cursor=" + changed, principal: HistoryViewer())).Status);
            Assert.Equal(404, (await fixture.Call(CashCopyAttempts, routeValue: s.Cash, commandRequestId: s.Transfer, printJobId: s.Copy, copyPrintJobId: s.Copy, principal: HistoryViewer())).Status);
        }
        [Fact]
        public async Task Cash_copy_history_validates_attempt_lookahead_and_detached_audits()
        {
            await using var fixture = await Fixture.CreateAsync(); var s = await CashCopiesSetup(fixture, attempts: 3);
            await fixture.Execute("DROP TRIGGER transfer_notice_attempt_identity; DROP TRIGGER transfer_notice_attempt_terminal; UPDATE transfer_notice_attempts SET started_at='2099-01-01T00:00:00Z' WHERE attempt_id='COPY-ATTEMPT-1';");
            Assert.Equal(503, (await fixture.Call(CashCopyAttempts, routeValue: s.Cash, commandRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Copy, query: "?limit=1", principal: HistoryViewer())).Status);
            await using var orphan = await Fixture.CreateAsync(); var o = await CashCopiesSetup(orphan);
            await orphan.Execute("PRAGMA foreign_keys=OFF; DROP TRIGGER notice_reprint_no_delete; DROP TRIGGER transfer_notice_snapshot_no_delete; DELETE FROM transfer_notice_outbox WHERE print_job_id LIKE 'notice-copy:%'; DELETE FROM transfer_notice_reprints;");
            foreach (var route in new[] { CashCopies, CashCopyAttempts }) Assert.Equal(503, (await orphan.Call(route, routeValue: o.Cash, commandRequestId: o.Transfer, printJobId: o.Job, copyPrintJobId: o.Copy, principal: HistoryViewer())).Status);
        }
    }
}

using System.Security.Claims;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private const string CancelPrint = "GetCancelledTransferPrint", CancelAttempts = "GetCancelledTransferAttempts", CancelCopies = "GetCancelledTransferCopies", CancelCopyAttempts = "GetCancelledTransferCopyAttempts";
    private static async Task<(string Root, string Transfer, string Job, string Copy)> CancelledCopiesSetup(Fixture fixture, bool incoming = false, int count = 1, int attempts = 0)
    {
        var root = await CancelledTransferSetup(fixture, incoming);
        var transfer = (await fixture.Scalar("SELECT request_id FROM transfer_items_commands LIMIT 1;"))!;
        var job = (await fixture.Scalar("SELECT print_job_id FROM transfer_notice_outbox WHERE target_station_id IS NULL LIMIT 1;"))!; await SeedRecoveryCashier(fixture);
        var clock = new RecoveryClock(); clock.Advance(DateTimeOffset.UtcNow - clock.GetUtcNow() + TimeSpan.FromMinutes(1));
        using var provider = RecoveryProvider(fixture, new RecoveryRenderer(), new RecoveryAdapter(after: (_, _, _) => throw new IOException("PRIVATE")), clock, "NOTICE-CASHIER");
        await provider.GetRequiredService<PersistedTransferNoticeWorker>().ProcessNextAsync("NOTICE-CASHIER", "COPY-HISTORY-WORKER", TimeSpan.FromMinutes(1));
        var store = new SqliteTableSessionCommandStore(fixture.Path); string copy = "MISSING";
        for (var i = 0; i < count; i++)
        {
            clock.Advance(TimeSpan.FromSeconds(1));
            var receipt = await store.WriteNoticeReprintAsync("BRANCH-01", new(Guid.NewGuid().ToString("D"), transfer, job, "RECORDED-DEVICE", "RECORDED-EMPLOYEE", "Recorded copy reason\nInspected original", true, true, clock.GetUtcNow())); Assert.NotNull(receipt); if (i == 0) copy = receipt.ReprintPrintJobId;
        }
        if (attempts > 0)
        {
            clock.Advance(TimeSpan.FromSeconds(1));
            await provider.GetRequiredService<PersistedTransferNoticeWorker>().ProcessNextAsync("NOTICE-CASHIER", "COPY-HISTORY-WORKER", TimeSpan.FromMinutes(1));
            Assert.Equal("1", await fixture.Scalar($"SELECT COUNT(*) FROM transfer_notice_attempts WHERE print_job_id='{copy}';"));
            for (var i = 1; i < attempts; i++) await AppendCashCopyAttempt(fixture, copy, "COPY-ATTEMPT-" + i);
        }
        return (root.CommandRequestId, transfer, job, copy);
    }

    public sealed partial class CancelledReadCases
    {

        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public async Task Cancelled_transfer_investigation_reads_true_finalization_originals_copies_and_child_attempts_without_writes(bool incoming)
        {
            await using var f = await Fixture.CreateAsync(); var s = await CancelledCopiesSetup(f, incoming, attempts: 1);
            await CancelBillPermission(f, 4, false); var before = await PrintHistoryFingerprint(f);
            foreach (var route in new[] { CancelPrint, CancelAttempts, CancelCopies, CancelCopyAttempts })
            {
                var result = await f.Call(route, commandRequestId: s.Root, transferRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Copy, principal: HistoryViewer("device"));
                Assert.Equal(200, result.Status); Assert.Equal("no-store", result.CacheControl);
                Assert.Equal(s.Root, result.Body.GetProperty("commandRequestId").GetString()); Assert.Equal(incoming ? "SESSION-2" : "SESSION-1", result.Body.GetProperty("tableSessionId").GetString());
                Assert.True(result.Body.GetProperty("finalizationVersion").GetInt64() > 0);
                foreach (var hidden in new[] { "payment", "cashSale", "payload", "lease", "previewToken", "PRIVATE", "pin" }) Assert.DoesNotContain(hidden, result.Body.GetRawText(), StringComparison.OrdinalIgnoreCase);
                if (route == CancelPrint) Assert.All(result.Body.GetProperty("jobs").EnumerateArray(), j => Assert.Equal("SESSION-1", j.GetProperty("tableSessionId").GetString()));
                if (route == CancelCopies) { var copy = Assert.Single(result.Body.GetProperty("items").EnumerateArray()); Assert.Equal("RECORDED-EMPLOYEE", copy.GetProperty("employeeId").GetString()); Assert.True(copy.GetProperty("duplicateRiskAccepted").GetBoolean()); }
                if (route == CancelCopyAttempts) { Assert.Equal(s.Job, result.Body.GetProperty("originalPrintJobId").GetString()); Assert.Equal(s.Copy, result.Body.GetProperty("history").GetProperty("printJobId").GetString()); }
            }
            Assert.Equal("0", await f.Scalar("SELECT COUNT(*) FROM cash_sales;")); Assert.Equal(before, await PrintHistoryFingerprint(f));
            Assert.Equal(200, (await f.Call("OpenBranchTable", Open("CANCEL-REUSE", "CANCEL-NEW", incoming ? "A02" : "A01"))).Status);
            await f.Execute("UPDATE order_lines SET display_name='PRIVATE-CURRENT'; UPDATE master_data_sellable_items SET display_name='PRIVATE-MASTER';");
            var reused = await f.Call(CancelCopies, commandRequestId: s.Root, transferRequestId: s.Transfer, printJobId: s.Job, principal: HistoryViewer()); Assert.Equal(200, reused.Status); Assert.DoesNotContain("PRIVATE", reused.Body.GetRawText());
        }
        [Fact]
        public async Task Cancelled_transfer_investigation_pages_original_copy_and_child_histories_with_distinct_cursor_scopes()
        {
            await using var f = await Fixture.CreateAsync(); var s = await CancelledCopiesSetup(f, true, count: 3, attempts: 3);
            for (var i = 1; i < 3; i++) await AppendCashCopyAttempt(f, s.Job, "CANCEL-ORIGINAL-" + i);
            var before = await PrintHistoryFingerprint(f); var cursors = new Dictionary<string, string>();
            foreach (var route in new[] { CancelAttempts, CancelCopies, CancelCopyAttempts })
            {
                var page = await f.Call(route, commandRequestId: s.Root, transferRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Copy, query: "?limit=1", principal: HistoryViewer()); var ids = new HashSet<string>();
                while (true)
                {
                    Assert.Equal(200, page.Status); var body = route == CancelCopies ? page.Body : page.Body.GetProperty("history"); Assert.Equal(3, body.GetProperty("totalCount").GetInt32());
                    var item = Assert.Single(body.GetProperty("items").EnumerateArray()); Assert.True(ids.Add(item.GetProperty(route == CancelCopies ? "reprintPrintJobId" : "printAttemptId").GetString()!));
                    var cursor = body.GetProperty("nextCursor").GetString(); if (cursor is null) break; cursors.TryAdd(route, cursor);
                    page = await f.Call(route, commandRequestId: s.Root, transferRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Copy, query: "?limit=1&cursor=" + cursor, principal: HistoryViewer());
                }
                Assert.Equal(3, ids.Count);
            }
            foreach (var route in cursors.Keys) foreach (var other in cursors.Keys.Where(k => k != route)) Assert.Equal(400, (await f.Call(route, commandRequestId: s.Root, transferRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Copy, query: "?limit=1&cursor=" + cursors[other], principal: HistoryViewer())).Status);
            Assert.Equal(before, await PrintHistoryFingerprint(f));
        }
        [Theory]
        [InlineData("limit=0")]
        [InlineData("limit=51")]
        [InlineData("limit=1&limit=2")]
        [InlineData("cursor=")]
        [InlineData("cursor=bad")]
        [InlineData("pin=PRIVATE")]
        [InlineData("branchId=OTHER")]
        public async Task Cancelled_transfer_investigation_rejects_invalid_queries_for_all_four_views(string query)
        {
            await using var f = await Fixture.CreateAsync(); var s = await CancelledCopiesSetup(f);
            foreach (var route in new[] { CancelPrint, CancelAttempts, CancelCopies, CancelCopyAttempts }) Assert.Equal(400, (await f.Call(route, commandRequestId: s.Root, transferRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Copy, query: "?" + query, principal: HistoryViewer())).Status);
        }
        [Fact]
        public async Task Cancelled_transfer_investigation_requires_https_pc_identity_and_real_root_and_distinguishes_empty_copies()
        {
            await using var f = await Fixture.CreateAsync(); var s = await CancelledCopiesSetup(f, count: 0);
            var empty = await f.Call(CancelCopies, commandRequestId: s.Root, transferRequestId: s.Transfer, printJobId: s.Job, principal: HistoryViewer()); Assert.Equal(200, empty.Status); Assert.Empty(empty.Body.GetProperty("items").EnumerateArray());
            foreach (var route in new[] { CancelPrint, CancelAttempts, CancelCopies, CancelCopyAttempts })
            {
                Assert.Equal(401, (await f.Call(route, commandRequestId: s.Root, transferRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Copy, principal: new ClaimsPrincipal())).Status);
                Assert.Equal(404, (await f.Call(route, commandRequestId: s.Root, transferRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Copy, principal: HistoryViewer("branch"))).Status);
                Assert.Equal(403, (await f.Call(route, commandRequestId: s.Root, transferRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Copy, principal: LifecyclePrincipal("Mobile"))).Status);
                Assert.Equal(400, (await f.Call(route, commandRequestId: s.Root, transferRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Copy, principal: HistoryViewer(), https: false)).Status);
                Assert.Equal(404, (await f.Call(route, commandRequestId: Guid.NewGuid().ToString("D"), transferRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Copy, principal: HistoryViewer())).Status);
                Assert.Equal(404, (await f.Call(route, commandRequestId: s.Root, transferRequestId: Guid.NewGuid().ToString("D"), printJobId: s.Job, copyPrintJobId: s.Copy, principal: HistoryViewer())).Status);
            }
        }
        [Theory]
        [InlineData("root")]
        [InlineData("transfer")]
        [InlineData("lineage")]
        [InlineData("audit")]
        [InlineData("document")]
        public async Task Cancelled_transfer_investigation_fails_closed_for_corrupt_root_transfer_and_original_evidence(string fault)
        {
            await using var f = await Fixture.CreateAsync(); var s = await CancelledCopiesSetup(f);
            if (fault == "root") await f.Execute("DROP TRIGGER cancel_bill_no_update; UPDATE cancel_bill_commands SET evidence_sha256='PRIVATE';");
            if (fault == "transfer") await f.Execute("DROP TRIGGER transfer_items_command_no_update; UPDATE transfer_items_commands SET request_json=json_set(request_json,'$.Reason','PRIVATE');");
            if (fault == "lineage") await f.Execute("DROP TRIGGER transfer_items_line_no_update; UPDATE transfer_items_lines SET original_snapshot_json=json_set(original_snapshot_json,'$.Comment','PRIVATE');");
            if (fault == "audit") await f.Execute("DELETE FROM table_session_audit WHERE action='TransferItems';");
            if (fault == "document") await f.Execute("DROP TRIGGER transfer_notice_snapshot_no_update; UPDATE transfer_notice_outbox SET content_sha256='FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF';");
            foreach (var route in new[] { CancelPrint, CancelAttempts, CancelCopies, CancelCopyAttempts }) { var result = await f.Call(route, commandRequestId: s.Root, transferRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Copy, principal: HistoryViewer()); Assert.Equal(503, result.Status); Assert.DoesNotContain("PRIVATE", result.Body.GetRawText()); }
        }

        [Theory]
        [InlineData("command")]
        [InlineData("audit")]
        [InlineData("copy-document")]
        [InlineData("orphan")]
        public async Task Cancelled_transfer_investigation_rejects_corrupt_copy_proof_without_revealing_partial_audit(string fault)
        {
            await using var f = await Fixture.CreateAsync(); var s = await CancelledCopiesSetup(f, count: 2);
            if (fault == "command") await f.Execute("DROP TRIGGER notice_reprint_no_update; UPDATE transfer_notice_reprints SET command_json=json_set(command_json,'$.Reason','PRIVATE');");
            if (fault == "audit") await f.Execute("DROP TRIGGER notice_reprint_audit_no_update; UPDATE transfer_notice_reprint_audit SET reason='PRIVATE';");
            if (fault == "copy-document") await f.Execute("DROP TRIGGER transfer_notice_snapshot_no_update; UPDATE transfer_notice_outbox SET content_sha256=printf('%064d',1) WHERE print_job_id LIKE 'notice-copy:%';");
            if (fault == "orphan") await f.Execute("PRAGMA foreign_keys=OFF; DROP TRIGGER notice_reprint_no_delete; DROP TRIGGER transfer_notice_snapshot_no_delete; DELETE FROM transfer_notice_outbox WHERE print_job_id LIKE 'notice-copy:%'; DELETE FROM transfer_notice_reprints;");
            var before = await PrintHistoryFingerprint(f);
            foreach (var route in new[] { CancelCopies, CancelCopyAttempts }) { var r = await f.Call(route, commandRequestId: s.Root, transferRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Copy, query: "?limit=1", principal: HistoryViewer()); Assert.Equal(503, r.Status); Assert.DoesNotContain("PRIVATE", r.Body.GetRawText()); }
            Assert.Equal(before, await PrintHistoryFingerprint(f));
        }
        [Theory]
        [InlineData("Scope")]
        [InlineData("Limit")]
        [InlineData("Cookie")]
        [InlineData("High")]
        [InlineData("Anchor")]
        [InlineData("Extra")]
        public async Task Cancelled_transfer_investigation_rejects_changed_cursor_scope_limit_schema_and_anchor(string field)
        {
            await using var f = await Fixture.CreateAsync(); var s = await CancelledCopiesSetup(f, count: 2, attempts: 2); await AppendCashCopyAttempt(f, s.Job, "CANCEL-ANCHOR");
            foreach (var route in new[] { CancelAttempts, CancelCopies, CancelCopyAttempts })
            {
                var page = await f.Call(route, commandRequestId: s.Root, transferRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Copy, query: "?limit=1", principal: HistoryViewer()); Assert.Equal(200, page.Status);
                var body = route == CancelCopies ? page.Body : page.Body.GetProperty("history"); var cursor = body.GetProperty("nextCursor").GetString()!;
                var bad = ChangeNoticeHistoryCursor(cursor, node => { if (field is "Scope" or "Anchor" or "Extra") node[field] = "FOREIGN"; else node[field] = 99999; });
                Assert.Equal(400, (await f.Call(route, commandRequestId: s.Root, transferRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Copy, query: "?limit=1&cursor=" + bad, principal: HistoryViewer())).Status);
            }
        }
        [Fact]
        public async Task Cancelled_transfer_investigation_keeps_copy_snapshot_membership_until_refresh_and_rejects_cash_subjects()
        {
            await using var f = await Fixture.CreateAsync(); var s = await CancelledCopiesSetup(f, count: 2);
            var first = await f.Call(CancelCopies, commandRequestId: s.Root, transferRequestId: s.Transfer, printJobId: s.Job, query: "?limit=1", principal: HistoryViewer()); Assert.Equal(200, first.Status); var cursor = first.Body.GetProperty("nextCursor").GetString(); Assert.NotNull(cursor);
            var added = await new SqliteTableSessionCommandStore(f.Path).WriteNoticeReprintAsync("BRANCH-01", new(Guid.NewGuid().ToString("D"), s.Transfer, s.Job, "LATER-D", "LATER-E", "Later inspection", true, true, DateTimeOffset.UtcNow)); Assert.NotNull(added);
            var next = await f.Call(CancelCopies, commandRequestId: s.Root, transferRequestId: s.Transfer, printJobId: s.Job, query: "?limit=1&cursor=" + cursor, principal: HistoryViewer()); Assert.Equal(200, next.Status); Assert.Equal(2, next.Body.GetProperty("totalCount").GetInt32()); Assert.DoesNotContain(added.ReprintPrintJobId, next.Body.GetRawText());
            var fresh = await f.Call(CancelCopies, commandRequestId: s.Root, transferRequestId: s.Transfer, printJobId: s.Job, principal: HistoryViewer()); Assert.Equal(3, fresh.Body.GetProperty("totalCount").GetInt32());
            Assert.Equal(404, (await f.Call(CashTransferPrint, routeValue: s.Root, commandRequestId: s.Transfer, principal: HistoryViewer())).Status);
            foreach (var route in new[] { CancelAttempts, CancelCopies, CancelCopyAttempts }) Assert.Equal(404, (await f.Call(route, commandRequestId: s.Root, transferRequestId: s.Transfer, printJobId: s.Copy, copyPrintJobId: s.Job, principal: HistoryViewer())).Status);
        }

    }
}

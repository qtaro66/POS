using System.Text;
using Pos.Branch.Api.Printing;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private const string NoticeCopiesRoute = "GetTransferNoticeCopies";
    private static async Task<string> QueueHistoryCopy(Fixture fixture, string original)
    {
        var result = await fixture.Call("QueueTransferNoticeReprint", NoticeCopyRequest(Guid.NewGuid().ToString("D")), routeValue: "MOVE-1", printJobId: original, principal: CancelPaymentPrincipal());
        Assert.Equal(200, result.Status); return result.Body.GetProperty("reprintPrintJobId").GetString()!;
    }

    [Fact]
    public async Task Notice_copies_pages_jobs_and_inspects_real_dispatch_without_requeue_or_sensitive_fields()
    {
        await using var fixture = await Fixture.CreateAsync(); var original = await SetupUnknownNotice(fixture);
        var firstJob = await QueueHistoryCopy(fixture, original); var secondJob = await QueueHistoryCopy(fixture, original);
        var before = await RecoveryBusinessSnapshot(fixture);
        var jobs = await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_outbox;");
        var page = await fixture.Call(NoticeCopiesRoute, routeValue: "MOVE-1", printJobId: original, query: "?limit=1", principal: CancelPaymentPrincipal());
        Assert.Equal(200, page.Status); Assert.Equal("no-store", page.CacheControl);
        Assert.Equal(2, page.Body.GetProperty("totalCount").GetInt32());
        Assert.Equal(secondJob, page.Body.GetProperty("items")[0].GetProperty("printJobId").GetString());
        var cursor = page.Body.GetProperty("nextCursor").GetString()!;
        using var restarted = RecoveryProvider(fixture, new RecoveryRenderer(), new RecoveryAdapter(), new RecoveryClock(), "NOTICE-CASHIER");
        Assert.Equal(PrintPollingCycleDisposition.Processed, (await RecoveryCycle(restarted, "NOTICE-CASHIER")).Disposition);
        Assert.Equal(PrintPollingCycleDisposition.Processed, (await RecoveryCycle(restarted, "NOTICE-CASHIER")).Disposition);
        var second = await fixture.Call(NoticeCopiesRoute, routeValue: "MOVE-1", printJobId: original, query: HistoryQuery(cursor), principal: CancelPaymentPrincipal());
        Assert.Equal(200, second.Status); Assert.Null(second.Body.GetProperty("nextCursor").GetString());
        var item = Assert.Single(second.Body.GetProperty("items").EnumerateArray()); Assert.Equal(firstJob, item.GetProperty("printJobId").GetString());
        // Queued timestamps can tie; recording order is independent of dispatch order.
        Assert.Equal(await fixture.Scalar($"SELECT status FROM transfer_notice_outbox WHERE print_job_id='{firstJob}';"), item.GetProperty("status").GetString());
        Assert.Equal("PrintDispatched", item.GetProperty("status").GetString()); Assert.Equal(1, item.GetProperty("attemptCount").GetInt32());
        var inspection = await fixture.Call("GetBranchTableChangeNoticeInspection", routeValue: "MOVE-1", printJobId: firstJob, principal: CancelPaymentPrincipal());
        Assert.Equal(200, inspection.Status); Assert.Equal(inspection.Body.GetProperty("attemptCount").GetInt32(), item.GetProperty("attemptCount").GetInt32());
        Assert.Equal(200, (await fixture.Call(NoticeHistoryRoute, routeValue: "MOVE-1", printJobId: firstJob, principal: CancelPaymentPrincipal())).Status);
        foreach (var hidden in new[] { "commandRequestId", "employeeId", "deviceId", "reason", "printerId", "payload", "lease", "host", "credential" })
            Assert.DoesNotContain(hidden, page.Body.GetRawText(), StringComparison.OrdinalIgnoreCase);
        Assert.Equal(before, await RecoveryBusinessSnapshot(fixture)); Assert.Equal(jobs, await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_outbox;"));
        Assert.Equal("Unknown", await fixture.Scalar($"SELECT status FROM transfer_notice_outbox WHERE print_job_id='{original}';"));
    }

    [Fact]
    public async Task Notice_copies_freezes_membership_but_observes_live_state_and_refresh_includes_new_jobs()
    {
        await using var fixture = await Fixture.CreateAsync(); var original = await SetupUnknownNotice(fixture);
        var firstJob = await QueueHistoryCopy(fixture, original); await QueueHistoryCopy(fixture, original);
        var first = await fixture.Call(NoticeCopiesRoute, routeValue: "MOVE-1", printJobId: original, query: "?limit=1", principal: CancelPaymentPrincipal());
        var cursor = first.Body.GetProperty("nextCursor").GetString()!; var later = await QueueHistoryCopy(fixture, original);
        var next = await fixture.Call(NoticeCopiesRoute, routeValue: "MOVE-1", printJobId: original, query: HistoryQuery(cursor), principal: CancelPaymentPrincipal());
        Assert.Equal(200, next.Status); Assert.Equal(2, next.Body.GetProperty("totalCount").GetInt32());
        Assert.Equal(firstJob, next.Body.GetProperty("items")[0].GetProperty("printJobId").GetString()); Assert.DoesNotContain(later, next.Body.GetRawText());
        var fresh = await fixture.Call(NoticeCopiesRoute, routeValue: "MOVE-1", printJobId: original, principal: CancelPaymentPrincipal());
        Assert.Equal(3, fresh.Body.GetProperty("totalCount").GetInt32()); Assert.Equal(later, fresh.Body.GetProperty("items")[0].GetProperty("printJobId").GetString());
    }

    [Fact]
    public async Task Notice_copies_empty_is_not_missing_and_guards_pc_identity_branch_move_original_and_https()
    {
        await using var fixture = await Fixture.CreateAsync(); await CaptureRuntimeNotices(fixture); var original = await InspectionCashierJob(fixture);
        var empty = await fixture.Call(NoticeCopiesRoute, routeValue: "MOVE-1", printJobId: original, principal: CancelPaymentPrincipal());
        Assert.Equal(200, empty.Status); Assert.Equal(0, empty.Body.GetProperty("totalCount").GetInt32());
        Assert.Empty(empty.Body.GetProperty("items").EnumerateArray()); Assert.Null(empty.Body.GetProperty("nextCursor").GetString());
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_payloads;")); Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_leases;"));
        Assert.Equal(401, (await fixture.Call(NoticeCopiesRoute, routeValue: "MOVE-1", printJobId: original, principal: new System.Security.Claims.ClaimsPrincipal())).Status);
        Assert.Equal(403, (await fixture.Call(NoticeCopiesRoute, routeValue: "MOVE-1", printJobId: original, principal: CancelPaymentPrincipal("Mobile"))).Status);
        Assert.Equal(400, (await fixture.Call(NoticeCopiesRoute, routeValue: "MOVE-1", printJobId: original, principal: CancelPaymentPrincipal(), https: false)).Status);
        Assert.Equal(404, (await fixture.Call(NoticeCopiesRoute, routeValue: "MOVE-1", printJobId: original, principal: CancelPaymentPrincipal(branch: "BRANCH-02"))).Status);
        Assert.Equal(404, (await fixture.Call(NoticeCopiesRoute, routeValue: "OTHER", printJobId: original, principal: CancelPaymentPrincipal())).Status);
        Assert.Equal(404, (await fixture.Call(NoticeCopiesRoute, routeValue: "MOVE-1", printJobId: "MISSING", principal: CancelPaymentPrincipal())).Status);
    }

    [Theory]
    [InlineData("?limit=0")]
    [InlineData("?limit=51")]
    [InlineData("?limit=01")]
    [InlineData("?limit=1&limit=2")]
    [InlineData("?Limit=1")]
    [InlineData("?offset=1")]
    [InlineData("?cursor=")]
    [InlineData("?cursor=bad%3D")]
    [InlineData("?cursor=not_json")]
    public async Task Notice_copies_rejects_noncanonical_query(string query)
    {
        await using var fixture = await Fixture.CreateAsync(); await CaptureRuntimeNotices(fixture);
        var result = await fixture.Call(NoticeCopiesRoute, routeValue: "MOVE-1", printJobId: await InspectionCashierJob(fixture), query: query, principal: CancelPaymentPrincipal());
        Assert.Equal(400, result.Status); Assert.Equal("InvalidNoticeCopiesRequest", result.Body.GetProperty("errorCode").GetString());
    }

    [Fact]
    public async Task Notice_copies_cursor_is_bound_to_original_limit_schema_and_recording_anchors()
    {
        await using var fixture = await Fixture.CreateAsync(); var original = await SetupUnknownNotice(fixture);
        var copy = await QueueHistoryCopy(fixture, original); await QueueHistoryCopy(fixture, original);
        var first = await fixture.Call(NoticeCopiesRoute, routeValue: "MOVE-1", printJobId: original, query: "?limit=1", principal: CancelPaymentPrincipal());
        var cursor = first.Body.GetProperty("nextCursor").GetString()!;
        Assert.Equal(404, (await fixture.Call(NoticeCopiesRoute, routeValue: "MOVE-1", printJobId: copy, principal: CancelPaymentPrincipal())).Status);
        Assert.Equal(400, (await fixture.Call(NoticeCopiesRoute, routeValue: "MOVE-1", printJobId: original, query: HistoryQuery(cursor, 2), principal: CancelPaymentPrincipal())).Status);
        var other = await fixture.Scalar("SELECT print_job_id FROM transfer_notice_outbox WHERE target_station_id IS NOT NULL;");
        Assert.Equal(400, (await fixture.Call(NoticeCopiesRoute, routeValue: "MOVE-1", printJobId: other, query: HistoryQuery(cursor), principal: CancelPaymentPrincipal())).Status);
        foreach (var field in new[] { "Version", "Scope", "High", "Before", "Extra", "Cookie" })
        {
            var changed = ChangeNoticeHistoryCursor(cursor, body => { if (field == "Scope") body[field] = "OTHER"; else body[field] = field == "High" ? long.MaxValue : 0; });
            Assert.Equal(400, (await fixture.Call(NoticeCopiesRoute, routeValue: "MOVE-1", printJobId: original, query: HistoryQuery(changed), principal: CancelPaymentPrincipal())).Status);
        }
        await fixture.Execute("CREATE INDEX synthetic_copy_cookie ON transfer_notice_reprints(created_at);");
        Assert.Equal(400, (await fixture.Call(NoticeCopiesRoute, routeValue: "MOVE-1", printJobId: original, query: HistoryQuery(cursor), principal: CancelPaymentPrincipal())).Status);
        Assert.Equal(200, (await fixture.Call(NoticeCopiesRoute, routeValue: "MOVE-1", printJobId: original, principal: CancelPaymentPrincipal())).Status);
    }

    [Fact]
    public async Task Notice_copies_corrupt_audit_is_sanitized_unavailable_without_repair_or_dispatch()
    {
        await using var fixture = await Fixture.CreateAsync(); var original = await SetupUnknownNotice(fixture); await QueueHistoryCopy(fixture, original);
        await fixture.Execute("DROP TRIGGER notice_reprint_audit_no_update; UPDATE transfer_notice_reprint_audit SET reason='PRIVATE-corrupt';");
        var result = await fixture.Call(NoticeCopiesRoute, routeValue: "MOVE-1", printJobId: original, principal: CancelPaymentPrincipal());
        Assert.Equal(503, result.Status); Assert.Equal("NoticeCopiesUnavailable", result.Body.GetProperty("errorCode").GetString()); Assert.DoesNotContain("PRIVATE", result.Body.GetRawText());
        Assert.Equal("PRIVATE-corrupt", await fixture.Scalar("SELECT reason FROM transfer_notice_reprint_audit;"));
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_attempts;"));
        await fixture.Execute("DROP TABLE transfer_notice_reprint_audit;");
        Assert.Equal(503, (await fixture.Call(NoticeCopiesRoute, routeValue: "MOVE-1", printJobId: original, principal: CancelPaymentPrincipal())).Status);
    }

    [Fact]
    public async Task Notice_copies_rejects_foreign_positive_anchor_and_noncanonical_or_invalid_utf8_cursor()
    {
        await using var fixture = await Fixture.CreateAsync(); var original = await SetupUnknownNotice(fixture);
        await QueueHistoryCopy(fixture, original);
        await fixture.Execute("""
            INSERT INTO transfer_notice_outbox(print_job_id,branch_id,transfer_event_id,document_key,target_station_id,content_schema_version,content_json,content_sha256,status,created_at)
            SELECT 'FOREIGN-COPY',branch_id,transfer_event_id,'FOREIGN-COPY',target_station_id,content_schema_version,content_json,content_sha256,status,created_at
            FROM transfer_notice_outbox WHERE print_job_id=(SELECT reprint_print_job_id FROM transfer_notice_reprints LIMIT 1);
            INSERT INTO transfer_notice_reprints(branch_id,request_id,original_print_job_id,reprint_print_job_id,move_request_id,device_id,employee_id,reason,
                printer_inspected,duplicate_risk_accepted,command_json,receipt_json,created_at)
            SELECT branch_id,'FOREIGN-REQUEST',(SELECT print_job_id FROM transfer_notice_outbox WHERE target_station_id IS NOT NULL LIMIT 1),'FOREIGN-COPY',move_request_id,device_id,employee_id,reason,1,1,command_json,receipt_json,created_at
            FROM transfer_notice_reprints LIMIT 1;
            """);
        var foreign = long.Parse((await fixture.Scalar("SELECT rowid FROM transfer_notice_reprints WHERE request_id='FOREIGN-REQUEST';"))!, System.Globalization.CultureInfo.InvariantCulture);
        await QueueHistoryCopy(fixture, original);
        var first = await fixture.Call(NoticeCopiesRoute, routeValue: "MOVE-1", printJobId: original, query: "?limit=1", principal: CancelPaymentPrincipal());
        var cursor = first.Body.GetProperty("nextCursor").GetString()!;
        var foreignAnchor = ChangeNoticeHistoryCursor(cursor, body => body["Before"] = foreign);
        var base64 = cursor.Replace('-', '+').Replace('_', '/'); base64 = base64.PadRight(base64.Length + (4 - base64.Length % 4) % 4, '=');
        var raw = Encoding.UTF8.GetString(Convert.FromBase64String(base64));
        string Encode(byte[] bytes) => Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        foreach (var invalid in new[] { foreignAnchor, Encode(Encoding.UTF8.GetBytes(raw.Replace("\"Version\":1", "\"Version\":1,\"Version\":1"))), Encode(new byte[] { 0xff, 0xfe }), Encode(Encoding.UTF8.GetBytes(" " + raw)) })
            Assert.Equal(400, (await fixture.Call(NoticeCopiesRoute, routeValue: "MOVE-1", printJobId: original, query: HistoryQuery(invalid), principal: CancelPaymentPrincipal())).Status);
        Assert.Equal(200, (await fixture.Call(NoticeCopiesRoute, routeValue: "MOVE-1", printJobId: original, query: HistoryQuery(cursor), principal: CancelPaymentPrincipal())).Status);
    }

    [Fact]
    public async Task Notice_copies_history_is_branch_readable_after_employee_replacement_but_command_recovery_stays_owner_scoped()
    {
        await using var fixture = await Fixture.CreateAsync(); var original = await SetupUnknownNotice(fixture);
        Assert.Equal(200, (await fixture.Call("QueueTransferNoticeReprint", NoticeCopyRequest(), routeValue: "MOVE-1", printJobId: original, principal: CancelPaymentPrincipal())).Status);
        var other = CancelPaymentPrincipal(); var claims = (System.Security.Claims.ClaimsIdentity)other.Identities.First();
        claims.RemoveClaim(claims.FindFirst(Pos.Branch.Api.Security.BranchPosClaimTypes.EmployeeId)!);
        claims.AddClaim(new(Pos.Branch.Api.Security.BranchPosClaimTypes.EmployeeId, "OTHER"));
        Assert.Equal(200, (await fixture.Call(NoticeCopiesRoute, routeValue: "MOVE-1", printJobId: original, principal: other)).Status);
        Assert.Equal(404, (await fixture.Call("GetTransferNoticeReprint", routeValue: NoticeCopyId, principal: other)).Status);
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_reprint_audit;"));
    }
}

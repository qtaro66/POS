using System.Text;
using System.Text.Json.Nodes;
using Microsoft.Data.Sqlite;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Contracts.Ordering;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private const string NoticeHistoryRoute = "GetBranchTableChangeNoticeAttempts";
    private static string HistoryQuery(string cursor, int limit = 1) => $"?limit={limit}&cursor={Uri.EscapeDataString(cursor)}";
    private static async Task SeedNoticeHistory(Fixture fixture, int count = 3)
    {
        await CaptureRuntimeNotices(fixture); await SeedRecoveryCashier(fixture);
        using var provider = RecoveryProvider(fixture, new RecoveryRenderer(), new RecoveryAdapter(before: (_, _, _) => throw new IOException("Synthetic")), new RecoveryClock(), "NOTICE-CASHIER");
        await RecoveryCycle(provider, "NOTICE-CASHIER");
        for (var index = 1; index < count; index++) await AppendNoticeHistory(fixture, "HISTORY-" + index);
    }
    private static Task AppendNoticeHistory(Fixture fixture, string id) => fixture.Execute($"""
        INSERT INTO transfer_notice_attempts(attempt_id,print_job_id,printer_id,lease_id,payload_sha256,status,started_at,finished_at)
        SELECT '{id}',print_job_id,printer_id,lease_id,payload_sha256,'Failed',started_at,finished_at
        FROM transfer_notice_attempts ORDER BY rowid LIMIT 1;
        """);
    private static string ChangeNoticeHistoryCursor(string text, Action<JsonObject> change)
    {
        var base64 = text.Replace('-', '+').Replace('_', '/'); base64 = base64.PadRight(base64.Length + (4 - base64.Length % 4) % 4, '=');
        var value = JsonNode.Parse(Encoding.UTF8.GetString(Convert.FromBase64String(base64)))!.AsObject(); change(value);
        return Convert.ToBase64String(Encoding.UTF8.GetBytes(value.ToJsonString())).TrimEnd('=').Replace('+', '-').Replace('/', '_');
    }

    [Fact]
    public async Task Notice_attempt_history_pages_real_safe_retries_in_recording_order_without_mutation_or_private_fields()
    {
        await using var fixture = await Fixture.CreateAsync(); await SetupNoticeRetryRuntime(fixture);
        var clock = new RecoveryClock(); var calls = 0;
        using (var provider = RecoveryProvider(fixture, new RecoveryRenderer(), new RecoveryAdapter(before: (_, _, _) => ++calls < 3 ? throw new IOException("PRIVATE") : Task.CompletedTask), clock, "NOTICE-CASHIER"))
        {
            for (var index = 0; index < 3; index++) { await RecoveryCycle(provider, "NOTICE-CASHIER"); clock.Advance(TimeSpan.FromSeconds(1)); }
        }
        var job = await InspectionCashierJob(fixture); var business = await RecoveryBusinessSnapshot(fixture);
        var ids = new List<string>(); string? cursor = null;
        for (var index = 0; index < 3; index++)
        {
            var page = await fixture.Call(NoticeHistoryRoute, routeValue: "MOVE-1", printJobId: job, principal: CancelPaymentPrincipal(), query: cursor is null ? "?limit=1" : HistoryQuery(cursor));
            Assert.Equal(200, page.Status); Assert.Equal("no-store", page.CacheControl);
            Assert.Equal(3, page.Body.GetProperty("totalCount").GetInt32());
            var attempt = Assert.Single(page.Body.GetProperty("items").EnumerateArray());
            Assert.Equal(index == 0 ? "PrintDispatched" : "Failed", attempt.GetProperty("status").GetString());
            ids.Add(attempt.GetProperty("printAttemptId").GetString()!);
            foreach (var hidden in new[] { "PRIVATE", "printerId", "lease", "worker", "payload", "host", "employeeId", "errorCode" }) Assert.DoesNotContain(hidden, page.Body.GetRawText());
            cursor = page.Body.GetProperty("nextCursor").GetString();
            Assert.Equal(index < 2, cursor is not null);
        }
        Assert.Equal(3, ids.Distinct().Count()); Assert.Equal(business, await RecoveryBusinessSnapshot(fixture));
        Assert.Equal("3", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_attempts;"));
    }

    [Fact]
    public async Task Notice_attempt_history_high_water_excludes_appended_attempts_until_refresh()
    {
        await using var fixture = await Fixture.CreateAsync(); await SeedNoticeHistory(fixture, 2);
        var job = await InspectionCashierJob(fixture);
        var first = await fixture.Call(NoticeHistoryRoute, routeValue: "MOVE-1", printJobId: job, principal: CancelPaymentPrincipal(), query: "?limit=1");
        Assert.Equal(200, first.Status); var cursor = first.Body.GetProperty("nextCursor").GetString()!;
        await AppendNoticeHistory(fixture, "NEW-AFTER-FIRST-PAGE");
        var second = await fixture.Call(NoticeHistoryRoute, routeValue: "MOVE-1", printJobId: job, principal: CancelPaymentPrincipal(), query: HistoryQuery(cursor));
        Assert.Equal(200, second.Status); Assert.Equal(2, second.Body.GetProperty("totalCount").GetInt32());
        Assert.DoesNotContain("NEW-AFTER-FIRST-PAGE", second.Body.GetRawText()); Assert.Null(second.Body.GetProperty("nextCursor").GetString());
        var fresh = await fixture.Call(NoticeHistoryRoute, routeValue: "MOVE-1", printJobId: job, principal: CancelPaymentPrincipal(), query: "?limit=1");
        Assert.Equal(3, fresh.Body.GetProperty("totalCount").GetInt32());
        Assert.Equal("NEW-AFTER-FIRST-PAGE", fresh.Body.GetProperty("items")[0].GetProperty("printAttemptId").GetString());
    }

    [Fact]
    public async Task Notice_attempt_history_empty_job_is_not_missing_and_reads_do_not_prepare_claim_or_retry()
    {
        await using var fixture = await Fixture.CreateAsync(); await CaptureRuntimeNotices(fixture);
        var page = await fixture.Call(NoticeHistoryRoute, routeValue: "MOVE-1", printJobId: await InspectionCashierJob(fixture), principal: CancelPaymentPrincipal());
        Assert.Equal(200, page.Status); Assert.Equal(0, page.Body.GetProperty("totalCount").GetInt32());
        Assert.Empty(page.Body.GetProperty("items").EnumerateArray()); Assert.Null(page.Body.GetProperty("nextCursor").GetString());
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_payloads;"));
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_leases;"));
    }

    [Theory]
    [InlineData("?limit=0")]
    [InlineData("?limit=51")]
    [InlineData("?limit=01")]
    [InlineData("?limit=1&limit=2")]
    [InlineData("?limit=+1")]
    [InlineData("?limit=abc")]
    [InlineData("?Limit=1")]
    [InlineData("?offset=1")]
    [InlineData("?cursor=")]
    [InlineData("?cursor=bad%3D")]
    [InlineData("?cursor=not_json")]
    public async Task Notice_attempt_history_rejects_noncanonical_queries_and_bad_cursors(string query)
    {
        await using var fixture = await Fixture.CreateAsync(); await CaptureRuntimeNotices(fixture);
        var page = await fixture.Call(NoticeHistoryRoute, routeValue: "MOVE-1", printJobId: await InspectionCashierJob(fixture), principal: CancelPaymentPrincipal(), query: query);
        Assert.Equal(400, page.Status); Assert.Equal("InvalidTransferNoticeAttemptsRequest", page.Body.GetProperty("errorCode").GetString());
    }

    [Fact]
    public async Task Notice_attempt_history_guards_identity_role_https_branch_and_exact_parent_job()
    {
        await using var fixture = await Fixture.CreateAsync(); await SeedNoticeHistory(fixture);
        var job = await InspectionCashierJob(fixture);
        Assert.Equal(401, (await fixture.Call(NoticeHistoryRoute, routeValue: "MOVE-1", printJobId: job, principal: new System.Security.Claims.ClaimsPrincipal())).Status);
        Assert.Equal(403, (await fixture.Call(NoticeHistoryRoute, routeValue: "MOVE-1", printJobId: job, principal: CancelPaymentPrincipal("Mobile"))).Status);
        Assert.Equal(400, (await fixture.Call(NoticeHistoryRoute, routeValue: "MOVE-1", printJobId: job, principal: CancelPaymentPrincipal(), https: false)).Status);
        foreach (var page in new[]
        {
            await fixture.Call(NoticeHistoryRoute, routeValue: "MOVE-1", printJobId: job, principal: CancelPaymentPrincipal(branch: "BRANCH-02")),
            await fixture.Call(NoticeHistoryRoute, routeValue: "OTHER-MOVE", printJobId: job, principal: CancelPaymentPrincipal()),
            await fixture.Call(NoticeHistoryRoute, routeValue: "MOVE-1", printJobId: (await fixture.Scalar("SELECT print_job_id FROM print_jobs LIMIT 1;")), principal: CancelPaymentPrincipal())
        }) { Assert.Equal(404, page.Status); Assert.Equal("TransferNoticeAttemptsNotFound", page.Body.GetProperty("errorCode").GetString()); }
    }

    [Theory]
    [InlineData("Version")]
    [InlineData("Scope")]
    [InlineData("High")]
    [InlineData("Before")]
    [InlineData("Extra")]
    [InlineData("Limit")]
    [InlineData("Cookie")]
    public async Task Notice_attempt_history_rejects_modified_cursor_metadata(string field)
    {
        await using var fixture = await Fixture.CreateAsync(); await SeedNoticeHistory(fixture);
        var job = await InspectionCashierJob(fixture);
        var first = await fixture.Call(NoticeHistoryRoute, routeValue: "MOVE-1", printJobId: job, principal: CancelPaymentPrincipal(), query: "?limit=1");
        var cursor = ChangeNoticeHistoryCursor(first.Body.GetProperty("nextCursor").GetString()!, body =>
        { if (field == "Scope") body[field] = "FOREIGN"; else body[field] = field == "High" ? long.MaxValue : field == "Before" ? 0 : 999; });
        Assert.Equal(400, (await fixture.Call(NoticeHistoryRoute, routeValue: "MOVE-1", printJobId: job, principal: CancelPaymentPrincipal(), query: HistoryQuery(cursor))).Status);
    }

    [Fact]
    public async Task Notice_attempt_history_binds_cursor_limit_job_and_schema_cookie()
    {
        await using var fixture = await Fixture.CreateAsync(); await SeedNoticeHistory(fixture);
        var job = await InspectionCashierJob(fixture);
        var first = await fixture.Call(NoticeHistoryRoute, routeValue: "MOVE-1", printJobId: job, principal: CancelPaymentPrincipal(), query: "?limit=1");
        var cursor = first.Body.GetProperty("nextCursor").GetString()!;
        Assert.Equal(400, (await fixture.Call(NoticeHistoryRoute, routeValue: "MOVE-1", printJobId: job, principal: CancelPaymentPrincipal(), query: HistoryQuery(cursor, 2))).Status);
        var other = await fixture.Scalar("SELECT print_job_id FROM transfer_notice_outbox WHERE target_station_id IS NOT NULL;");
        Assert.Equal(400, (await fixture.Call(NoticeHistoryRoute, routeValue: "MOVE-1", printJobId: other, principal: CancelPaymentPrincipal(), query: HistoryQuery(cursor))).Status);
        await fixture.Execute("CREATE INDEX synthetic_history_cookie ON transfer_notice_attempts(finished_at);");
        Assert.Equal(400, (await fixture.Call(NoticeHistoryRoute, routeValue: "MOVE-1", printJobId: job, principal: CancelPaymentPrincipal(), query: HistoryQuery(cursor))).Status);
        Assert.Equal(200, (await fixture.Call(NoticeHistoryRoute, routeValue: "MOVE-1", printJobId: job, principal: CancelPaymentPrincipal())).Status);
    }

    [Fact]
    public async Task Notice_attempt_history_invalid_evidence_and_missing_schema_are_unavailable_without_repair()
    {
        await using var fixture = await Fixture.CreateAsync(); await SeedNoticeHistory(fixture, 1);
        var job = await InspectionCashierJob(fixture);
        await fixture.Execute("DROP TRIGGER transfer_notice_attempt_terminal; UPDATE transfer_notice_attempts SET finished_at='PRIVATE-invalid-time';");
        var page = await fixture.Call(NoticeHistoryRoute, routeValue: "MOVE-1", printJobId: job, principal: CancelPaymentPrincipal());
        Assert.Equal(503, page.Status); Assert.Equal("TransferNoticeAttemptsUnavailable", page.Body.GetProperty("errorCode").GetString());
        Assert.DoesNotContain("PRIVATE", page.Body.GetRawText());
        Assert.Equal("PRIVATE-invalid-time", await fixture.Scalar("SELECT finished_at FROM transfer_notice_attempts;"));
        await fixture.Execute("DROP TABLE transfer_notice_attempts;");
        Assert.Equal(503, (await fixture.Call(NoticeHistoryRoute, routeValue: "MOVE-1", printJobId: job, principal: CancelPaymentPrincipal())).Status);
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM sqlite_master WHERE name='transfer_notice_attempts';"));
    }

    [Fact]
    public async Task Notice_attempt_history_readonly_missing_file_and_cancellation_do_not_create_or_modify_storage()
    {
        await using var fixture = await Fixture.CreateAsync(); await CaptureRuntimeNotices(fixture);
        var missing = fixture.Path + ".missing"; var job = await InspectionCashierJob(fixture);
        await Assert.ThrowsAsync<SqliteException>(() => new SqliteTableSessionCommandStore(missing).ReadTransferNoticeAttemptsAsync("BRANCH-01", "MOVE-1", job, new()));
        Assert.False(File.Exists(missing));
        using var cancelled = new CancellationTokenSource(); cancelled.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => new SqliteTableSessionCommandStore(fixture.Path).ReadTransferNoticeAttemptsAsync("BRANCH-01", "MOVE-1", job, new(), cancelled.Token));
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_attempts;"));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Notice_attempt_history_cursor_cannot_use_another_jobs_recording_as_an_anchor(bool highAnchor)
    {
        await using var fixture = await Fixture.CreateAsync(); await SeedNoticeHistory(fixture); await SeedRuntimePrinter(fixture);
        using (var runtime = RecoveryProvider(fixture, new RecoveryRenderer(), new RecoveryAdapter(), new RecoveryClock(), "NOTICE-KITCHEN"))
        { await RecoveryCycle(runtime, "NOTICE-KITCHEN"); await RecoveryCycle(runtime, "NOTICE-KITCHEN"); }
        var foreignRow = long.Parse((await fixture.Scalar("SELECT MAX(rowid) FROM transfer_notice_attempts;"))!, System.Globalization.CultureInfo.InvariantCulture);
        await AppendNoticeHistory(fixture, "LATEST-CASHIER");
        var job = await InspectionCashierJob(fixture);
        var first = await fixture.Call(NoticeHistoryRoute, routeValue: "MOVE-1", printJobId: job, principal: CancelPaymentPrincipal(), query: "?limit=1");
        var cursor = ChangeNoticeHistoryCursor(first.Body.GetProperty("nextCursor").GetString()!, value =>
        { if (highAnchor) { value["High"] = foreignRow; value["Before"] = 1; } else value["Before"] = foreignRow; });
        Assert.Equal(400, (await fixture.Call(NoticeHistoryRoute, routeValue: "MOVE-1", printJobId: job, principal: CancelPaymentPrincipal(), query: HistoryQuery(cursor))).Status);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Notice_attempt_history_rejects_noncanonical_or_duplicate_json_in_cursor(bool duplicate)
    {
        await using var fixture = await Fixture.CreateAsync(); await SeedNoticeHistory(fixture);
        var job = await InspectionCashierJob(fixture);
        var first = await fixture.Call(NoticeHistoryRoute, routeValue: "MOVE-1", printJobId: job, principal: CancelPaymentPrincipal(), query: "?limit=1");
        var encoded = first.Body.GetProperty("nextCursor").GetString()!.Replace('-', '+').Replace('_', '/'); encoded = encoded.PadRight(encoded.Length + (4 - encoded.Length % 4) % 4, '=');
        var json = Encoding.UTF8.GetString(Convert.FromBase64String(encoded));
        json = duplicate ? json.Replace("\"Version\":1", "\"Version\":1,\"Version\":1") : " " + json;
        var cursor = Convert.ToBase64String(Encoding.UTF8.GetBytes(json)).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        Assert.Equal(400, (await fixture.Call(NoticeHistoryRoute, routeValue: "MOVE-1", printJobId: job, principal: CancelPaymentPrincipal(), query: HistoryQuery(cursor))).Status);
    }

    [Fact]
    public async Task Notice_attempt_history_observes_an_active_attempt_then_its_committed_terminal_state_on_refresh()
    {
        await using var fixture = await Fixture.CreateAsync(); await CaptureRuntimeNotices(fixture); await SeedRecoveryCashier(fixture);
        var entered = RecoverySignal(); var release = RecoverySignal();
        using var runtime = RecoveryProvider(fixture, new RecoveryRenderer(), new RecoveryAdapter(before: async (_, _, token) =>
        { entered.TrySetResult(); await release.Task.WaitAsync(token); }), new RecoveryClock(), "NOTICE-CASHIER");
        var cycle = RecoveryCycle(runtime, "NOTICE-CASHIER");
        var job = await InspectionCashierJob(fixture);
        try
        {
            await entered.Task.WaitAsync(RuntimeRecoveryWait);
            var active = await fixture.Call(NoticeHistoryRoute, routeValue: "MOVE-1", printJobId: job, principal: CancelPaymentPrincipal());
            Assert.Equal(200, active.Status); Assert.Equal("Connecting", active.Body.GetProperty("items")[0].GetProperty("status").GetString());
            Assert.Equal(System.Text.Json.JsonValueKind.Null, active.Body.GetProperty("items")[0].GetProperty("finishedAt").ValueKind);
        }
        finally { release.TrySetResult(); await cycle.WaitAsync(RuntimeRecoveryWait); }
        var finished = await fixture.Call(NoticeHistoryRoute, routeValue: "MOVE-1", printJobId: job, principal: CancelPaymentPrincipal());
        Assert.Equal(200, finished.Status); Assert.Equal("PrintDispatched", finished.Body.GetProperty("items")[0].GetProperty("status").GetString());
        Assert.Equal(1, finished.Body.GetProperty("totalCount").GetInt32());
    }

    [Theory]
    [InlineData(-1)]
    [InlineData(0)]
    public async Task Notice_attempt_history_invalid_recording_positions_fail_closed_without_repair(int row)
    {
        await using var fixture = await Fixture.CreateAsync(); await SeedNoticeHistory(fixture, 1);
        await fixture.Execute($"DROP TRIGGER transfer_notice_attempt_terminal; UPDATE transfer_notice_attempts SET rowid={row};");
        var page = await fixture.Call(NoticeHistoryRoute, routeValue: "MOVE-1", printJobId: await InspectionCashierJob(fixture), principal: CancelPaymentPrincipal());
        Assert.Equal(503, page.Status); Assert.Equal("TransferNoticeAttemptsUnavailable", page.Body.GetProperty("errorCode").GetString());
        Assert.Equal(row.ToString(System.Globalization.CultureInfo.InvariantCulture), await fixture.Scalar("SELECT rowid FROM transfer_notice_attempts;"));
    }
}

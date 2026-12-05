using Microsoft.Data.Sqlite;
using Pos.Branch.Api.Printing;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private static async Task<string> InspectionCashierJob(Fixture fixture) =>
        (await fixture.Scalar("SELECT print_job_id FROM transfer_notice_outbox WHERE target_station_id IS NULL;"))!;

    [Fact]
    public async Task Notice_inspection_queued_projection_is_read_only_and_existing_status_contract_is_unchanged()
    {
        await using var fixture = await Fixture.CreateAsync(); await CaptureRuntimeNotices(fixture);
        var job = await InspectionCashierJob(fixture); var business = await RecoveryBusinessSnapshot(fixture);
        var result = await fixture.Call("GetBranchTableChangeNoticeInspection", routeValue: "MOVE-1", printJobId: job, principal: CancelPaymentPrincipal());
        Assert.Equal(200, result.Status); Assert.Equal("no-store", result.CacheControl);
        Assert.Equal(job, result.Body.GetProperty("printJobId").GetString());
        Assert.Equal("SESSION-1", result.Body.GetProperty("tableSessionId").GetString());
        Assert.Equal("TRF-000001", result.Body.GetProperty("transferEventId").GetString());
        Assert.Equal("PrintQueued", result.Body.GetProperty("status").GetString());
        Assert.Equal(0, result.Body.GetProperty("attemptCount").GetInt32());
        Assert.Equal(System.Text.Json.JsonValueKind.Null, result.Body.GetProperty("latestAttempt").ValueKind);
        Assert.Equal(business, await RecoveryBusinessSnapshot(fixture));
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_payloads;"));
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_leases;"));
        var original = await fixture.Call("GetBranchTableChangeNotices", routeValue: "MOVE-1", principal: CancelPaymentPrincipal());
        Assert.DoesNotContain("latestAttempt", original.Body.GetRawText());
    }

    [Theory]
    [InlineData("Connecting")]
    [InlineData("Dispatching")]
    [InlineData("Failed")]
    [InlineData("Unknown")]
    [InlineData("PrintDispatched")]
    public async Task Notice_inspection_projects_real_runtime_attempt_boundaries_without_private_diagnostics(string state)
    {
        await using var fixture = await Fixture.CreateAsync(); await CaptureRuntimeNotices(fixture); await SeedRecoveryCashier(fixture);
        await fixture.Execute("UPDATE printer_profiles SET maximum_automatic_retries_before_send=2;");
        var job = await InspectionCashierJob(fixture); var business = await RecoveryBusinessSnapshot(fixture);
        var entered = RecoverySignal(); var release = RecoverySignal();
        var adapter = new RecoveryAdapter(before: async (_, _, token) =>
        {
            if (state == "Connecting") { entered.TrySetResult(); await release.Task.WaitAsync(token); }
            if (state == "Failed") throw new IOException("PRIVATE-DIAGNOSTIC");
        }, after: async (_, _, token) =>
        {
            if (state == "Dispatching") { entered.TrySetResult(); await release.Task.WaitAsync(token); }
            if (state == "Unknown") throw new IOException("PRIVATE-DIAGNOSTIC");
        });
        using var provider = RecoveryProvider(fixture, new RecoveryRenderer(), adapter, new RecoveryClock(), "NOTICE-CASHIER");
        var cycle = RecoveryCycle(provider, "NOTICE-CASHIER");
        try
        {
            if (state is "Connecting" or "Dispatching") await entered.Task.WaitAsync(RuntimeRecoveryWait);
            else Assert.Equal(PrintPollingCycleDisposition.Processed, (await cycle).Disposition);
            var result = await fixture.Call("GetBranchTableChangeNoticeInspection", routeValue: "MOVE-1", printJobId: job, principal: CancelPaymentPrincipal());
            Assert.Equal(200, result.Status); Assert.Equal("no-store", result.CacheControl);
            Assert.Equal(1, result.Body.GetProperty("attemptCount").GetInt32());
            var latest = result.Body.GetProperty("latestAttempt");
            Assert.Equal(state, latest.GetProperty("status").GetString());
            Assert.Equal(state == "Failed", latest.GetProperty("automaticRetryAllowed").GetBoolean());
            Assert.Equal(state is "Connecting" or "Failed", latest.GetProperty("firstByteAt").ValueKind == System.Text.Json.JsonValueKind.Null);
            Assert.Equal(state is "Connecting" or "Dispatching", latest.GetProperty("finishedAt").ValueKind == System.Text.Json.JsonValueKind.Null);
            foreach (var hidden in new[] { "PRIVATE", "printerId", "host", "lease", "worker", "payload", "employeeId", "errorCode" })
                Assert.DoesNotContain(hidden, result.Body.GetRawText());
            Assert.Equal(business, await RecoveryBusinessSnapshot(fixture));
        }
        finally { release.TrySetResult(); await cycle.WaitAsync(RuntimeRecoveryWait); }
    }

    [Fact]
    public async Task Notice_inspection_guards_role_https_query_and_exact_parent_branch_job_binding()
    {
        await using var fixture = await Fixture.CreateAsync(); await CaptureRuntimeNotices(fixture);
        var job = await InspectionCashierJob(fixture);
        const string route = "GetBranchTableChangeNoticeInspection";
        Assert.Equal(401, (await fixture.Call(route, routeValue: "MOVE-1", printJobId: job, principal: new System.Security.Claims.ClaimsPrincipal())).Status);
        Assert.Equal(403, (await fixture.Call(route, routeValue: "MOVE-1", printJobId: job, principal: CancelPaymentPrincipal("Mobile"))).Status);
        Assert.Equal(403, (await fixture.Call(route, routeValue: "MOVE-1", printJobId: job, principal: CancelPaymentPrincipal("Unknown"))).Status);
        Assert.Equal(400, (await fixture.Call(route, routeValue: "MOVE-1", printJobId: job, principal: CancelPaymentPrincipal(), https: false)).Status);
        Assert.Equal(400, (await fixture.Call(route, routeValue: "MOVE-1", printJobId: job, principal: CancelPaymentPrincipal(), query: "?limit=1")).Status);
        Assert.Equal(400, (await fixture.Call(route, routeValue: "MOVE-1", printJobId: "bad\njob", principal: CancelPaymentPrincipal())).Status);
        foreach (var result in new[]
        {
            await fixture.Call(route, routeValue: "MOVE-1", printJobId: job, principal: CancelPaymentPrincipal(branch: "BRANCH-02")),
            await fixture.Call(route, routeValue: "OTHER-MOVE", printJobId: job, principal: CancelPaymentPrincipal()),
            await fixture.Call(route, routeValue: "MOVE-1", printJobId: (await fixture.Scalar("SELECT print_job_id FROM print_jobs LIMIT 1;")), principal: CancelPaymentPrincipal())
        })
        { Assert.Equal(404, result.Status); Assert.Equal("TransferNoticeInspectionNotFound", result.Body.GetProperty("errorCode").GetString()); Assert.Equal("no-store", result.CacheControl); }
    }

    [Fact]
    public async Task Notice_inspection_counts_recorded_attempts_and_returns_latest_without_requeueing_or_rendering()
    {
        await using var fixture = await Fixture.CreateAsync(); await CaptureRuntimeNotices(fixture); await SeedRecoveryCashier(fixture);
        var clock = new RecoveryClock(); var job = await InspectionCashierJob(fixture);
        using (var failed = RecoveryProvider(fixture, new RecoveryRenderer(), new RecoveryAdapter(before: (_, _, _) => throw new IOException("Synthetic")), clock, "NOTICE-CASHIER"))
            await RecoveryCycle(failed, "NOTICE-CASHIER");
        // Synthetic history fixture only: no retry-enqueue production path is added.
        await fixture.Execute("UPDATE transfer_notice_outbox SET status='PrintQueued' WHERE target_station_id IS NULL;");
        clock.Advance(TimeSpan.FromSeconds(1));
        using (var finished = RecoveryProvider(fixture, new RecoveryRenderer(forbidden: true), new RecoveryAdapter(), clock, "NOTICE-CASHIER"))
            Assert.Equal(PrintPollingCycleDisposition.Processed, (await RecoveryCycle(finished, "NOTICE-CASHIER")).Disposition);
        var result = await fixture.Call("GetBranchTableChangeNoticeInspection", routeValue: "MOVE-1", printJobId: job, principal: CancelPaymentPrincipal());
        Assert.Equal(200, result.Status); Assert.Equal(2, result.Body.GetProperty("attemptCount").GetInt32());
        Assert.Equal("PrintDispatched", result.Body.GetProperty("latestAttempt").GetProperty("status").GetString());
        Assert.Equal("2", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_attempts;"));
    }

    [Theory]
    [InlineData("not-a-time")]
    [InlineData("2026-12-05")]
    [InlineData("2026-12-05T11:59:59Z")]
    [InlineData("2026-12-05T19:00:00+07:00")]
    public async Task Notice_inspection_rejects_corrupt_or_non_utc_evidence_without_repair(string finishedAt)
    {
        await using var fixture = await Fixture.CreateAsync(); await CaptureRuntimeNotices(fixture); await SeedRecoveryCashier(fixture);
        using (var runtime = RecoveryProvider(fixture, new RecoveryRenderer(), new RecoveryAdapter(), new RecoveryClock(), "NOTICE-CASHIER"))
            await RecoveryCycle(runtime, "NOTICE-CASHIER");
        await fixture.Execute($"DROP TRIGGER transfer_notice_attempt_terminal; UPDATE transfer_notice_attempts SET finished_at='{finishedAt}';");
        var result = await fixture.Call("GetBranchTableChangeNoticeInspection", routeValue: "MOVE-1", printJobId: await InspectionCashierJob(fixture), principal: CancelPaymentPrincipal());
        Assert.Equal(503, result.Status); Assert.Equal("TransferNoticeInspectionUnavailable", result.Body.GetProperty("errorCode").GetString());
        Assert.Equal(finishedAt, await fixture.Scalar("SELECT finished_at FROM transfer_notice_attempts;"));
    }

    [Fact]
    public async Task Notice_inspection_unavailable_schema_is_sanitized_and_query_does_not_create_missing_database()
    {
        await using var fixture = await Fixture.CreateAsync(); await CaptureRuntimeNotices(fixture);
        var job = await InspectionCashierJob(fixture);
        await fixture.Execute("DROP TABLE transfer_notice_attempts;");
        var result = await fixture.Call("GetBranchTableChangeNoticeInspection", routeValue: "MOVE-1", printJobId: job, principal: CancelPaymentPrincipal());
        Assert.Equal(503, result.Status); Assert.DoesNotContain("SQLite", result.Body.GetRawText());
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM sqlite_master WHERE name='transfer_notice_attempts';"));
        var missing = fixture.Path + ".missing";
        await Assert.ThrowsAsync<SqliteException>(() => new SqliteTableSessionCommandStore(missing).ReadTransferNoticeInspectionAsync("BRANCH-01", "MOVE-1", job));
        Assert.False(File.Exists(missing));
    }

    [Fact]
    public async Task Notice_inspection_rejects_a_real_job_of_another_accepted_move_in_the_same_branch()
    {
        await using var fixture = await Fixture.CreateAsync(); await CaptureRuntimeNotices(fixture);
        var firstJob = await InspectionCashierJob(fixture);
        var second = new
        {
            schemaVersion = 1,
            context = Context("MOVE-2", "SESSION-1"),
            expectedVersion = 2,
            destinationTableId = "A01",
            reason = "Return",
            notificationSelections = (object?)null
        };
        Assert.Equal(200, (await fixture.Call("ChangeBranchTable", second, principal: CancelPaymentPrincipal())).Status);
        Assert.Equal(404, (await fixture.Call("GetBranchTableChangeNoticeInspection", routeValue: "MOVE-2", printJobId: firstJob, principal: CancelPaymentPrincipal())).Status);
        Assert.Equal(200, (await fixture.Call("GetBranchTableChangeNoticeInspection", routeValue: "MOVE-1", printJobId: firstJob, principal: CancelPaymentPrincipal())).Status);
    }
}

using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Pos.Branch.Api.Printing;
using Pos.Printing.Abstractions;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private static async Task SetupNoticeRetryRuntime(Fixture fixture)
    {
        await CaptureRuntimeNotices(fixture); await SeedRecoveryCashier(fixture);
        await fixture.Execute("UPDATE printer_profiles SET maximum_automatic_retries_before_send=2;");
    }

    [Fact]
    public async Task Notice_retry_runtime_restart_reuses_spool_at_due_time_and_inspection_distinguishes_queued_retry()
    {
        await using var fixture = await Fixture.CreateAsync(); await SetupNoticeRetryRuntime(fixture);
        var clock = new RecoveryClock(); var renderer = new RecoveryRenderer();
        var failedAdapter = new RecoveryAdapter(before: (_, _, _) => throw new IOException("Synthetic before-byte failure"));
        var business = await RecoveryBusinessSnapshot(fixture);
        using (var first = RecoveryProvider(fixture, renderer, failedAdapter, clock, "NOTICE-CASHIER"))
            Assert.Equal(PrintPollingCycleDisposition.Processed, (await RecoveryCycle(first, "NOTICE-CASHIER")).Disposition);
        var hash = await fixture.Scalar("SELECT payload_sha256 FROM transfer_notice_payloads;");
        var probe = new RecoveryProbe(PrinterCondition.PaperOut); var forbidden = new RecoveryRenderer(forbidden: true); var adapter = new RecoveryAdapter();
        using var restarted = RecoveryProvider(fixture, forbidden, adapter, clock, "NOTICE-CASHIER", probe);
        clock.Advance(TimeSpan.FromMilliseconds(999));
        Assert.Equal(PrintPollingCycleDisposition.NoWork, (await RecoveryCycle(restarted, "NOTICE-CASHIER")).Disposition);
        clock.Advance(TimeSpan.FromMilliseconds(1));
        Assert.Equal(PrintPollingCycleDisposition.Blocked, (await RecoveryCycle(restarted, "NOTICE-CASHIER")).Disposition);
        Assert.Empty(adapter.Calls);
        var inspection = await fixture.Call("GetBranchTableChangeNoticeInspection", routeValue: "MOVE-1", printJobId: await InspectionCashierJob(fixture), principal: CancelPaymentPrincipal());
        Assert.Equal(200, inspection.Status); Assert.Equal("no-store", inspection.CacheControl);
        Assert.Equal("PrintQueued", inspection.Body.GetProperty("status").GetString());
        Assert.Equal(1, inspection.Body.GetProperty("attemptCount").GetInt32());
        Assert.Equal("Failed", inspection.Body.GetProperty("latestAttempt").GetProperty("status").GetString());
        Assert.True(inspection.Body.GetProperty("latestAttempt").GetProperty("automaticRetryAllowed").GetBoolean());
        probe.Condition = PrinterCondition.Ready;
        Assert.Equal(PrintPollingCycleDisposition.Processed, (await RecoveryCycle(restarted, "NOTICE-CASHIER")).Disposition);
        Assert.Equal(PrintPollingCycleDisposition.NoWork, (await RecoveryCycle(restarted, "NOTICE-CASHIER")).Disposition);
        Assert.Equal(hash, Assert.Single(adapter.Sent).Hash); Assert.Equal(0, forbidden.Calls); Assert.Equal(1, renderer.Calls);
        Assert.Equal("2", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_attempts;"));
        Assert.Equal(business, await RecoveryBusinessSnapshot(fixture));
    }

    [Fact]
    public async Task Notice_retry_runtime_hosted_lane_applies_backoff_and_stops_at_captured_budget()
    {
        await using var fixture = await Fixture.CreateAsync(); await SetupNoticeRetryRuntime(fixture);
        var clock = new RecoveryClock(); var renderer = new RecoveryRenderer(); var finished = RecoverySignal(); var processed = 0;
        var adapter = new RecoveryAdapter(before: (_, _, _) => throw new IOException("Synthetic before-byte failure"));
        var services = RecoveryServices(fixture, renderer, adapter, clock, ["NOTICE-CASHIER"]);
        ObserveRecoveryCycles(services, (_, result) =>
        {
            if (result.Disposition != PrintPollingCycleDisposition.Processed) return;
            // Each durable cycle has stopped its heartbeat before virtual time advances.
            clock.Advance(TimeSpan.FromSeconds(1));
            if (Interlocked.Increment(ref processed) == 3) finished.TrySetResult();
        });
        using var provider = services.BuildServiceProvider(); provider.GetRequiredService<IStartupValidator>().Validate(); var hosted = RecoveryHosted(provider);
        try { await hosted.StartAsync(CancellationToken.None); await finished.Task.WaitAsync(RuntimeRecoveryWait); }
        finally { await StopRecoveryHosted(hosted); }
        Assert.Equal(3, adapter.Calls.Count); Assert.Empty(adapter.Sent); Assert.Equal(1, renderer.Calls);
        Assert.Equal("3", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_attempts WHERE status='Failed';"));
        Assert.Equal("0", await fixture.Scalar("SELECT automatic_retry_allowed FROM transfer_notice_attempts ORDER BY rowid DESC LIMIT 1;"));
        Assert.Equal(PrintPollingCycleDisposition.NoWork, (await RecoveryCycle(provider, "NOTICE-CASHIER")).Disposition);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Notice_retry_runtime_unknown_never_resends_with_remaining_budget(bool firstByte)
    {
        await using var fixture = await Fixture.CreateAsync(); await SetupNoticeRetryRuntime(fixture);
        var clock = new RecoveryClock();
        IPrintTransportAdapter adapter = firstByte ? new RecoveryAdapter(after: (_, _, _) => throw new IOException("Synthetic after-byte failure")) : new RetryUnobservedAdapter();
        using var provider = RecoveryProvider(fixture, new RecoveryRenderer(), adapter, clock, "NOTICE-CASHIER");
        Assert.Equal(PrintPollingCycleDisposition.Processed, (await RecoveryCycle(provider, "NOTICE-CASHIER")).Disposition);
        clock.Advance(TimeSpan.FromDays(1));
        Assert.Equal(PrintPollingCycleDisposition.NoWork, (await RecoveryCycle(provider, "NOTICE-CASHIER")).Disposition);
        Assert.Equal("Unknown", await fixture.Scalar("SELECT status FROM transfer_notice_attempts;"));
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_attempts;"));
        Assert.Equal("0", await fixture.Scalar("SELECT automatic_retry_allowed FROM transfer_notice_attempts;"));
    }

    [Fact]
    public async Task Notice_retry_runtime_two_instances_cannot_send_the_same_due_retry_twice()
    {
        await using var fixture = await Fixture.CreateAsync(); await SetupNoticeRetryRuntime(fixture);
        var clock = new RecoveryClock();
        using (var original = RecoveryProvider(fixture, new RecoveryRenderer(), new RecoveryAdapter(before: (_, _, _) => throw new IOException("Synthetic")), clock, "NOTICE-CASHIER"))
            await RecoveryCycle(original, "NOTICE-CASHIER");
        clock.Advance(TimeSpan.FromSeconds(1)); var entered = RecoverySignal(); var release = RecoverySignal();
        var firstAdapter = new RecoveryAdapter(after: async (_, _, token) => { entered.TrySetResult(); await release.Task.WaitAsync(token); });
        var secondAdapter = new RecoveryAdapter();
        using var first = RecoveryProvider(fixture, new RecoveryRenderer(forbidden: true), firstAdapter, clock, "NOTICE-CASHIER");
        using var second = RecoveryProvider(fixture, new RecoveryRenderer(forbidden: true), secondAdapter, clock, "NOTICE-CASHIER");
        var active = RecoveryCycle(first, "NOTICE-CASHIER");
        try
        {
            await entered.Task.WaitAsync(RuntimeRecoveryWait);
            Assert.Equal(PrintPollingCycleDisposition.NoWork, (await RecoveryCycle(second, "NOTICE-CASHIER")).Disposition);
            Assert.Empty(secondAdapter.Calls);
            Assert.Equal("2", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_attempts;"));
        }
        finally { release.TrySetResult(); await active.WaitAsync(RuntimeRecoveryWait); }
        Assert.Equal(PrintPollingCycleDisposition.NoWork, (await RecoveryCycle(second, "NOTICE-CASHIER")).Disposition);
        Assert.Single(firstAdapter.Sent); Assert.Empty(secondAdapter.Calls);
    }

    [Fact]
    public async Task Notice_retry_runtime_disabled_notice_composition_leaves_failed_job_until_opt_in_restart()
    {
        await using var fixture = await Fixture.CreateAsync(); await SetupNoticeRetryRuntime(fixture);
        var clock = new RecoveryClock();
        using (var original = RecoveryProvider(fixture, new RecoveryRenderer(), new RecoveryAdapter(before: (_, _, _) => throw new IOException("Synthetic")), clock, "NOTICE-CASHIER"))
            await RecoveryCycle(original, "NOTICE-CASHIER");
        clock.Advance(TimeSpan.FromDays(1)); var adapter = new RecoveryAdapter();
        var configuration = NoticeRuntimeConfiguration(fixture.Path, false); configuration["PrintSpoolPolling:PrinterIds:0"] = "NOTICE-CASHIER";
        using (var disabled = NoticeRuntimeServices(configuration, new RecoveryRenderer(forbidden: true), adapter).BuildServiceProvider())
        {
            disabled.GetRequiredService<IStartupValidator>().Validate();
            Assert.Equal(PrintPollingCycleDisposition.NoWork, (await RecoveryCycle(disabled, "NOTICE-CASHIER")).Disposition);
        }
        Assert.Equal("Failed", await fixture.Scalar("SELECT status FROM transfer_notice_outbox WHERE target_station_id IS NULL;"));
        Assert.Empty(adapter.Calls);
        using var enabled = RecoveryProvider(fixture, new RecoveryRenderer(forbidden: true), adapter, clock, "NOTICE-CASHIER");
        Assert.Equal(PrintPollingCycleDisposition.Processed, (await RecoveryCycle(enabled, "NOTICE-CASHIER")).Disposition);
        Assert.Single(adapter.Sent);
    }

    [Fact]
    public async Task Notice_retry_runtime_profile_drift_stays_failed_until_exact_profile_is_restored()
    {
        await using var fixture = await Fixture.CreateAsync(); await SetupNoticeRetryRuntime(fixture);
        var clock = new RecoveryClock();
        using (var original = RecoveryProvider(fixture, new RecoveryRenderer(), new RecoveryAdapter(before: (_, _, _) => throw new IOException("Synthetic")), clock, "NOTICE-CASHIER"))
            await RecoveryCycle(original, "NOTICE-CASHIER");
        await fixture.Execute("UPDATE printer_profiles SET automatic_retry_backoff_ms=2000;"); clock.Advance(TimeSpan.FromDays(1));
        var adapter = new RecoveryAdapter(); using var provider = RecoveryProvider(fixture, new RecoveryRenderer(forbidden: true), adapter, clock, "NOTICE-CASHIER");
        Assert.Equal(PrintPollingCycleDisposition.NoWork, (await RecoveryCycle(provider, "NOTICE-CASHIER")).Disposition);
        Assert.Empty(adapter.Calls);
        await fixture.Execute("UPDATE printer_profiles SET automatic_retry_backoff_ms=1000;");
        Assert.Equal(PrintPollingCycleDisposition.Processed, (await RecoveryCycle(provider, "NOTICE-CASHIER")).Disposition);
        Assert.Single(adapter.Sent);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Notice_retry_runtime_shutdown_recovery_only_retries_proven_before_send_after_backoff(bool firstByte)
    {
        await using var fixture = await Fixture.CreateAsync(); await SetupNoticeRetryRuntime(fixture);
        var clock = new RecoveryClock(); var entered = RecoverySignal(); var release = RecoverySignal();
        async Task Pause(PrinterProfile _, RenderedPrintPayload __, CancellationToken token) { entered.TrySetResult(); await release.Task.WaitAsync(token); }
        var adapter = new RecoveryAdapter(before: firstByte ? null : Pause, after: firstByte ? Pause : null);
        using (var original = RecoveryProvider(fixture, new RecoveryRenderer(), adapter, clock, "NOTICE-CASHIER"))
        {
            var hosted = RecoveryHosted(original);
            try { await hosted.StartAsync(CancellationToken.None); await entered.Task.WaitAsync(RuntimeRecoveryWait); }
            finally { await StopRecoveryHosted(hosted, release); }
        }
        clock.Advance(TimeSpan.FromMinutes(6)); var restartedAdapter = new RecoveryAdapter();
        using var restarted = RecoveryProvider(fixture, new RecoveryRenderer(forbidden: true), restartedAdapter, clock, "NOTICE-CASHIER");
        Assert.Equal(PrintPollingCycleDisposition.NoWork, (await RecoveryCycle(restarted, "NOTICE-CASHIER")).Disposition);
        clock.Advance(TimeSpan.FromSeconds(1));
        Assert.Equal(firstByte ? PrintPollingCycleDisposition.NoWork : PrintPollingCycleDisposition.Processed, (await RecoveryCycle(restarted, "NOTICE-CASHIER")).Disposition);
        Assert.Equal(firstByte ? 0 : 1, restartedAdapter.Sent.Count);
        Assert.Equal(firstByte ? "1" : "2", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_attempts;"));
    }

    private sealed class RetryUnobservedAdapter : IPrintTransportAdapter
    {
        public PrinterProtocol Protocol => PrinterProtocol.RawTcpEscPos;
        public Task SendAsync(PrinterProfile profile, RenderedPrintPayload payload, IPrintSendObserver observer, CancellationToken token) => Task.CompletedTask;
    }
}

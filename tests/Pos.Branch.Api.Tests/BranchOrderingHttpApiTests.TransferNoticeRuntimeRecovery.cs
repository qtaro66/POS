using System.Collections.Concurrent;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Options;
using Pos.Application.Printing;
using Pos.Branch.Api.Printing;
using Pos.Printing.Abstractions;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private static readonly TimeSpan RuntimeRecoveryWait = TimeSpan.FromSeconds(30);
    private static readonly TimeSpan RuntimeRecoveryLease = TimeSpan.FromMinutes(5);

    [Theory]
    [InlineData(false, "Connecting", "Failed")]
    [InlineData(true, "Dispatching", "Unknown")]
    public async Task Notice_runtime_recovery_shutdown_preserves_attempt_until_restart_expiry_without_resend(bool firstByte, string activeState, string recoveredState)
    {
        await using var fixture = await Fixture.CreateAsync(noticeRuntimeEnabled: true);
        await CaptureRuntimeNotices(fixture); await SeedRecoveryCashier(fixture);
        var business = await RecoveryBusinessSnapshot(fixture);
        var entered = RecoverySignal(); var release = RecoverySignal(); var clock = new RecoveryClock();
        var adapter = new RecoveryAdapter(before: firstByte ? null : Pause, after: firstByte ? Pause : null);
        async Task Pause(PrinterProfile _, RenderedPrintPayload __, CancellationToken token)
        { entered.TrySetResult(); await release.Task.WaitAsync(token); }
        using (var provider = RecoveryProvider(fixture, new RecoveryRenderer(), adapter, clock, "NOTICE-CASHIER"))
        {
            var hosted = RecoveryHosted(provider);
            try
            {
                await hosted.StartAsync(CancellationToken.None);
                await entered.Task.WaitAsync(RuntimeRecoveryWait);
                Assert.Equal(activeState, await fixture.Scalar("SELECT status FROM transfer_notice_attempts;"));
                Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_payloads;"));
                Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_leases;"));
            }
            finally { await StopRecoveryHosted(hosted, release); }
        }
        Assert.Equal(activeState, await fixture.Scalar("SELECT status FROM transfer_notice_attempts;"));
        Assert.Equal(firstByte ? "1" : "0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_attempts WHERE first_byte_at IS NOT NULL;"));
        var hash = await fixture.Scalar("SELECT payload_sha256 FROM transfer_notice_payloads;");
        var restartedAdapter = new RecoveryAdapter(); var forbiddenRenderer = new RecoveryRenderer(forbidden: true);
        using (var restarted = RecoveryProvider(fixture, forbiddenRenderer, restartedAdapter, clock, "NOTICE-CASHIER"))
        {
            // Rebuild composition before expiry: ownership must still fence both queues.
            Assert.Equal(PrintPollingCycleDisposition.NoWork, (await RecoveryCycle(restarted, "NOTICE-CASHIER")).Disposition);
            Assert.Equal(activeState, await fixture.Scalar("SELECT status FROM transfer_notice_attempts;"));
            clock.Advance(TimeSpan.FromMinutes(10));
            Assert.Equal(PrintPollingCycleDisposition.NoWork, (await RecoveryCycle(restarted, "NOTICE-CASHIER")).Disposition);
            Assert.Equal(PrintPollingCycleDisposition.NoWork, (await RecoveryCycle(restarted, "NOTICE-CASHIER")).Disposition);
        }
        Assert.Equal(recoveredState, await fixture.Scalar("SELECT status FROM transfer_notice_attempts;"));
        Assert.Equal("1", await fixture.Scalar($"SELECT COUNT(*) FROM transfer_notice_outbox WHERE target_station_id IS NULL AND status='{recoveredState}';"));
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_attempts WHERE automatic_retry_allowed<>0;"));
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_leases;"));
        Assert.Equal(hash, await fixture.Scalar("SELECT payload_sha256 FROM transfer_notice_payloads;"));
        Assert.Empty(restartedAdapter.Calls); Assert.Equal(0, forbiddenRenderer.Calls);
        Assert.Equal(firstByte ? 1 : 0, adapter.Sent.Count);
        Assert.Equal(business, await RecoveryBusinessSnapshot(fixture));
        var status = await fixture.Call("GetBranchTableChangeNotices", routeValue: "MOVE-1", principal: CancelPaymentPrincipal());
        Assert.Equal(200, status.Status); Assert.Equal("no-store", status.CacheControl);
        Assert.Equal(recoveredState, status.Body.GetProperty("jobs")[0].GetProperty("status").GetString());
    }

    [Fact]
    public async Task Notice_runtime_recovery_shutdown_during_render_releases_pre_attempt_work_for_restart()
    {
        await using var fixture = await Fixture.CreateAsync();
        await CaptureRuntimeNotices(fixture); await SeedRecoveryCashier(fixture);
        var entered = RecoverySignal(); var release = RecoverySignal(); var clock = new RecoveryClock();
        var renderer = new RecoveryRenderer(before: async (_, token) => { entered.TrySetResult(); await release.Task.WaitAsync(token); });
        var firstAdapter = new RecoveryAdapter();
        using (var provider = RecoveryProvider(fixture, renderer, firstAdapter, clock, "NOTICE-CASHIER"))
        {
            var hosted = RecoveryHosted(provider);
            try { await hosted.StartAsync(CancellationToken.None); await entered.Task.WaitAsync(RuntimeRecoveryWait); }
            finally { await StopRecoveryHosted(hosted, release); }
        }
        Assert.Empty(firstAdapter.Calls);
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_leases;"));
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_attempts;"));
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_payloads;"));
        var restartedAdapter = new RecoveryAdapter(); var restartedRenderer = new RecoveryRenderer();
        using var restarted = RecoveryProvider(fixture, restartedRenderer, restartedAdapter, clock, "NOTICE-CASHIER");
        Assert.Equal(PrintPollingCycleDisposition.Processed, (await RecoveryCycle(restarted, "NOTICE-CASHIER")).Disposition);
        Assert.Equal(PrintPollingCycleDisposition.NoWork, (await RecoveryCycle(restarted, "NOTICE-CASHIER")).Disposition);
        Assert.Single(restartedAdapter.Sent); Assert.Equal(1, restartedRenderer.Calls);
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_attempts WHERE status='PrintDispatched';"));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Notice_runtime_recovery_reuses_frozen_spool_after_restart_and_blocks_profile_drift(bool profileDrift)
    {
        await using var fixture = await Fixture.CreateAsync();
        await CaptureRuntimeNotices(fixture); await SeedRecoveryCashier(fixture);
        var renderer = new RecoveryRenderer(); var blockedAdapter = new RecoveryAdapter(); var clock = new RecoveryClock();
        using (var provider = RecoveryProvider(fixture, renderer, blockedAdapter, clock, "NOTICE-CASHIER", new RecoveryProbe(PrinterCondition.PaperOut)))
            Assert.Equal(PrintPollingCycleDisposition.Blocked, (await RecoveryCycle(provider, "NOTICE-CASHIER")).Disposition);
        Assert.Equal(1, renderer.Calls); Assert.Empty(blockedAdapter.Calls);
        var hash = await fixture.Scalar("SELECT payload_sha256 FROM transfer_notice_payloads;");
        var source = await fixture.Scalar("SELECT content_json FROM transfer_notice_outbox WHERE target_station_id IS NULL;");
        await fixture.Execute("UPDATE order_lines SET comment='Later operational edit'; UPDATE master_data_sellable_items SET production_station_id='LATER';");
        if (profileDrift) await fixture.Execute("UPDATE printer_profiles SET printable_width_dots=512 WHERE printer_id='NOTICE-CASHIER';");
        var forbidden = new RecoveryRenderer(forbidden: true); var adapter = new RecoveryAdapter();
        using var restarted = RecoveryProvider(fixture, forbidden, adapter, clock, "NOTICE-CASHIER");
        var result = await RecoveryCycle(restarted, "NOTICE-CASHIER");
        Assert.Equal(profileDrift ? PrintPollingCycleDisposition.Blocked : PrintPollingCycleDisposition.Processed, result.Disposition);
        Assert.Equal(0, forbidden.Calls);
        Assert.Equal(profileDrift ? 0 : 1, adapter.Sent.Count);
        if (!profileDrift) Assert.Equal(hash, Assert.Single(adapter.Sent).Hash);
        Assert.Equal(hash, await fixture.Scalar("SELECT payload_sha256 FROM transfer_notice_payloads;"));
        Assert.Equal(source, await fixture.Scalar("SELECT content_json FROM transfer_notice_outbox WHERE target_station_id IS NULL;"));
        Assert.Equal(profileDrift ? "0" : "1", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_attempts;"));
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_leases;"));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Notice_runtime_recovery_two_instances_fence_both_queues_while_one_printer_is_active(bool holdNotice)
    {
        await using var fixture = await Fixture.CreateAsync();
        await CaptureRuntimeNotices(fixture); await SeedRuntimePrinter(fixture);
        var business = await RecoveryBusinessSnapshot(fixture);
        var entered = RecoverySignal(); var release = RecoverySignal(); var clock = new RecoveryClock();
        var probe = new RecoveryProbe(holdNotice ? PrinterCondition.PaperOut : PrinterCondition.Ready);
        var firstAdapter = new RecoveryAdapter(after: async (_, _, token) => { entered.TrySetResult(); await release.Task.WaitAsync(token); });
        var secondAdapter = new RecoveryAdapter();
        using var first = RecoveryProvider(fixture, new RecoveryRenderer(), firstAdapter, clock, "NOTICE-KITCHEN", probe);
        using var second = RecoveryProvider(fixture, new RecoveryRenderer(), secondAdapter, clock, "NOTICE-KITCHEN");
        Assert.NotEqual(first.GetRequiredService<IPrintWorkerIdentity>().WorkerId, second.GetRequiredService<IPrintWorkerIdentity>().WorkerId);
        if (holdNotice)
        {
            Assert.Equal(PrintPollingCycleDisposition.Blocked, (await RecoveryCycle(first, "NOTICE-KITCHEN")).Disposition);
            probe.Condition = PrinterCondition.Ready;
        }
        var active = RecoveryCycle(first, "NOTICE-KITCHEN");
        try
        {
            await entered.Task.WaitAsync(RuntimeRecoveryWait);
            Assert.Equal(PrintPollingCycleDisposition.NoWork, (await RecoveryCycle(second, "NOTICE-KITCHEN")).Disposition);
            Assert.Empty(secondAdapter.Calls);
            Assert.Equal("1", await fixture.Scalar(holdNotice
                ? "SELECT COUNT(*) FROM transfer_notice_attempts WHERE status='Dispatching';"
                : "SELECT COUNT(*) FROM print_attempts WHERE status='Dispatching';"));
            release.TrySetResult();
            Assert.Equal(PrintPollingCycleDisposition.Processed, (await active.WaitAsync(RuntimeRecoveryWait)).Disposition);
        }
        finally { release.TrySetResult(); await active.WaitAsync(RuntimeRecoveryWait); }
        Assert.Equal(PrintPollingCycleDisposition.Processed, (await RecoveryCycle(second, "NOTICE-KITCHEN")).Disposition);
        Assert.Equal(PrintPollingCycleDisposition.NoWork, (await RecoveryCycle(second, "NOTICE-KITCHEN")).Disposition);
        Assert.Single(firstAdapter.Sent); Assert.Single(secondAdapter.Sent);
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM print_attempts WHERE status='PrintDispatched';"));
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_attempts WHERE status='PrintDispatched';"));
        Assert.Equal(business, await RecoveryBusinessSnapshot(fixture));
    }

    [Fact]
    public async Task Notice_runtime_recovery_hosted_printer_lanes_progress_independently_then_restart_drains_remaining_notice()
    {
        await using var fixture = await Fixture.CreateAsync();
        await CaptureRuntimeNotices(fixture); await SeedRuntimePrinter(fixture); await SeedRecoveryCashier(fixture);
        var kitchenEntered = RecoverySignal(); var kitchenRelease = RecoverySignal(); var cashierCommitted = RecoverySignal();
        var clock = new RecoveryClock();
        var adapter = new RecoveryAdapter(before: async (profile, _, token) =>
        { if (profile.PrinterId == "NOTICE-KITCHEN") { kitchenEntered.TrySetResult(); await kitchenRelease.Task.WaitAsync(token); } });
        var services = RecoveryServices(fixture, new RecoveryRenderer(), adapter, clock, ["NOTICE-KITCHEN", "NOTICE-CASHIER"]);
        ObserveRecoveryCycles(services, (printer, result) =>
        { if (printer == "NOTICE-CASHIER" && result.Disposition == PrintPollingCycleDisposition.Processed) cashierCommitted.TrySetResult(); });
        using (var provider = services.BuildServiceProvider())
        {
            provider.GetRequiredService<IStartupValidator>().Validate(); var hosted = RecoveryHosted(provider);
            try
            {
                await hosted.StartAsync(CancellationToken.None);
                await Task.WhenAll(kitchenEntered.Task, cashierCommitted.Task).WaitAsync(RuntimeRecoveryWait);
                Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_attempts WHERE status='PrintDispatched';"));
                Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM print_attempts WHERE status='Connecting';"));
                Assert.DoesNotContain(adapter.Sent, sent => sent.Printer == "NOTICE-KITCHEN");
            }
            finally { await StopRecoveryHosted(hosted, kitchenRelease); }
        }
        clock.Advance(TimeSpan.FromMinutes(10));
        var restartedAdapter = new RecoveryAdapter();
        using var restarted = RecoveryProvider(fixture, new RecoveryRenderer(), restartedAdapter, clock, "NOTICE-KITCHEN");
        Assert.Equal(PrintPollingCycleDisposition.Processed, (await RecoveryCycle(restarted, "NOTICE-KITCHEN")).Disposition);
        Assert.Equal(PrintPollingCycleDisposition.NoWork, (await RecoveryCycle(restarted, "NOTICE-KITCHEN")).Disposition);
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM print_attempts WHERE status='Failed';"));
        Assert.Equal("2", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_attempts WHERE status='PrintDispatched';"));
        Assert.Single(adapter.Sent); Assert.Single(restartedAdapter.Sent);
    }

    [Theory]
    [InlineData("NOTICE-CASHIER", 1, 2)]
    [InlineData("NOTICE-KITCHEN", 2, 1)]
    public async Task Notice_runtime_recovery_hosted_allowlist_leaves_other_printers_untouched_until_reconfigured_restart(string printer, int expectedProcessed, int queuedAfter)
    {
        await using var fixture = await Fixture.CreateAsync();
        await CaptureRuntimeNotices(fixture); await SeedRuntimePrinter(fixture); await SeedRecoveryCashier(fixture);
        var completed = RecoverySignal(); var processed = 0; var clock = new RecoveryClock(); var adapter = new RecoveryAdapter();
        var services = RecoveryServices(fixture, new RecoveryRenderer(), adapter, clock, [printer]);
        ObserveRecoveryCycles(services, (_, result) =>
        { if (result.Disposition == PrintPollingCycleDisposition.Processed && Interlocked.Increment(ref processed) == expectedProcessed) completed.TrySetResult(); });
        using (var provider = services.BuildServiceProvider())
        {
            provider.GetRequiredService<IStartupValidator>().Validate(); var hosted = RecoveryHosted(provider);
            try { await hosted.StartAsync(CancellationToken.None); await completed.Task.WaitAsync(RuntimeRecoveryWait); }
            finally { await hosted.StopAsync(CancellationToken.None).WaitAsync(RuntimeRecoveryWait); }
        }
        Assert.Equal(expectedProcessed, adapter.Calls.Count);
        Assert.All(adapter.Calls, call => Assert.Equal(printer, call.Printer));
        Assert.Equal(queuedAfter.ToString(System.Globalization.CultureInfo.InvariantCulture),
            await fixture.Scalar("SELECT (SELECT COUNT(*) FROM print_jobs WHERE status='PrintQueued')+(SELECT COUNT(*) FROM transfer_notice_outbox WHERE status='PrintQueued');"));
        var other = printer == "NOTICE-CASHIER" ? "NOTICE-KITCHEN" : "NOTICE-CASHIER";
        var restartedAdapter = new RecoveryAdapter();
        using var restarted = RecoveryProvider(fixture, new RecoveryRenderer(), restartedAdapter, clock, other);
        for (var i = 0; i < queuedAfter; i++) Assert.Equal(PrintPollingCycleDisposition.Processed, (await RecoveryCycle(restarted, other)).Disposition);
        Assert.Equal(PrintPollingCycleDisposition.NoWork, (await RecoveryCycle(restarted, other)).Disposition);
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_outbox WHERE status<>'PrintDispatched';"));
        Assert.Equal(3, adapter.Sent.Count + restartedAdapter.Sent.Count);
    }

    [Fact]
    public async Task Notice_runtime_recovery_completion_storage_fault_becomes_unknown_on_restart_without_resending()
    {
        await using var fixture = await Fixture.CreateAsync();
        await CaptureRuntimeNotices(fixture); await SeedRecoveryCashier(fixture);
        var clock = new RecoveryClock(); var business = await RecoveryBusinessSnapshot(fixture);
        var adapter = new RecoveryAdapter(after: (_, _, _) => fixture.Execute("CREATE TRIGGER recovery_completion_fault BEFORE UPDATE ON transfer_notice_outbox WHEN NEW.status='PrintDispatched' BEGIN SELECT RAISE(ABORT,'Synthetic storage fault'); END;"));
        using (var provider = RecoveryProvider(fixture, new RecoveryRenderer(), adapter, clock, "NOTICE-CASHIER"))
            await Assert.ThrowsAsync<SqliteException>(() => RecoveryCycle(provider, "NOTICE-CASHIER"));
        Assert.Single(adapter.Sent);
        Assert.Equal("Dispatching", await fixture.Scalar("SELECT status FROM transfer_notice_attempts;"));
        await fixture.Execute("DROP TRIGGER recovery_completion_fault;"); clock.Advance(TimeSpan.FromMinutes(10));
        var restartedAdapter = new RecoveryAdapter();
        using var restarted = RecoveryProvider(fixture, new RecoveryRenderer(forbidden: true), restartedAdapter, clock, "NOTICE-CASHIER");
        Assert.Equal(PrintPollingCycleDisposition.NoWork, (await RecoveryCycle(restarted, "NOTICE-CASHIER")).Disposition);
        Assert.Equal("Unknown", await fixture.Scalar("SELECT status FROM transfer_notice_attempts;"));
        Assert.Empty(restartedAdapter.Calls);
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_attempts;"));
        Assert.Equal(business, await RecoveryBusinessSnapshot(fixture));
    }

    [Fact]
    public async Task Notice_runtime_recovery_disabled_restart_preserves_queued_spool_until_explicit_opt_in_restart()
    {
        await using var fixture = await Fixture.CreateAsync();
        await CaptureRuntimeNotices(fixture); await SeedRecoveryCashier(fixture);
        var clock = new RecoveryClock(); var renderer = new RecoveryRenderer();
        using (var provider = RecoveryProvider(fixture, renderer, new RecoveryAdapter(), clock, "NOTICE-CASHIER", new RecoveryProbe(PrinterCondition.CoverOpen)))
            Assert.Equal(PrintPollingCycleDisposition.Blocked, (await RecoveryCycle(provider, "NOTICE-CASHIER")).Disposition);
        var hash = await fixture.Scalar("SELECT payload_sha256 FROM transfer_notice_payloads;");
        var adapter = new RecoveryAdapter(); var forbidden = new RecoveryRenderer(forbidden: true);
        var configuration = NoticeRuntimeConfiguration(fixture, false);
        configuration["PrintSpoolPolling:PrinterIds:0"] = "NOTICE-CASHIER";
        using (var disabled = NoticeRuntimeServices(configuration, forbidden, adapter).BuildServiceProvider())
        {
            disabled.GetRequiredService<IStartupValidator>().Validate();
            Assert.False(disabled.GetRequiredService<TransferNoticeRuntimeState>().Enabled);
            Assert.Equal(PrintPollingCycleDisposition.NoWork, (await RecoveryCycle(disabled, "NOTICE-CASHIER")).Disposition);
        }
        Assert.Empty(adapter.Calls); Assert.Equal(0, forbidden.Calls);
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_attempts;"));
        using var restarted = RecoveryProvider(fixture, forbidden, adapter, clock, "NOTICE-CASHIER");
        Assert.Equal(PrintPollingCycleDisposition.Processed, (await RecoveryCycle(restarted, "NOTICE-CASHIER")).Disposition);
        Assert.Equal(hash, Assert.Single(adapter.Sent).Hash); Assert.Equal(0, forbidden.Calls);
    }

    private static TaskCompletionSource RecoverySignal() => new(TaskCreationOptions.RunContinuationsAsynchronously);
    private static async Task StopRecoveryHosted(PrintSpoolPollingService hosted, params TaskCompletionSource[] releases)
    {
        var stopping = hosted.StopAsync(CancellationToken.None);
        try { await stopping.WaitAsync(RuntimeRecoveryWait); }
        finally
        {
            foreach (var release in releases) release.TrySetResult();
            await stopping.WaitAsync(RuntimeRecoveryWait);
        }
    }
    private static PrintSpoolPollingService RecoveryHosted(IServiceProvider provider) => Assert.Single(provider.GetServices<IHostedService>().OfType<PrintSpoolPollingService>());
    private static Task<PrintPollingCycleResult> RecoveryCycle(IServiceProvider provider, string printer) => provider.GetRequiredService<IPrintSpoolCycleProcessor>()
        .ProcessNextAsync(printer, provider.GetRequiredService<IPrintWorkerIdentity>().WorkerId, RuntimeRecoveryLease, CancellationToken.None);

    private static ServiceProvider RecoveryProvider(Fixture fixture, IPrintPayloadRenderer renderer, IPrintTransportAdapter adapter,
        TimeProvider clock, string printer, IPrinterConditionProbe? probe = null)
    {
        var provider = RecoveryServices(fixture, renderer, adapter, clock, [printer], probe).BuildServiceProvider();
        try
        {
            provider.GetRequiredService<IStartupValidator>().Validate();
            // Materialize the real options while the database is still cold;
            // worker store factories use IOptions, not the startup monitor cache.
            _ = provider.GetRequiredService<IOptions<PrintRuntimeOptions>>().Value;
            fixture.OpenDatabaseLifetime();
            return provider;
        }
        catch { provider.Dispose(); throw; }
    }

    private static ServiceCollection RecoveryServices(Fixture fixture, IPrintPayloadRenderer renderer, IPrintTransportAdapter adapter,
        TimeProvider clock, string[] printers, IPrinterConditionProbe? probe = null)
    {
        var configuration = NoticeRuntimeConfiguration(fixture, true);
        for (var i = 0; i < printers.Length; i++) configuration[$"PrintSpoolPolling:PrinterIds:{i}"] = printers[i];
        configuration["PrintSpoolPolling:LeaseDuration"] = "00:05:00";
        var services = NoticeRuntimeServices(configuration, renderer, adapter);
        services.Replace(ServiceDescriptor.Singleton(clock));
        if (probe is not null) services.Replace(ServiceDescriptor.Singleton(probe));
        return services;
    }

    private static void ObserveRecoveryCycles(IServiceCollection services, Action<string, PrintPollingCycleResult> observe)
    {
        var descriptor = Assert.Single(services, item => item.ServiceType == typeof(IPrintSpoolCycleProcessor));
        services.Remove(descriptor);
        services.AddSingleton<IPrintSpoolCycleProcessor>(provider => new RecoveryObservedCycle((IPrintSpoolCycleProcessor)descriptor.ImplementationFactory!(provider), observe));
    }

    private static async Task<string> RecoveryBusinessSnapshot(Fixture fixture) => string.Join('|', new[]
    {
        await fixture.Scalar("SELECT content_json FROM production_order_snapshots ORDER BY snapshot_id LIMIT 1;"),
        await fixture.Scalar("SELECT table_id FROM table_sessions WHERE table_session_id='SESSION-1';"),
        await fixture.Scalar("SELECT COUNT(*) FROM command_receipts;"),
        await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_events;"),
        await fixture.Scalar("SELECT SUM(active_quantity) FROM order_lines;")
    });

    private static Task SeedRecoveryCashier(Fixture fixture) => fixture.Execute("""
        INSERT INTO printer_profiles(printer_id,branch_id,display_name,production_station_id,host,port,protocol,
            compatibility_profile_id,manufacturer,model,paper_width_millimeters,dpi,printable_width_dots,
            render_mode,thai_encoding_mode,status_mode,supports_cash_drawer,cutter_command_hex,
            connect_timeout_ms,send_timeout_ms,maximum_automatic_retries_before_send,automatic_retry_backoff_ms,is_active,updated_at)
        VALUES('NOTICE-CASHIER','BRANCH-01','Synthetic','Cashier','printer.invalid',9100,'RawTcpEscPos',
            'epson-tm-t82x-m352a-v1','Epson','TM-T82X',80,203,576,'BitmapRaster','UnicodeRaster','Unsupported',0,'1D5601',1000,1000,0,1000,1,'2026-12-05T00:00:00Z');
        """);

    private sealed class RecoveryClock : TimeProvider
    {
        private long _ticks = new DateTimeOffset(2026, 12, 5, 12, 0, 0, TimeSpan.Zero).Ticks;
        public override DateTimeOffset GetUtcNow() => new(Interlocked.Read(ref _ticks), TimeSpan.Zero);
        public void Advance(TimeSpan duration) => Interlocked.Add(ref _ticks, duration.Ticks);
    }

    private sealed class RecoveryRenderer(bool forbidden = false, Func<PrintRenderRequest, CancellationToken, Task>? before = null) : IPrintPayloadRenderer
    {
        private int _calls;
        public int Calls => Volatile.Read(ref _calls);
        public async Task<RenderedPrintPayload> RenderAsync(PrintRenderRequest request, CancellationToken token)
        {
            Interlocked.Increment(ref _calls);
            if (forbidden) throw new InvalidOperationException("Persisted spool must not be rendered again");
            if (before is not null) await before(request, token);
            return new(request.Document.DocumentId, new byte[] { 27, 64, 10 });
        }
    }

    private sealed class RecoveryAdapter(Func<PrinterProfile, RenderedPrintPayload, CancellationToken, Task>? before = null,
        Func<PrinterProfile, RenderedPrintPayload, CancellationToken, Task>? after = null) : IPrintTransportAdapter
    {
        public PrinterProtocol Protocol => PrinterProtocol.RawTcpEscPos;
        public ConcurrentQueue<(string Printer, string Hash)> Calls { get; } = new();
        public ConcurrentQueue<(string Printer, string Hash)> Sent { get; } = new();
        public async Task SendAsync(PrinterProfile profile, RenderedPrintPayload payload, IPrintSendObserver observer, CancellationToken token)
        {
            Calls.Enqueue((profile.PrinterId, payload.Sha256));
            if (before is not null) await before(profile, payload, token);
            await observer.OnFirstByteSendingAsync(token);
            Sent.Enqueue((profile.PrinterId, payload.Sha256));
            if (after is not null) await after(profile, payload, token);
        }
    }

    private sealed class RecoveryProbe(PrinterCondition condition) : IPrinterConditionProbe
    {
        public volatile PrinterCondition Condition = condition;
        public Task<PrinterCondition> GetConditionAsync(PrinterProfile profile, CancellationToken token) => Task.FromResult(Condition);
    }

    private sealed class RecoveryObservedCycle(IPrintSpoolCycleProcessor inner, Action<string, PrintPollingCycleResult> observe) : IPrintSpoolCycleProcessor
    {
        public async Task<PrintPollingCycleResult> ProcessNextAsync(string printerId, string workerId, TimeSpan leaseDuration, CancellationToken cancellationToken)
        {
            var result = await inner.ProcessNextAsync(printerId, workerId, leaseDuration, cancellationToken);
            observe(printerId, result); return result;
        }
    }
}

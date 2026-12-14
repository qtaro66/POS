using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Options;
using Pos.Application.Printing;
using Pos.Branch.Api.Printing;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Printing.Abstractions;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    [Theory]
    [InlineData(null)]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Notice_runtime_status_reports_startup_mode_without_mutating_queued_jobs(bool? enabled)
    {
        await using var fixture = await Fixture.CreateAsync(noticeRuntimeEnabled: enabled);
        await CaptureRuntimeNotices(fixture);
        var before = await fixture.Scalar("SELECT COUNT(*) FROM command_receipts;");
        var result = await fixture.Call("GetBranchTableChangeNotices", routeValue: "MOVE-1", principal: CancelPaymentPrincipal());
        Assert.Equal(200, result.Status); Assert.Equal("no-store", result.CacheControl);
        Assert.Equal(enabled == true, result.Body.GetProperty("dispatchEnabled").GetBoolean());
        Assert.All(result.Body.GetProperty("jobs").EnumerateArray(), job => Assert.Equal("PrintQueued", job.GetProperty("status").GetString()));
        Assert.Equal(before, await fixture.Scalar("SELECT COUNT(*) FROM command_receipts;"));
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_attempts;"));
        Assert.DoesNotContain("employeeId", result.Body.GetRawText());
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Notice_runtime_composes_one_safe_lane_and_only_opt_in_drains_notices(bool enabled)
    {
        await using var fixture = await Fixture.CreateAsync(keepWalAlive: false);
        await CaptureRuntimeNotices(fixture); await SeedRuntimePrinter(fixture);
        var renderer = new RuntimeNoticeRenderer(); var adapter = new RuntimeNoticeAdapter();
        var configuration = NoticeRuntimeConfiguration(fixture, enabled);
        using var provider = NoticeRuntimeServices(configuration, renderer, adapter).BuildServiceProvider();
        provider.GetRequiredService<IStartupValidator>().Validate();
        var cycle = Assert.Single(provider.GetServices<IPrintSpoolCycleProcessor>());
        Assert.Equal(enabled, provider.GetRequiredService<TransferNoticeRuntimeState>().Enabled);
        if (enabled) Assert.IsType<InterleavedPrintSpoolCycleProcessor>(cycle);
        else Assert.IsType<PersistedPrintSpoolCycleProcessor>(cycle);
        Assert.Equal(enabled, provider.GetService<PersistedTransferNoticeWorker>() is not null);
        Assert.Equal(PrintPollingCycleDisposition.Processed, (await RuntimeCycle(cycle)).Disposition);
        Assert.Equal(enabled ? PrintPollingCycleDisposition.Processed : PrintPollingCycleDisposition.NoWork, (await RuntimeCycle(cycle)).Disposition);
        Assert.Equal(PrintPollingCycleDisposition.NoWork, (await RuntimeCycle(cycle)).Disposition);
        Assert.Equal(enabled ? 2 : 1, adapter.Calls);
        Assert.Equal(adapter.Calls, renderer.Calls);
        Assert.Equal(enabled ? "1" : "0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_attempts WHERE status='PrintDispatched';"));
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_leases;"));
        Assert.Equal(enabled ? "1" : "2", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_outbox WHERE status='PrintQueued';"));
    }

    [Fact]
    public async Task Notice_runtime_hosted_lane_finishes_both_durable_jobs_with_fake_transport()
    {
        await using var fixture = await Fixture.CreateAsync(keepWalAlive: false);
        await CaptureRuntimeNotices(fixture); await SeedRuntimePrinter(fixture);
        var adapter = new RuntimeNoticeAdapter();
        var services = NoticeRuntimeServices(NoticeRuntimeConfiguration(fixture, true), new RuntimeNoticeRenderer(), adapter);
        var descriptor = Assert.Single(services, entry => entry.ServiceType == typeof(IPrintSpoolCycleProcessor));
        services.Remove(descriptor);
        services.AddSingleton(provider => new RuntimeNoticeCompletion((IPrintSpoolCycleProcessor)descriptor.ImplementationFactory!(provider)));
        services.AddSingleton<IPrintSpoolCycleProcessor>(provider => provider.GetRequiredService<RuntimeNoticeCompletion>());
        using var provider = services.BuildServiceProvider();
        provider.GetRequiredService<IStartupValidator>().Validate();
        var hosted = Assert.Single(provider.GetServices<IHostedService>().OfType<PrintSpoolPollingService>());
        try
        {
            await hosted.StartAsync(CancellationToken.None);
            await provider.GetRequiredService<RuntimeNoticeCompletion>().Completed.Task.WaitAsync(TimeSpan.FromSeconds(30));
        }
        finally { await hosted.StopAsync(CancellationToken.None); }
        Assert.Equal(2, adapter.Calls);
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_attempts WHERE status='PrintDispatched';"));
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_leases;"));
    }

    [Theory]
    [InlineData("transfer_notice_payloads")]
    [InlineData("transfer_notice_leases")]
    [InlineData("transfer_notice_attempts")]
    public async Task Notice_runtime_requires_complete_notice_schema_without_repair_or_transport(string table)
    {
        await using var fixture = await Fixture.CreateAsync(keepWalAlive: false);
        await fixture.Execute($"DROP TABLE {table};");
        var adapter = new RuntimeNoticeAdapter();
        using var provider = NoticeRuntimeServices(NoticeRuntimeConfiguration(fixture, true), new RuntimeNoticeRenderer(), adapter).BuildServiceProvider();
        var failure = Assert.Throws<OptionsValidationException>(() => provider.GetRequiredService<IStartupValidator>().Validate());
        Assert.Contains("complete current Branch", failure.Message);
        Assert.Equal("0", await fixture.Scalar($"SELECT COUNT(*) FROM sqlite_master WHERE name='{table}';"));
        Assert.Equal(0, adapter.Calls);
    }

    [Theory]
    [InlineData(false, "Failed")]
    [InlineData(true, "Unknown")]
    public async Task Notice_runtime_terminal_transport_failure_is_not_automatically_requeued(bool afterByte, string status)
    {
        await using var fixture = await Fixture.CreateAsync(keepWalAlive: false);
        await CaptureRuntimeNotices(fixture); await SeedRuntimePrinter(fixture);
        var adapter = new RuntimeNoticeAdapter { FailSecondSend = true, FailAfterByte = afterByte };
        using var provider = NoticeRuntimeServices(NoticeRuntimeConfiguration(fixture, true), new RuntimeNoticeRenderer(), adapter).BuildServiceProvider();
        provider.GetRequiredService<IStartupValidator>().Validate();
        var cycle = provider.GetRequiredService<IPrintSpoolCycleProcessor>();
        Assert.Equal(PrintPollingCycleDisposition.Processed, (await RuntimeCycle(cycle)).Disposition);
        Assert.Equal(PrintPollingCycleDisposition.Processed, (await RuntimeCycle(cycle)).Disposition);
        Assert.Equal(PrintPollingCycleDisposition.NoWork, (await RuntimeCycle(cycle)).Disposition);
        Assert.Equal(2, adapter.Calls);
        Assert.Equal("1", await fixture.Scalar($"SELECT COUNT(*) FROM transfer_notice_attempts WHERE status='{status}';"));
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_leases;"));
    }

    [Theory]
    [InlineData("")]
    [InlineData("relative.db")]
    [InlineData("different")]
    public async Task Notice_runtime_rejects_different_or_incomplete_ordering_database_configuration(string path)
    {
        await using var fixture = await Fixture.CreateAsync(keepWalAlive: false);
        var configuration = NoticeRuntimeConfiguration(fixture, true);
        configuration["BranchOrdering:DatabasePath"] = path == "different" ? fixture.Path + ".other" : path;
        using var provider = NoticeRuntimeServices(configuration, new RuntimeNoticeRenderer(), new RuntimeNoticeAdapter()).BuildServiceProvider();
        var failure = Assert.Throws<OptionsValidationException>(() => provider.GetRequiredService<IStartupValidator>().Validate());
        Assert.Contains("same absolute database path", failure.Message);
    }

    [Fact]
    public void Notice_runtime_flag_cannot_enable_polling_or_live_reload_composition()
    {
        var configuration = NoticeRuntimeConfiguration("", false);
        configuration["PrintSpoolPolling:Enabled"] = "false";
        using var provider = NoticeRuntimeServices(configuration, new RuntimeNoticeRenderer(), new RuntimeNoticeAdapter()).BuildServiceProvider();
        configuration["PrintSpoolPolling:TransferNoticesEnabled"] = "true";
        Assert.False(provider.GetRequiredService<TransferNoticeRuntimeState>().Enabled);
        Assert.Null(provider.GetService<IPrintSpoolCycleProcessor>());
        var failure = Assert.Throws<AggregateException>(() => provider.GetRequiredService<IStartupValidator>().Validate());
        Assert.All(failure.InnerExceptions, error => Assert.IsType<OptionsValidationException>(error));
        Assert.Contains("requires print polling Enabled", failure.Message);
    }

    [Fact]
    public async Task Notice_runtime_omitted_flag_stays_disabled_when_configuration_is_changed_after_registration()
    {
        await using var fixture = await Fixture.CreateAsync(keepWalAlive: false);
        var configuration = NoticeRuntimeConfiguration(fixture, false);
        configuration["PrintSpoolPolling:TransferNoticesEnabled"] = null;
        var services = NoticeRuntimeServices(configuration, new RuntimeNoticeRenderer(), new RuntimeNoticeAdapter());
        using var provider = services.BuildServiceProvider();
        provider.GetRequiredService<IStartupValidator>().Validate();
        configuration["PrintSpoolPolling:TransferNoticesEnabled"] = "true";
        Assert.False(provider.GetRequiredService<TransferNoticeRuntimeState>().Enabled);
        Assert.Null(provider.GetService<PersistedTransferNoticeWorker>());
        Assert.IsType<PersistedPrintSpoolCycleProcessor>(provider.GetRequiredService<IPrintSpoolCycleProcessor>());
    }

    [Theory]
    [InlineData(128, 84, true)]
    [InlineData(129, 84, false)]
    [InlineData(128, 85, false)]
    public void Notice_runtime_identity_limits_match_persisted_worker_contract(int printerLength, int prefixLength, bool valid)
    {
        var options = new PrintSpoolPollingOptions
        {
            Enabled = true,
            TransferNoticesEnabled = true,
            PrinterIds = [new string('P', printerLength)],
            WorkerIdPrefix = new string('W', prefixLength)
        };
        Assert.Equal(valid, new PrintSpoolPollingOptionsValidator().Validate(null, options).Succeeded);
    }

    [Fact]
    public void Notice_runtime_opt_in_requires_general_polling_enabled()
    {
        var result = new PrintSpoolPollingOptionsValidator().Validate(null, new PrintSpoolPollingOptions { TransferNoticesEnabled = true });
        Assert.True(result.Failed);
        Assert.Contains("requires print polling Enabled", result.FailureMessage);
    }

    [Theory]
    [InlineData("P\n1", "worker")]
    [InlineData("P1", "work\tname")]
    public void Notice_runtime_rejects_control_characters_in_persisted_identities(string printer, string prefix)
    {
        Assert.True(new PrintSpoolPollingOptionsValidator().Validate(null, new PrintSpoolPollingOptions
        { Enabled = true, TransferNoticesEnabled = true, PrinterIds = [printer], WorkerIdPrefix = prefix }).Failed);
    }

    private static async Task CaptureRuntimeNotices(Fixture fixture)
    {
        await ChangeRegistry(fixture);
        Assert.Equal(200, (await fixture.Call("OpenBranchTable", Open("OPEN-1", "SESSION-1", "A01"))).Status);
        Assert.Equal(200, (await fixture.Call("SubmitBranchOrder", Submit("ORDER-1"))).Status);
        Assert.Equal(200, (await fixture.Call("ChangeBranchTable", NoticeMove(null), principal: CancelPaymentPrincipal())).Status);
    }

    private static Task SeedRuntimePrinter(Fixture fixture) => fixture.Execute("""
        INSERT INTO printer_profiles(printer_id,branch_id,display_name,production_station_id,host,port,protocol,
            compatibility_profile_id,manufacturer,model,paper_width_millimeters,dpi,printable_width_dots,
            render_mode,thai_encoding_mode,status_mode,supports_cash_drawer,cutter_command_hex,
            connect_timeout_ms,send_timeout_ms,maximum_automatic_retries_before_send,automatic_retry_backoff_ms,is_active,updated_at)
        VALUES('NOTICE-KITCHEN','BRANCH-01','Synthetic','KITCHEN-1','printer.invalid',9100,'RawTcpEscPos',
            'epson-tm-t82x-m352a-v1','Epson','TM-T82X',80,203,576,'BitmapRaster','UnicodeRaster','Unsupported',0,'1D5601',1000,1000,0,1000,1,'2026-12-05T00:00:00Z');
        """);

    private static IConfigurationRoot NoticeRuntimeConfiguration(Fixture fixture, bool enabled)
    {
        // Immutable startup checks require a checkpointed database. Only an
        // explicitly validated RecoveryProvider resumes an allowed lifetime.
        fixture.CloseDatabaseLifetime();
        return NoticeRuntimeConfiguration(fixture.Path, enabled);
    }

    private static IConfigurationRoot NoticeRuntimeConfiguration(string path, bool enabled) => new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
    {
        ["PrintSpoolPolling:Enabled"] = "true",
        ["PrintSpoolPolling:TransferNoticesEnabled"] = enabled.ToString(),
        ["PrintSpoolPolling:PrinterIds:0"] = "NOTICE-KITCHEN",
        ["PrintSpoolPolling:IdleDelay"] = "00:00:00.050",
        ["PrintRuntime:DatabasePath"] = path,
        ["BranchOrdering:Enabled"] = "true",
        ["BranchOrdering:DatabasePath"] = path
    }).Build();

    private static ServiceCollection NoticeRuntimeServices(IConfiguration configuration, IPrintPayloadRenderer renderer, IPrintTransportAdapter adapter)
    {
        var services = new ServiceCollection(); services.AddLogging();
        services.AddSingleton<IPrintPayloadRenderer>(renderer);
        services.AddPrintSpoolPolling(configuration); services.AddPrintSpoolRetention(configuration); services.AddPrintRuntime(configuration);
        // Remove every hardware transport before constructing the provider or hosted service.
        services.RemoveAll<IPrintTransportAdapter>(); services.AddSingleton<IPrintTransportAdapter>(adapter);
        return services;
    }

    private static Task<PrintPollingCycleResult> RuntimeCycle(IPrintSpoolCycleProcessor cycle) =>
        cycle.ProcessNextAsync("NOTICE-KITCHEN", "synthetic-worker", TimeSpan.FromSeconds(30), CancellationToken.None);

    private sealed class RuntimeNoticeRenderer : IPrintPayloadRenderer
    {
        public int Calls { get; private set; }
        public Task<RenderedPrintPayload> RenderAsync(PrintRenderRequest request, CancellationToken token)
        { Calls++; return Task.FromResult(new RenderedPrintPayload(request.Document.DocumentId, new byte[] { 27, 64, 10 })); }
    }

    private sealed class RuntimeNoticeAdapter : IPrintTransportAdapter
    {
        public PrinterProtocol Protocol => PrinterProtocol.RawTcpEscPos;
        public int Calls { get; private set; }
        public bool FailSecondSend { get; init; }
        public bool FailAfterByte { get; init; }
        public async Task SendAsync(PrinterProfile profile, RenderedPrintPayload payload, IPrintSendObserver observer, CancellationToken token)
        {
            Calls++;
            if (FailSecondSend && Calls == 2 && !FailAfterByte) throw new IOException("Synthetic before-byte failure");
            await observer.OnFirstByteSendingAsync(token);
            if (FailSecondSend && Calls == 2 && FailAfterByte) throw new IOException("Synthetic after-byte failure");
        }
    }

    private sealed class RuntimeNoticeCompletion(IPrintSpoolCycleProcessor inner) : IPrintSpoolCycleProcessor
    {
        private int _completed;
        public TaskCompletionSource Completed { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public async Task<PrintPollingCycleResult> ProcessNextAsync(string printerId, string workerId, TimeSpan leaseDuration, CancellationToken cancellationToken)
        {
            var result = await inner.ProcessNextAsync(printerId, workerId, leaseDuration, cancellationToken);
            if (result.Disposition == PrintPollingCycleDisposition.Processed && Interlocked.Increment(ref _completed) == 2) Completed.TrySetResult();
            return result;
        }
    }
}

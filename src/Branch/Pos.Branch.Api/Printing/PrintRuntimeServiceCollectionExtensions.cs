using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Options;
using Pos.Application.Printing;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Printing.Abstractions;
using Pos.Printing.EscPosTcp;

namespace Pos.Branch.Api.Printing;

public static class PrintRuntimeServiceCollectionExtensions
{
    public static IServiceCollection AddPrintRuntime(
        this IServiceCollection services,
        IConfiguration configuration)
    {
        ArgumentNullException.ThrowIfNull(services);
        ArgumentNullException.ThrowIfNull(configuration);

        services.TryAddSingleton<
            IBranchDatabaseReadinessProbe,
            SqliteBranchDatabaseReadinessProbe>();
        services
            .AddOptions<PrintRuntimeOptions>()
            .Bind(configuration.GetSection(PrintRuntimeOptions.SectionName))
            .ValidateOnStart();
        services
            .AddOptions<PrintStatusQueryOptions>()
            .Bind(configuration.GetSection(PrintStatusQueryOptions.SectionName));
        services.AddSingleton<IValidateOptions<PrintRuntimeOptions>>(provider => new PrintRuntimeOptionsValidator(
            provider.GetRequiredService<IOptions<PrintSpoolPollingOptions>>(),
            provider.GetRequiredService<IOptions<PrintSpoolRetentionOptions>>(),
            provider.GetRequiredService<IOptions<PrintStatusQueryOptions>>(),
            provider.GetRequiredService<IBranchDatabaseReadinessProbe>(), configuration));

        var pollingEnabled = configuration
            .GetSection(PrintSpoolPollingOptions.SectionName)
            .GetValue<bool>(nameof(PrintSpoolPollingOptions.Enabled));
        var noticeEnabled = pollingEnabled && configuration.GetValue<bool>(PrintSpoolPollingOptions.SectionName + ":" + nameof(PrintSpoolPollingOptions.TransferNoticesEnabled));
        services.TryAddSingleton(new TransferNoticeRuntimeState(noticeEnabled));
        var retentionEnabled = configuration
            .GetSection(PrintSpoolRetentionOptions.SectionName)
            .GetValue<bool>(nameof(PrintSpoolRetentionOptions.Enabled));
        var statusQueriesEnabled = configuration
            .GetSection(PrintStatusQueryOptions.SectionName)
            .GetValue<bool>(nameof(PrintStatusQueryOptions.Enabled));
        if (!pollingEnabled && !retentionEnabled && !statusQueriesEnabled)
        {
            return services;
        }

        if (statusQueriesEnabled)
        {
            services.TryAddSingleton<IBranchPrinterInventoryQuery>(provider =>
                new SqliteBranchPrinterInventoryQuery(DatabasePath(provider)));
            services.TryAddSingleton<IPrintJobStatusQuery>(provider =>
                new SqlitePrintJobStatusQuery(DatabasePath(provider)));
            services.TryAddSingleton<IPrintJobAttentionQuery>(provider =>
                new SqlitePrintJobAttentionQuery(DatabasePath(provider)));
        }

        if (retentionEnabled)
        {
            services.TryAddSingleton(provider =>
                new SqliteRenderedPrintPayloadRetentionStore(DatabasePath(provider)));
            services.TryAddSingleton<IPrintSpoolRetentionProcessor,
                PersistedPrintSpoolRetentionProcessor>();
        }

        if (!pollingEnabled)
        {
            return services;
        }

        services.TryAddSingleton(provider =>
            new SqlitePrintDispatchStore(DatabasePath(provider)));
        services.TryAddSingleton(provider =>
            new SqliteRenderedPrintPayloadStore(DatabasePath(provider)));
        services.TryAddSingleton<IPrinterConfigurationProvider>(provider =>
            new SqlitePrinterConfigurationProvider(DatabasePath(provider)));
        services.TryAddSingleton<IPrinterConditionProbe, UnsupportedPrinterConditionProbe>();
        services.TryAddEnumerable(
            ServiceDescriptor.Singleton<IPrintTransportAdapter, RawTcpPrintTransportAdapter>());
        services.TryAddSingleton<IPrintDispatcher, SafePrintDispatcher>();
        services.TryAddSingleton(provider =>
            new PersistedPrintSpoolWorker(
                provider.GetRequiredService<SqlitePrintDispatchStore>(),
                provider.GetRequiredService<SqliteRenderedPrintPayloadStore>(),
                provider.GetRequiredService<IPrinterConfigurationProvider>(),
                provider.GetRequiredService<IPrintPayloadRenderer>(),
                provider.GetRequiredService<IPrintDispatcher>(),
                provider.GetRequiredService<TimeProvider>()));
        if (noticeEnabled)
        {
            services.TryAddSingleton(provider => new SqliteTransferNoticeLeaseStore(DatabasePath(provider)));
            services.TryAddSingleton(provider => new SqliteTransferNoticeContentSource(DatabasePath(provider)));
            services.TryAddSingleton<TransferNoticePayloadPreparation>();
            services.TryAddSingleton(provider => new PersistedTransferNoticeWorker(
                provider.GetRequiredService<SqliteTransferNoticeLeaseStore>(), provider.GetRequiredService<TransferNoticePayloadPreparation>(),
                provider.GetRequiredService<IPrintDispatcher>(), provider.GetRequiredService<TimeProvider>()));
            services.TryAddSingleton<IPrintSpoolCycleProcessor>(provider => new InterleavedPrintSpoolCycleProcessor(
                new PersistedPrintSpoolCycleProcessor(provider.GetRequiredService<PersistedPrintSpoolWorker>()),
                new TransferNoticeSpoolCycleProcessor(provider.GetRequiredService<PersistedTransferNoticeWorker>())));
        }
        else services.TryAddSingleton<IPrintSpoolCycleProcessor, PersistedPrintSpoolCycleProcessor>();
        return services;
    }

    private static string DatabasePath(IServiceProvider provider) =>
        provider.GetRequiredService<IOptions<PrintRuntimeOptions>>().Value.DatabasePath.Trim();
}

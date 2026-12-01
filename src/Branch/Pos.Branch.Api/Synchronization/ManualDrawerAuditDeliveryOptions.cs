using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Options;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Api.Synchronization;

public sealed class ManualDrawerAuditDeliveryOptions
{
    public const string SectionName = "BranchManualDrawerAuditDelivery";
    public bool Enabled { get; init; }
    public string BranchId { get; init; } = string.Empty;
    public string CentralOrigin { get; init; } = string.Empty;
    public TimeSpan RequestTimeout { get; init; } = TimeSpan.FromSeconds(10);
    public TimeSpan LeaseDuration { get; init; } = TimeSpan.FromMinutes(1);
    public TimeSpan IdleDelay { get; init; } = TimeSpan.FromSeconds(5);
    public TimeSpan RetryDelay { get; init; } = TimeSpan.FromSeconds(30);
    public TimeSpan MaximumRetryDelay { get; init; } = TimeSpan.FromMinutes(5);
}

public sealed class ManualDrawerAuditDeliveryOptionsValidator(IConfiguration configuration, IServiceProviderIsService services)
    : IValidateOptions<ManualDrawerAuditDeliveryOptions>
{
    public ValidateOptionsResult Validate(string? name, ManualDrawerAuditDeliveryOptions options)
    {
        if (!options.Enabled) { return ValidateOptionsResult.Success; }
        var errors = new List<string>();
        if (string.IsNullOrWhiteSpace(options.BranchId) || options.BranchId != options.BranchId.Trim() ||
            options.BranchId.Length > 256 || options.BranchId.Any(char.IsControl))
        {
            errors.Add("Drawer audit delivery requires a canonical Branch ID.");
        }
        try { BranchCloudServiceOrigin.Require(options.CentralOrigin, nameof(options.CentralOrigin)); }
        catch (ArgumentException) { errors.Add("Drawer audit delivery requires a Central HTTPS origin without credentials, path, query or fragment."); }
        var path = configuration["BranchOrdering:DatabasePath"];
        if (!configuration.GetValue<bool>("BranchOrdering:Enabled") || string.IsNullOrWhiteSpace(path) || !Path.IsPathFullyQualified(path))
        {
            errors.Add("Drawer audit delivery requires enabled Branch ordering and its absolute database path.");
        }
        if (!configuration.GetValue<bool>("BranchCentralMtls:Enabled") ||
            !services.IsService(typeof(IBranchCloudDeliveryAuthenticatedHttpHandlerFactory)))
        {
            errors.Add("Drawer audit delivery requires the Branch mTLS HTTP handler.");
        }
        if (options.RequestTimeout <= TimeSpan.Zero || options.RequestTimeout > TimeSpan.FromMinutes(2) ||
            options.LeaseDuration <= options.RequestTimeout || options.LeaseDuration > TimeSpan.FromMinutes(10) ||
            options.IdleDelay <= TimeSpan.Zero || options.IdleDelay > TimeSpan.FromMinutes(5) ||
            options.RetryDelay <= TimeSpan.Zero || options.MaximumRetryDelay < options.RetryDelay ||
            options.MaximumRetryDelay > TimeSpan.FromHours(1))
        {
            errors.Add("Drawer audit delivery timings must be positive and bounded; lease must exceed request timeout and maximum retry must cover initial retry.");
        }

        return errors.Count == 0 ? ValidateOptionsResult.Success : ValidateOptionsResult.Fail(errors);
    }
}

public static class ManualDrawerAuditDeliveryServiceCollectionExtensions
{
    public const string ClientName = "BranchManualDrawerAuditDelivery";

    public static IServiceCollection AddManualDrawerAuditDelivery(this IServiceCollection services, IConfiguration configuration)
    {
        services.AddOptions<ManualDrawerAuditDeliveryOptions>()
            .Bind(configuration.GetSection(ManualDrawerAuditDeliveryOptions.SectionName)).ValidateOnStart();
        services.AddSingleton<IValidateOptions<ManualDrawerAuditDeliveryOptions>, ManualDrawerAuditDeliveryOptionsValidator>();
        // The disabled default registers no worker, HTTP client or database writer.
        if (!configuration.GetValue<bool>(ManualDrawerAuditDeliveryOptions.SectionName + ":Enabled")) { return services; }
        services.TryAddSingleton(TimeProvider.System);
        services.AddHttpClient(ClientName, client => client.Timeout = Timeout.InfiniteTimeSpan)
            .ConfigurePrimaryHttpMessageHandler(provider => provider
                .GetRequiredService<IBranchCloudDeliveryAuthenticatedHttpHandlerFactory>().CreateHandler());
        services.AddSingleton<IManualDrawerAuditTransport>(provider =>
        {
            var options = provider.GetRequiredService<IOptions<ManualDrawerAuditDeliveryOptions>>().Value;
            var endpoint = BranchCloudDeliveryEndpoint.Require(options.CentralOrigin, HttpManualDrawerAuditTransport.Route,
                nameof(options.CentralOrigin), nameof(HttpManualDrawerAuditTransport.Route));
            return new HttpManualDrawerAuditTransport(provider.GetRequiredService<IHttpClientFactory>().CreateClient(ClientName),
                endpoint, options.RequestTimeout, provider.GetRequiredService<TimeProvider>());
        });
        services.AddSingleton(provider => new ManualDrawerAuditDeliveryCycle(
            new SqliteTableSessionCommandStore(configuration["BranchOrdering:DatabasePath"]!),
            provider.GetRequiredService<IManualDrawerAuditTransport>(), provider.GetRequiredService<TimeProvider>(),
            provider.GetRequiredService<IOptions<ManualDrawerAuditDeliveryOptions>>()));
        services.AddHostedService<ManualDrawerAuditDeliveryWorker>();
        return services;
    }
}

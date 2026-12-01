using Microsoft.Extensions.Diagnostics.HealthChecks;
using Microsoft.Extensions.Options;
using Pos.Central.Persistence;

namespace Pos.Central.Api.Synchronization;

public sealed class CentralManualDrawerAuditOptions
{
    public const string SectionName = "CentralManualDrawerAudits";
    public bool Enabled { get; init; }
}
public sealed class CentralManualDrawerAuditOptionsValidator(IConfiguration configuration) : IValidateOptions<CentralManualDrawerAuditOptions>
{
    public ValidateOptionsResult Validate(string? name, CentralManualDrawerAuditOptions options) => !options.Enabled ||
        configuration.GetValue<bool>("CentralCloudIngestion:Enabled") && configuration.GetValue<bool>("CentralBranchMtls:Enabled") &&
        configuration["CentralCloudIngestion:AuthenticationScheme"] == CentralBranchCertificateAuthentication.SchemeName
        ? ValidateOptionsResult.Success : ValidateOptionsResult.Fail("Manual drawer audits require enabled Central ingestion with BranchCertificate mTLS.");
}
public sealed class CentralManualDrawerAuditHealthCheck(IPostgresManualDrawerAuditReadinessProbe readiness) : IHealthCheck
{
    public async Task<HealthCheckResult> CheckHealthAsync(HealthCheckContext context, CancellationToken cancellationToken = default) =>
        await readiness.IsReadyAsync(cancellationToken) ? HealthCheckResult.Healthy() : HealthCheckResult.Unhealthy("Manual drawer audit persistence is not ready.");
}
public static class CentralManualDrawerAuditComposition
{
    public static IServiceCollection AddCentralManualDrawerAudits(this IServiceCollection services, IConfiguration configuration)
    {
        services.AddOptions<CentralManualDrawerAuditOptions>().Bind(configuration.GetSection(CentralManualDrawerAuditOptions.SectionName)).ValidateOnStart();
        services.AddSingleton<IValidateOptions<CentralManualDrawerAuditOptions>, CentralManualDrawerAuditOptionsValidator>();
        if (!configuration.GetValue<bool>(CentralManualDrawerAuditOptions.SectionName + ":Enabled")) { return services; }
        var connection = configuration.GetConnectionString(CentralPostgresMigrationServiceCollectionExtensions.ConnectionStringName);
        if (string.IsNullOrWhiteSpace(connection)) { throw new InvalidOperationException("Manual drawer audits require Central database configuration."); }
        services.AddPostgresManualDrawerAudits(connection);
        services.AddHealthChecks().AddCheck<CentralManualDrawerAuditHealthCheck>("central-manual-drawer-audits", tags: ["ready"]);
        return services;
    }
    public static IApplicationBuilder UseCentralManualDrawerAuditHttpsOnly(this IApplicationBuilder app, IConfiguration configuration)
    {
        if (!configuration.GetValue<bool>(CentralManualDrawerAuditOptions.SectionName + ":Enabled")) { return app; }
        return app.Use(async (context, next) =>
        {
            if (!context.Request.IsHttps && context.Request.Path.StartsWithSegments(CentralManualDrawerAuditEndpoints.Route))
            { context.Response.Headers.CacheControl = "no-store"; context.Response.StatusCode = 400; return; }
            await next(context);
        });
    }
}

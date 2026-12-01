using Pos.Branch.Api.Commands;
using Pos.Branch.Api.Hosting;
using Pos.Branch.Api.Ordering;
using Pos.Branch.Api.Printing;
using Pos.Branch.Api.Security;
using Pos.Branch.Api.Synchronization;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddOpenApi();
if (builder.Configuration.GetValue<bool>("BranchCentralMtls:Enabled"))
{
    builder.Services.AddSingleton<IBranchCloudDeliveryAuthenticatedHttpHandlerFactory>(
        new BranchCertificateHttpHandlerFactory(builder.Configuration));
}
var permissionSync = builder.Configuration.GetSection("BranchEmployeePermissionSync");
if (permissionSync.GetValue<bool>("Enabled"))
{
    var branchId = permissionSync["BranchId"];
    var cachePath = permissionSync["CachePath"];
    if (!builder.Configuration.GetValue<bool>("BranchCentralMtls:Enabled")
        || string.IsNullOrWhiteSpace(branchId) || branchId != branchId.Trim()
        || string.IsNullOrWhiteSpace(cachePath) || !Path.IsPathFullyQualified(cachePath)
        || !Uri.TryCreate(permissionSync["CentralOrigin"], UriKind.Absolute, out var origin)
        || origin.Scheme != Uri.UriSchemeHttps || origin.AbsolutePath != "/"
        || origin.UserInfo.Length != 0 || origin.Query.Length != 0 || origin.Fragment.Length != 0)
    {
        throw new InvalidOperationException("Employee permission sync requires mTLS, a Branch ID, an absolute cache path and a Central HTTPS origin.");
    }

    builder.Services.AddSingleton(new BranchEmployeePermissionCache(branchId, cachePath));
    builder.Services.AddHttpClient(BranchEmployeePermissionPollingService.ClientName, client => client.BaseAddress = origin)
        .ConfigurePrimaryHttpMessageHandler(provider =>
            provider.GetRequiredService<IBranchCloudDeliveryAuthenticatedHttpHandlerFactory>().CreateHandler());
    builder.Services.AddSingleton<BranchEmployeePermissionPollingService>();
    builder.Services.AddHostedService(provider => provider.GetRequiredService<BranchEmployeePermissionPollingService>());
}
var tableRegistrySync = builder.Configuration.GetSection("BranchTableRegistrySync");
if (tableRegistrySync.GetValue<bool>("Enabled"))
{
    var branchId = tableRegistrySync["BranchId"];
    var databasePath = builder.Configuration["BranchOrdering:DatabasePath"];
    if (!builder.Configuration.GetValue<bool>("BranchCentralMtls:Enabled")
        || !builder.Configuration.GetValue<bool>("BranchOrdering:Enabled")
        || string.IsNullOrWhiteSpace(branchId) || branchId != branchId.Trim()
        || string.IsNullOrWhiteSpace(databasePath) || !Path.IsPathFullyQualified(databasePath)
        || !Uri.TryCreate(tableRegistrySync["CentralOrigin"], UriKind.Absolute, out var origin)
        || origin.Scheme != Uri.UriSchemeHttps || origin.AbsolutePath != "/"
        || origin.UserInfo.Length != 0 || origin.Query.Length != 0 || origin.Fragment.Length != 0)
    {
        throw new InvalidOperationException("Table registry sync requires Branch ordering, mTLS, a Branch ID and a Central HTTPS origin.");
    }

    builder.Services.AddHttpClient(BranchTableRegistryPollingService.ClientName, client =>
    {
        client.BaseAddress = origin;
        client.Timeout = TimeSpan.FromSeconds(10);
        client.MaxResponseContentBufferSize = 1_400_000;
    }).ConfigurePrimaryHttpMessageHandler(provider =>
        provider.GetRequiredService<IBranchCloudDeliveryAuthenticatedHttpHandlerFactory>().CreateHandler());
    builder.Services.AddHostedService(provider => new BranchTableRegistryPollingService(
        provider.GetRequiredService<IHttpClientFactory>(), new Pos.Branch.Infrastructure.Sqlite.SqliteTableRegistryStore(databasePath),
        branchId, provider.GetRequiredService<ILogger<BranchTableRegistryPollingService>>()));
}

builder.Services.AddBranchDeviceAuthentication(builder.Configuration);
builder.Services.AddBranchEmployeeSessions(builder.Configuration);
builder.Services.AddBranchPairing(builder.Configuration);
builder.Services.AddBranchCommandStatusQuery(builder.Configuration);
builder.Services.AddBranchOrdering(builder.Configuration);
builder.Services.AddBranchCloudDataSentStatus(builder.Configuration);
builder.Services.AddBranchCloudOutboxDelivery(builder.Configuration);
builder.Services.AddClosingReportDelivery(builder.Configuration);
builder.Services.AddManualDrawerAuditDelivery(builder.Configuration);
builder.Services.AddPrintSpoolPolling(builder.Configuration);
builder.Services.AddPrintSpoolRetention(builder.Configuration);
builder.Services.AddEscPosRasterRendering(builder.Configuration);
builder.Services.AddSnmpPrinterStatus(builder.Configuration);
builder.Services.AddPrintRuntime(builder.Configuration);

var app = builder.Build();

if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();
}

app.UseBranchPairingHttpsOnly(builder.Configuration);
app.UseBranchOrderingGuards(builder.Configuration);
app.UseBranchEmployeeSessionHttpsOnly(builder.Configuration);
app.UseBranchCloudDataSentStatusHttpsOnly(builder.Configuration);
app.UseHttpsRedirection();
app.UseRouting();
app.UseBranchPairingRateLimiting(builder.Configuration);
app.UseBranchIdentity(builder.Configuration);

app.MapGet("/health", () => Results.Ok(new
{
    service = "Pos.Branch.Api",
    status = "Healthy",
    utc = DateTimeOffset.UtcNow,
}));
app.MapBranchPairingIssuanceEndpointIfEnabled(builder.Configuration);
app.MapBranchOrderingIfEnabled(builder.Configuration);
app.MapBranchPairingRedemptionEndpointIfEnabled(builder.Configuration);
app.MapBranchEmployeeSessionLoginEndpointIfEnabled(builder.Configuration);
app.MapBranchEmployeeDataSyncStatusEndpointIfEnabled(builder.Configuration);
app.MapBranchCloudDataSentStatusEndpointIfEnabled(builder.Configuration);
app.MapBranchMobileIfEnabled(builder.Configuration);

app.Run();

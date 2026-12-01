using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using Microsoft.Extensions.Options;
using Pos.Application.Synchronization;
using Pos.Central.Api.Synchronization;
using Pos.Central.Persistence;

namespace Pos.Central.Api.Tests;

public sealed class CentralManualDrawerAuditTests
{
    private static string Payload(string approver = "approver")
    {
        var content = JsonSerializer.Serialize(new
        {
            SchemaVersion = 1,
            Kind = "ManualOpen",
            Receipt = new
            {
                SchemaVersion = 1,
                BranchId = "branch",
                RequestId = "00000000-0000-4000-8000-000000000001",
                DrawerEventId = "branch:00000000-0000-4000-8000-000000000001:drawer-event:1",
                StoreSessionId = "store",
                ShiftId = "shift",
                QueuedAt = "2026-12-01T03:00:00Z"
            },
            RequesterEmployeeId = "requester",
            ApproverEmployeeId = approver,
            DeviceId = "device",
            Status = "Pending",
            AttemptCount = 0,
            OccurredAt = "2026-12-01T03:00:00Z"
        });
        return ManualDrawerAuditEnvelope.Create("branch", "branch:00000000-0000-4000-8000-000000000001:drawer-event:1:Pending", content,
            Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(content)))).ToJson();
    }
    private static ClaimsPrincipal Principal(params string[] branches) => new(new ClaimsIdentity(branches.Select(value => new Claim(CentralCloudClaimTypes.BranchId, value)), "test-certificate"));
    [Fact]
    public async Task Durable_accept_duplicate_and_conflict_bind_exact_acknowledgement_without_private_content()
    {
        await using var fixture = new Fixture(); var payload = Payload();
        var responses = await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => fixture.Call(payload)));
        Assert.All(responses, response => Assert.Equal(200, response.Status));
        Assert.Single(responses, response => response.Body.Contains("\"Accepted\"", StringComparison.Ordinal));
        Assert.Single(fixture.Store.Audits);
        using var document = JsonDocument.Parse(responses[0].Body); var ack = document.RootElement;
        Assert.Equal(5, ack.EnumerateObject().Count()); Assert.Equal(1, ack.GetProperty("schemaVersion").GetInt32());
        Assert.Equal("branch", ack.GetProperty("branchId").GetString());
        Assert.Equal(ManualDrawerAuditEnvelope.Parse(payload).AuditId, ack.GetProperty("auditId").GetString());
        Assert.Equal(ManualDrawerAuditEnvelope.Parse(payload).ContentSha256, ack.GetProperty("contentSha256").GetString());
        Assert.DoesNotContain("approver", responses[0].Body); Assert.Equal("no-store", responses[0].CacheControl);
        Assert.Equal(409, (await fixture.Call(Payload("changed"))).Status);
        Assert.Equal(payload, fixture.Store.Audits.Single().ToJson());
    }
    [Theory]
    [InlineData("none", 401)]
    [InlineData("duplicate", 401)]
    [InlineData("foreign", 403)]
    public async Task Invalid_identity_never_reaches_database(string kind, int status)
    {
        await using var fixture = new Fixture();
        var principal = kind switch { "none" => new ClaimsPrincipal(), "duplicate" => Principal("branch", "branch"), _ => Principal("foreign") };
        Assert.Equal(status, (await fixture.Call(Payload(), principal: principal)).Status);
        Assert.Equal(0, fixture.Store.Calls); Assert.Equal(0, fixture.Readiness.Calls);
    }
    [Theory]
    [InlineData("{}")]
    [InlineData("[]")]
    [InlineData("null")]
    [InlineData("{bad")]
    public async Task Malformed_contract_is_bad_request_without_storage(string payload)
    {
        await using var fixture = new Fixture(); var result = await fixture.Call(payload);
        Assert.Equal(400, result.Status); Assert.Equal("no-store", result.CacheControl); Assert.Equal(0, fixture.Store.Calls);
    }
    [Fact]
    public async Task Media_query_utf8_and_declared_or_chunked_limits_fail_before_storage()
    {
        await using var fixture = new Fixture();
        Assert.Equal(415, (await fixture.Call(Payload(), contentType: "text/plain")).Status);
        Assert.Equal(400, (await fixture.Call(Payload(), query: "?branchId=foreign")).Status);
        Assert.Equal(400, (await fixture.Bytes([0xFF, 0xFE])).Status);
        foreach (var chunked in new[] { false, true })
        { Assert.Equal(413, (await fixture.Call(new string('x', 65537), chunked: chunked)).Status); }
        Assert.Equal(0, fixture.Store.Calls); Assert.Equal(0, fixture.Readiness.Calls);
    }
    [Fact]
    public async Task Readiness_and_storage_failure_never_claim_success_or_expose_internal_errors()
    {
        await using var fixture = new Fixture(); fixture.Readiness.Ready = false;
        Assert.Equal(503, (await fixture.Call(Payload())).Status); Assert.Equal(0, fixture.Store.Calls);
        fixture.Readiness.Ready = true; fixture.Store.Unavailable = true;
        var failed = await fixture.Call(Payload()); Assert.Equal(503, failed.Status); Assert.Equal("", failed.Body);
        Assert.Empty(fixture.Store.Audits);
    }
    [Fact]
    public async Task Https_guard_runs_before_redirect_authentication_and_body_consumption()
    {
        await using var fixture = new Fixture(); var result = await fixture.Call("invalid", scheme: "http", principal: new ClaimsPrincipal());
        Assert.Equal(400, result.Status); Assert.Equal("no-store", result.CacheControl);
        Assert.Equal(0, fixture.Readiness.Calls); Assert.Equal(0, fixture.Store.Calls);
        var context = new DefaultHttpContext(); context.Request.Scheme = "http"; context.Request.Path = "/health";
        var app = new ApplicationBuilder(fixture.Services); app.UseCentralManualDrawerAuditHttpsOnly(Config(true));
        app.Run(ctx => { ctx.Response.StatusCode = 204; return Task.CompletedTask; }); await app.Build()(context);
        Assert.Equal(204, context.Response.StatusCode);
    }
    [Theory]
    [InlineData("CentralCloudIngestion:Enabled", "false")]
    [InlineData("CentralBranchMtls:Enabled", "false")]
    [InlineData("CentralCloudIngestion:AuthenticationScheme", "Other")]
    public void Configuration_cannot_enable_without_shared_mtls(string key, string value)
    {
        var configuration = Config(true); configuration[key] = value;
        Assert.True(new CentralManualDrawerAuditOptionsValidator(configuration).Validate(null, new() { Enabled = true }).Failed);
        Assert.True(new CentralManualDrawerAuditOptionsValidator(configuration).Validate(null, new()).Succeeded);
    }
    [Fact]
    public async Task Default_is_disabled_and_enabled_registration_resolves_durable_store_without_io()
    {
        var services = new ServiceCollection(); services.AddCentralManualDrawerAudits(Config(false));
        Assert.DoesNotContain(services, descriptor => descriptor.ServiceType == typeof(IManualDrawerAuditIngestionStore));
        var builder = WebApplication.CreateBuilder(); await using var app = builder.Build();
        app.MapCentralManualDrawerAuditsIfEnabled(Config(false)); Assert.Empty(((IEndpointRouteBuilder)app).DataSources.SelectMany(source => source.Endpoints));
        var enabled = Config(true); services = new ServiceCollection(); services.AddLogging(); services.AddSingleton<IConfiguration>(enabled);
        services.AddCentralManualDrawerAudits(enabled); await using var provider = services.BuildServiceProvider();
        Assert.True(provider.GetRequiredService<IOptions<CentralManualDrawerAuditOptions>>().Value.Enabled);
        Assert.IsType<PostgresManualDrawerAuditIngestionStore>(provider.GetRequiredService<IManualDrawerAuditIngestionStore>());
        var missing = Config(true); missing["ConnectionStrings:CentralDatabase"] = null;
        Assert.Throws<InvalidOperationException>(() => new ServiceCollection().AddCentralManualDrawerAudits(missing));
    }
    [Fact]
    public async Task Health_is_unhealthy_when_schema_is_not_ready()
    {
        var readiness = new Readiness { Ready = false }; var check = new CentralManualDrawerAuditHealthCheck(readiness);
        var result = await check.CheckHealthAsync(new()); Assert.Equal(HealthStatus.Unhealthy, result.Status); Assert.Null(result.Exception);
        readiness.Ready = true; Assert.Equal(HealthStatus.Healthy, (await check.CheckHealthAsync(new())).Status);
    }
    private static IConfiguration Config(bool enabled) => new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
    {
        ["CentralManualDrawerAudits:Enabled"] = enabled.ToString(),
        ["CentralCloudIngestion:Enabled"] = "true",
        ["CentralBranchMtls:Enabled"] = "true",
        ["CentralCloudIngestion:AuthenticationScheme"] = CentralBranchCertificateAuthentication.SchemeName,
        ["ConnectionStrings:CentralDatabase"] = "Host=127.0.0.1;Database=synthetic_audits"
    }).Build();
    private sealed record Response(int Status, string Body, string CacheControl);
    private sealed class Fixture : IAsyncDisposable
    {
        private readonly WebApplication _app;
        internal Store Store { get; } = new(); internal Readiness Readiness { get; } = new();
        internal IServiceProvider Services => _app.Services;
        private readonly RequestDelegate _pipeline;
        internal Fixture()
        {
            var builder = WebApplication.CreateBuilder(); builder.Services.AddSingleton<IManualDrawerAuditIngestionStore>(Store);
            builder.Services.AddSingleton<IPostgresManualDrawerAuditReadinessProbe>(Readiness); _app = builder.Build();
            _app.MapCentralManualDrawerAuditsIfEnabled(Config(true));
            var endpoint = Assert.Single(((IEndpointRouteBuilder)_app).DataSources.SelectMany(source => source.Endpoints));
            Assert.Equal(CentralCloudIngestionAuthorizationDefaults.PolicyName, endpoint.Metadata.GetMetadata<IAuthorizeData>()?.Policy);
            var pipeline = new ApplicationBuilder(_app.Services); pipeline.UseCentralManualDrawerAuditHttpsOnly(Config(true)); pipeline.Run(endpoint.RequestDelegate!);
            _pipeline = pipeline.Build();
        }
        internal Task<Response> Call(string payload, ClaimsPrincipal? principal = null, bool chunked = false, string contentType = "application/json", string scheme = "https", string? query = null) =>
            Bytes(Encoding.UTF8.GetBytes(payload), principal, chunked, contentType, scheme, query);
        internal async Task<Response> Bytes(byte[] payload, ClaimsPrincipal? principal = null, bool chunked = false, string contentType = "application/json", string scheme = "https", string? query = null)
        {
            var context = new DefaultHttpContext { RequestServices = Services, User = principal ?? Principal("branch") };
            context.Request.Scheme = scheme; context.Request.Path = CentralManualDrawerAuditEndpoints.Route; context.Request.Method = "POST";
            context.Request.QueryString = new QueryString(query); context.Request.ContentType = contentType;
            context.Request.ContentLength = chunked ? null : payload.Length; context.Request.Body = new MemoryStream(payload);
            context.Response.Body = new MemoryStream(); await _pipeline(context); context.Response.Body.Position = 0;
            return new(context.Response.StatusCode, await new StreamReader(context.Response.Body).ReadToEndAsync(), context.Response.Headers.CacheControl.ToString());
        }
        public ValueTask DisposeAsync() => _app.DisposeAsync();
    }
    private sealed class Readiness : IPostgresManualDrawerAuditReadinessProbe
    {
        internal bool Ready = true; internal int Calls;
        public Task<bool> IsReadyAsync(CancellationToken token = default) { Calls++; return Task.FromResult(Ready); }
    }
    private sealed class Store : IManualDrawerAuditIngestionStore
    {
        internal readonly List<ManualDrawerAuditEnvelope> Audits = []; internal int Calls; internal bool Unavailable;
        public Task<ManualDrawerAuditPersistenceResult> PersistAsync(ManualDrawerAuditEnvelope audit, CancellationToken token = default)
        {
            lock (Audits)
            {
                Calls++; if (Unavailable) throw new ManualDrawerAuditStoreUnavailableException(new InvalidOperationException("private storage details"));
                var saved = Audits.SingleOrDefault(value => value.BranchId == audit.BranchId && value.AuditId == audit.AuditId);
                if (saved is not null) return Task.FromResult(saved == audit ? ManualDrawerAuditPersistenceResult.AlreadyAccepted : ManualDrawerAuditPersistenceResult.Conflict);
                Audits.Add(audit); return Task.FromResult(ManualDrawerAuditPersistenceResult.Accepted);
            }
        }
    }
}

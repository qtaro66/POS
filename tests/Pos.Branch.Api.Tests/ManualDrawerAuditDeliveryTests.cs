using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Options;
using Pos.Application.Synchronization;
using Pos.Branch.Api.Synchronization;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Api.Tests;

public sealed class ManualDrawerAuditDeliveryTests : IDisposable
{
    private static readonly DateTimeOffset Now = new(2026, 12, 1, 3, 0, 0, TimeSpan.Zero);
    private const string RequestId = "00000000-0000-4000-8000-000000000001";
    private readonly string _path = Path.Combine(Path.GetTempPath(), $"drawer-audit-delivery-{Guid.NewGuid():N}.db");
    private static readonly string Payload = JsonSerializer.Serialize(new
    {
        SchemaVersion = 1,
        Kind = "ManualOpen",
        Receipt = new { SchemaVersion = 1, BranchId = "branch", RequestId, DrawerEventId = $"branch:{RequestId}:drawer-event:1", StoreSessionId = "store", ShiftId = "shift", QueuedAt = Now },
        RequesterEmployeeId = "employee",
        ApproverEmployeeId = "approver",
        DeviceId = "device",
        Status = "Pending",
        AttemptCount = 0,
        OccurredAt = Now
    });
    private static readonly ManualDrawerAuditLease Audit = new("branch", "outbox", $"branch:{RequestId}:drawer-event:1:Pending", Payload,
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(Payload))), "lease", "worker", Now.AddMinutes(1), 1);
    private static string Ack(ManualDrawerAuditLease audit, string status = "Accepted") => JsonSerializer.Serialize(new
    { schemaVersion = 1, branchId = audit.BranchId, auditId = audit.AuditId, contentSha256 = audit.PayloadSha256, status });
    private static HttpResponseMessage Json(string body, HttpStatusCode status = HttpStatusCode.OK) =>
        new(status) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
    private static HttpManualDrawerAuditTransport Transport(HttpMessageHandler handler, TimeSpan? timeout = null) =>
        new(new HttpClient(handler), new("https://central.example/api/v1/manual-drawer-audits"), timeout ?? TimeSpan.FromSeconds(2), TimeProvider.System);

    [Theory]
    [InlineData("Accepted")]
    [InlineData("AlreadyAccepted")]
    public async Task Matching_durable_ack_confirms_exact_immutable_payload(string status)
    {
        using var handler = new Handler(async (request, token) =>
        {
            Assert.Equal(HttpMethod.Post, request.Method);
            Assert.Equal("https://central.example/api/v1/manual-drawer-audits", request.RequestUri!.AbsoluteUri);
            Assert.Equal("application/json", request.Content!.Headers.ContentType!.MediaType);
            var wrapper = ManualDrawerAuditEnvelope.Parse(await request.Content.ReadAsStringAsync(token));
            Assert.Equal(Audit.PayloadJson, wrapper.ContentJson); Assert.Equal(Audit.PayloadSha256, wrapper.ContentSha256);
            Assert.Equal(Audit.AuditId, wrapper.AuditId); return Json(Ack(Audit, status));
        });
        Assert.Null(await Transport(handler).SendAsync(Audit, default));
    }

    [Theory]
    [InlineData("missing")]
    [InlineData("extra")]
    [InlineData("duplicate")]
    [InlineData("alias")]
    [InlineData("version")]
    [InlineData("branch")]
    [InlineData("audit")]
    [InlineData("hash")]
    [InlineData("status")]
    [InlineData("invalid-json")]
    [InlineData("type")]
    public async Task Invalid_or_foreign_ack_never_confirms(string fault)
    {
        var body = fault switch
        {
            "missing" => "{}",
            "extra" => Ack(Audit).Replace("{", "{\"pin\":\"not-accepted\","),
            "duplicate" => Ack(Audit).Replace("\"schemaVersion\":1", "\"schemaVersion\":1,\"schemaVersion\":1"),
            "alias" => Ack(Audit).Replace("\"schemaVersion\":1", "\"SchemaVersion\":1"),
            "version" => Ack(Audit).Replace("\"schemaVersion\":1", "\"schemaVersion\":2"),
            "branch" => Ack(Audit with { BranchId = "foreign" }),
            "audit" => Ack(Audit with { AuditId = "foreign" }),
            "hash" => Ack(Audit with { PayloadSha256 = new string('0', 64) }),
            "status" => Ack(Audit, "Queued"),
            "type" => Ack(Audit).Replace("\"schemaVersion\":1", "\"schemaVersion\":\"1\""),
            _ => "not-json"
        };
        using var handler = new Handler((_, _) => Task.FromResult(Json(body)));
        Assert.Equal(ManualDrawerAuditDeliveryFailure.AcknowledgmentUnavailable, await Transport(handler).SendAsync(Audit, default));
    }

    [Theory]
    [InlineData(202)]
    [InlineData(204)]
    [InlineData(302)]
    [InlineData(401)]
    [InlineData(409)]
    [InlineData(500)]
    public async Task Non200_never_confirms(int status)
    {
        using var handler = new Handler((_, _) => Task.FromResult(Json(Ack(Audit), (HttpStatusCode)status)));
        Assert.Equal(ManualDrawerAuditDeliveryFailure.CentralRejected, await Transport(handler).SendAsync(Audit, default));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Oversized_ack_is_bounded_with_or_without_length(bool chunked)
    {
        using var handler = new Handler((_, _) =>
        {
            var body = new string(' ', 4097) + Ack(Audit); var result = Json(body);
            if (chunked) { result.Content = new StreamContent(new NonSeekableStream(Encoding.UTF8.GetBytes(body))); result.Content.Headers.ContentType = new("application/json"); }
            return Task.FromResult(result);
        });
        Assert.Equal(ManualDrawerAuditDeliveryFailure.AcknowledgmentUnavailable, await Transport(handler).SendAsync(Audit, default));
    }

    [Fact]
    public async Task Wrong_ack_media_type_and_corrupt_local_payload_are_not_accepted()
    {
        var calls = 0;
        using var handler = new Handler((_, _) =>
        {
            calls++; var response = Json(Ack(Audit)); response.Content.Headers.ContentType = new("text/plain");
            return Task.FromResult(response);
        });
        Assert.Equal(ManualDrawerAuditDeliveryFailure.AcknowledgmentUnavailable, await Transport(handler).SendAsync(Audit, default));
        await Assert.ThrowsAnyAsync<ArgumentException>(() => Transport(handler).SendAsync(Audit with { PayloadSha256 = new string('0', 64) }, default));
        Assert.Equal(1, calls);
    }

    [Theory]
    [InlineData("http://central.example/api/v1/manual-drawer-audits")]
    [InlineData("https://central.example/other")]
    [InlineData("https://user:password@central.example/api/v1/manual-drawer-audits")]
    [InlineData("https://central.example/api/v1/manual-drawer-audits?target=other")]
    public void Transport_endpoint_cannot_override_security_or_route(string endpoint)
    {
        using var client = new HttpClient();
        Assert.Throws<ArgumentException>(() => new HttpManualDrawerAuditTransport(client, new(endpoint), TimeSpan.FromSeconds(1), TimeProvider.System));
    }

    [Fact]
    public async Task Timeout_transport_failure_and_shutdown_do_not_claim_success()
    {
        using var lost = new Handler((_, _) => throw new HttpRequestException("lost"));
        Assert.Equal(ManualDrawerAuditDeliveryFailure.TransportUnavailable, await Transport(lost).SendAsync(Audit, default));
        using var stalled = new Handler(async (_, token) => { await Task.Delay(Timeout.InfiniteTimeSpan, token); return Json("{}"); });
        Assert.Equal(ManualDrawerAuditDeliveryFailure.TransportUnavailable, await Transport(stalled, TimeSpan.FromMilliseconds(20)).SendAsync(Audit, default));
        using var cancel = new CancellationTokenSource(); cancel.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => Transport(stalled).SendAsync(Audit, cancel.Token));
    }

    private async Task<SqliteTableSessionCommandStore> Seed()
    {
        var store = new SqliteTableSessionCommandStore(_path); await store.InitializeAsync();
        await store.ExecuteStoreLifecycleAsync("branch", new("open", "store", "shift", StoreLifecycleAction.OpenStore, 500,
            new("employee", "device", Now, new(2026, 12, 1))));
        await using var connection = new SqliteConnection($"Data Source={_path};Pooling=False"); await connection.OpenAsync();
        using var command = connection.CreateCommand(); command.CommandText = """
            INSERT INTO printer_profiles(printer_id,branch_id,display_name,production_station_id,host,port,protocol,
                compatibility_profile_id,manufacturer,model,paper_width_millimeters,dpi,printable_width_dots,
                render_mode,thai_encoding_mode,status_mode,supports_cash_drawer,cutter_command_hex,drawer_pulse_command_hex,
                connect_timeout_ms,send_timeout_ms,maximum_automatic_retries_before_send,automatic_retry_backoff_ms,is_active,updated_at)
            VALUES('printer','branch','Cashier','Cashier','drawer.invalid',9100,'RawTcpEscPos','fixture','Test','Fixture',
                80,203,576,'BitmapRaster','UnicodeRaster','Unsupported',1,'1D5601','1B700019FA',2000,10000,0,1000,1,$now);
            """; command.Parameters.AddWithValue("$now", Now.ToString("O")); await command.ExecuteNonQueryAsync();
        await store.QueueManualDrawerAsync("branch", new(RequestId, "store", "shift", "device", "employee", "approver", Now)); return store;
    }
    private async Task<string> Business()
    {
        await using var connection = new SqliteConnection($"Data Source={_path};Mode=ReadOnly;Pooling=False"); await connection.OpenAsync();
        var tables = new[] { "manual_drawer_events", "manual_drawer_requests", "manual_drawer_audit", "manual_drawer_sync_outbox", "print_jobs", "print_attempts", "cash_sales", "command_receipts", "cloud_sync_outbox" };
        var result = new StringBuilder();
        foreach (var table in tables)
        {
            using var command = connection.CreateCommand(); command.CommandText = $"SELECT * FROM {table} ORDER BY rowid;";
            await using var reader = await command.ExecuteReaderAsync(); while (await reader.ReadAsync())
            { for (var i = 0; i < reader.FieldCount; i++) { result.Append(reader.GetValue(i)).Append('|'); } }
        }
        return result.ToString();
    }
    private static ManualDrawerAuditDeliveryCycle Cycle(SqliteTableSessionCommandStore store, IManualDrawerAuditTransport transport, Clock clock) =>
        new(store, transport, clock, Options.Create(new ManualDrawerAuditDeliveryOptions { Enabled = true, BranchId = "branch", RetryDelay = TimeSpan.FromSeconds(10), MaximumRetryDelay = TimeSpan.FromSeconds(20) }));
    private static Task<ManualDrawerAuditDeliveryStatus> Status(SqliteTableSessionCommandStore store, DateTimeOffset now) =>
        store.ReadManualDrawerAuditDeliveryAsync("branch", "employee", "device", now);

    [Fact]
    public async Task Lost_ack_restarts_same_evidence_and_duplicate_ack_confirms_without_any_physical_change()
    {
        var store = await Seed(); var before = await Business(); var clock = new Clock(); var bodies = new List<string>();
        using var handler = new Handler(async (request, token) =>
        {
            var body = await request.Content!.ReadAsStringAsync(token); bodies.Add(body);
            if (bodies.Count == 1) { throw new HttpRequestException("central persisted, ack lost"); }
            var envelope = ManualDrawerAuditEnvelope.Parse(body);
            return Json(Ack(Audit with { AuditId = envelope.AuditId, PayloadSha256 = envelope.ContentSha256 }, "AlreadyAccepted"));
        });
        Assert.True(await Cycle(store, Transport(handler), clock).RunOnceAsync()); Assert.Equal(1, (await Status(store, Now)).PendingCount);
        var reopened = new SqliteTableSessionCommandStore(_path);
        Assert.False(await Cycle(reopened, Transport(handler), clock).RunOnceAsync()); clock.Utc = Now.AddSeconds(10);
        Assert.True(await Cycle(reopened, Transport(handler), clock).RunOnceAsync()); Assert.Equal(bodies[0], bodies[1]);
        Assert.Equal(1, (await Status(reopened, clock.Utc)).DeliveredCount); Assert.Equal(before, await Business());
    }

    [Fact]
    public async Task Stale_sender_and_shutdown_leave_reclaimable_audit_without_changing_dispatch_state()
    {
        var store = await Seed(); var before = await Business(); var clock = new Clock(); ManualDrawerAuditLease? replacement = null;
        var transport = new DelegateTransport(async (_, token) =>
        { clock.Utc = Now.AddMinutes(1); replacement = await store.ClaimManualDrawerAuditAsync("branch", "replacement", clock.Utc, TimeSpan.FromMinutes(1), token); return null; });
        Assert.True(await Cycle(store, transport, clock).RunOnceAsync()); Assert.NotNull(replacement);
        Assert.Equal(0, (await Status(store, clock.Utc)).DeliveredCount); Assert.Equal(before, await Business());
        clock.Utc = Now.AddMinutes(2); using var stop = new CancellationTokenSource();
        var cancel = new DelegateTransport((_, token) => { stop.Cancel(); token.ThrowIfCancellationRequested(); return Task.FromResult<ManualDrawerAuditDeliveryFailure?>(null); });
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => Cycle(store, cancel, clock).RunOnceAsync(stop.Token));
        Assert.Null(await store.ClaimManualDrawerAuditAsync("branch", "next", clock.Utc.AddSeconds(59), TimeSpan.FromMinutes(1)));
        Assert.NotNull(await store.ClaimManualDrawerAuditAsync("branch", "next", clock.Utc.AddMinutes(1), TimeSpan.FromMinutes(1))); Assert.Equal(before, await Business());
    }

    [Fact]
    public async Task Retry_backoff_caps_and_never_sends_early()
    {
        var store = await Seed(); var clock = new Clock(); var attempts = new List<int>();
        var transport = new DelegateTransport((lease, _) => { attempts.Add(lease.AttemptCount); return Task.FromResult<ManualDrawerAuditDeliveryFailure?>(ManualDrawerAuditDeliveryFailure.CentralRejected); });
        var cycle = Cycle(store, transport, clock); Assert.True(await cycle.RunOnceAsync());
        foreach (var seconds in new[] { 9, 29, 49 }) { clock.Utc = Now.AddSeconds(seconds); Assert.False(await cycle.RunOnceAsync()); clock.Utc = Now.AddSeconds(seconds + 1); Assert.True(await cycle.RunOnceAsync()); }
        Assert.Equal(new[] { 1, 2, 3, 4 }, attempts); Assert.Equal(0, (await Status(store, clock.Utc)).DeliveredCount);
    }

    private Dictionary<string, string?> Configuration() => new()
    {
        ["BranchManualDrawerAuditDelivery:Enabled"] = "true",
        ["BranchManualDrawerAuditDelivery:BranchId"] = "branch",
        ["BranchManualDrawerAuditDelivery:CentralOrigin"] = "https://central.example",
        ["BranchOrdering:Enabled"] = "true",
        ["BranchOrdering:DatabasePath"] = _path,
        ["BranchCentralMtls:Enabled"] = "true"
    };
    [Fact]
    public void Disabled_default_installs_no_publisher_writer_or_http_client()
    {
        var services = new ServiceCollection(); var config = new ConfigurationBuilder().Build(); services.AddSingleton<IConfiguration>(config); services.AddManualDrawerAuditDelivery(config);
        using var provider = services.BuildServiceProvider(); Assert.False(provider.GetRequiredService<IOptions<ManualDrawerAuditDeliveryOptions>>().Value.Enabled);
        Assert.Empty(provider.GetServices<IHostedService>()); Assert.Null(provider.GetService<IManualDrawerAuditTransport>()); Assert.Null(provider.GetService<ManualDrawerAuditDeliveryCycle>()); Assert.Null(provider.GetService<IHttpClientFactory>()); Assert.False(File.Exists(_path));
    }
    [Theory]
    [InlineData("BranchManualDrawerAuditDelivery:CentralOrigin", "http://central.example")]
    [InlineData("BranchManualDrawerAuditDelivery:CentralOrigin", "https://central.example/path")]
    [InlineData("BranchManualDrawerAuditDelivery:CentralOrigin", "https://user:password@central.example")]
    [InlineData("BranchManualDrawerAuditDelivery:BranchId", " branch")]
    [InlineData("BranchManualDrawerAuditDelivery:BranchId", "branch\nother")]
    [InlineData("BranchManualDrawerAuditDelivery:RequestTimeout", "00:00:00")]
    [InlineData("BranchManualDrawerAuditDelivery:LeaseDuration", "00:00:10")]
    [InlineData("BranchManualDrawerAuditDelivery:IdleDelay", "00:00:00")]
    [InlineData("BranchManualDrawerAuditDelivery:RetryDelay", "00:00:00")]
    [InlineData("BranchManualDrawerAuditDelivery:MaximumRetryDelay", "00:00:01")]
    [InlineData("BranchCentralMtls:Enabled", "false")]
    [InlineData("BranchOrdering:Enabled", "false")]
    [InlineData("BranchOrdering:DatabasePath", "relative.db")]
    public void Unsafe_configuration_is_rejected(string key, string value)
    {
        var values = Configuration(); values[key] = value; using var provider = Provider(values, new HandlerFactory());
        Assert.Throws<OptionsValidationException>(() => provider.GetRequiredService<IOptions<ManualDrawerAuditDeliveryOptions>>().Value);
    }
    [Fact]
    public void Enabled_composition_requires_and_uses_authenticated_factory()
    {
        using (var missing = Provider(Configuration(), null)) { Assert.Throws<OptionsValidationException>(() => missing.GetRequiredService<IOptions<ManualDrawerAuditDeliveryOptions>>().Value); }
        var factory = new HandlerFactory(); using var provider = Provider(Configuration(), factory);
        Assert.True(provider.GetRequiredService<IOptions<ManualDrawerAuditDeliveryOptions>>().Value.Enabled);
        Assert.IsType<HttpManualDrawerAuditTransport>(provider.GetRequiredService<IManualDrawerAuditTransport>());
        Assert.Single(provider.GetServices<IHostedService>()); Assert.NotNull(provider.GetRequiredService<ManualDrawerAuditDeliveryCycle>());
        Assert.Equal(1, factory.Calls); Assert.False(File.Exists(_path));
    }
    private static ServiceProvider Provider(Dictionary<string, string?> values, HandlerFactory? factory)
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(values).Build(); var services = new ServiceCollection(); services.AddLogging(); services.AddSingleton<IConfiguration>(config);
        if (factory is not null) { services.AddSingleton<IBranchCloudDeliveryAuthenticatedHttpHandlerFactory>(factory); }
        services.AddManualDrawerAuditDelivery(config); return services.BuildServiceProvider();
    }
    private sealed class Clock : TimeProvider { public DateTimeOffset Utc { get; set; } = Now; public override DateTimeOffset GetUtcNow() => Utc; }
    private sealed class Handler(Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> send) : HttpMessageHandler
    { protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token) => send(request, token); }
    private sealed class NonSeekableStream(byte[] bytes) : MemoryStream(bytes) { public override bool CanSeek => false; }
    private sealed class DelegateTransport(Func<ManualDrawerAuditLease, CancellationToken, Task<ManualDrawerAuditDeliveryFailure?>> send) : IManualDrawerAuditTransport
    { public Task<ManualDrawerAuditDeliveryFailure?> SendAsync(ManualDrawerAuditLease audit, CancellationToken token) => send(audit, token); }
    private sealed class HandlerFactory : IBranchCloudDeliveryAuthenticatedHttpHandlerFactory
    { public int Calls { get; private set; } public HttpMessageHandler CreateHandler() { Calls++; return new Handler((_, _) => Task.FromResult(Json("{}"))); } }
    public void Dispose() { SqliteConnection.ClearAllPools(); foreach (var suffix in new[] { "", "-wal", "-shm" }) { File.Delete(_path + suffix); } }
}

using System.Collections.Concurrent;
using System.Net;
using System.Net.Security;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Server.Kestrel.Https;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Pos.Application.Synchronization;
using Pos.Branch.Api.Synchronization;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Central.Api.Synchronization;
using Pos.Central.Persistence;

namespace Pos.Central.Api.Tests;

internal enum ManualDrawerSecureCertificate { Registered, Unregistered, None }

// Real loopback HTTP/HTTPS and certificate authentication. PostgreSQL sessions
// and readiness default to controlled fakes; explicit factories can supply the
// isolated native acceptance database. No device transport is built.
internal sealed class ManualDrawerSecureFixture : IAsyncDisposable
{
    internal const string BranchId = "branch";
    internal const string RequestId = "00000000-0000-4000-8000-000000000001";
    private const string Prefix = "pos-drawer-secure-";
    private readonly string _name = Prefix + Guid.NewGuid().ToString("N");
    private readonly string _directory;
    private readonly List<X509Certificate2> _certificates = [];
    private readonly List<HttpClient> _clients = [];
    private readonly Func<IManualDrawerAuditIngestionStore>? _storeFactory;
    private readonly Func<IPostgresManualDrawerAuditReadinessProbe>? _readinessFactory;
    private X509Certificate2 _root = null!;
    private WebApplication _app = null!;
    internal IConfiguration Configuration => _app.Configuration;
    internal Uri HttpsOrigin { get; private set; } = null!;
    internal Uri HttpOrigin { get; private set; } = null!;
    internal string DatabasePath => Path.Combine(_directory, "branch.db");
    internal SqliteTableSessionCommandStore Store { get; private set; } = null!;
    internal MutableClock Clock { get; } = new();
    internal CentralSessions Sessions { get; } = new();
    internal bool UsesControlledPostgres => _storeFactory is null;
    internal bool Ready { get; set; } = true;
    internal bool LoseNextAcknowledgement { get; set; }
    internal bool RedirectNext { get; set; }
    internal bool WrongAcknowledgementBranch { get; set; }
    internal bool WrongAcknowledgementHash { get; set; }
    internal bool HoldNextResponse { get; set; }
    internal TaskCompletionSource ResponseHeld { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
    internal TaskCompletionSource ReleaseResponse { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
    internal int RedirectTargetRequests { get; private set; }
    internal List<string> ReceivedPayloads { get; } = [];
    internal List<string> Acknowledgements { get; } = [];
    internal HttpClient Client { get; private set; } = null!;

    private ManualDrawerSecureFixture(Func<IManualDrawerAuditIngestionStore>? storeFactory,
        Func<IPostgresManualDrawerAuditReadinessProbe>? readinessFactory)
    {
        _storeFactory = storeFactory; _readinessFactory = readinessFactory;
        _directory = Path.Combine(Path.GetTempPath(), _name);
        Directory.CreateDirectory(_directory);
    }

    internal static async Task<ManualDrawerSecureFixture> CreateAsync(Func<IManualDrawerAuditIngestionStore>? storeFactory = null,
        Func<IPostgresManualDrawerAuditReadinessProbe>? readinessFactory = null)
    {
        if ((storeFactory is null) != (readinessFactory is null))
        { throw new ArgumentException("Both PostgreSQL acceptance factories must be supplied together."); }
        var fixture = new ManualDrawerSecureFixture(storeFactory, readinessFactory);
        try { await fixture.InitializeAsync(); return fixture; }
        catch { await fixture.DisposeAsync(); throw; }
    }

    private async Task InitializeAsync()
    {
        var now = DateTimeOffset.UtcNow;
        using var rootKey = RSA.Create(2048);
        var request = new CertificateRequest("CN=Ephemeral drawer acceptance CA", rootKey, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
        request.CertificateExtensions.Add(new X509BasicConstraintsExtension(true, false, 0, true));
        request.CertificateExtensions.Add(new X509KeyUsageExtension(X509KeyUsageFlags.KeyCertSign, true));
        _root = request.CreateSelfSigned(now.AddDays(-1), now.AddDays(2)); _certificates.Add(_root);
        using var serverKey = RSA.Create(2048); var server = Issue(_root, serverKey, now, false); _certificates.Add(server);
        using var branchKey = RSA.Create(2048); var branch = Issue(_root, branchKey, now, true); _certificates.Add(branch);
        using var unknownKey = RSA.Create(2048); var unknown = Issue(_root, unknownKey, now, true); _certificates.Add(unknown);
        await WriteCertificateAsync("registered", branch, branchKey); await WriteCertificateAsync("unregistered", unknown, unknownKey);
        var builder = WebApplication.CreateBuilder(); builder.Logging.ClearProviders();
        var registry = CentralBranchCertificateAuthentication.RegistryPath + ":0:";
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["CentralManualDrawerAudits:Enabled"] = "true",
            ["CentralCloudIngestion:Enabled"] = "true",
            ["CentralCloudIngestion:AuthenticationScheme"] = CentralBranchCertificateAuthentication.SchemeName,
            ["CentralBranchMtls:Enabled"] = "true",
            ["ConnectionStrings:CentralDatabase"] = "Host=127.0.0.1;Database=synthetic_acceptance",
            [registry + "Sha256"] = branch.GetCertHashString(HashAlgorithmName.SHA256),
            [registry + "BranchId"] = BranchId,
            [registry + "Enabled"] = "true"
        });
        builder.WebHost.ConfigureKestrel(options =>
        {
            options.Listen(IPAddress.Loopback, 0);
            options.Listen(IPAddress.Loopback, 0, listener => listener.UseHttps(https =>
            {
                https.ServerCertificate = server; https.ClientCertificateMode = ClientCertificateMode.AllowCertificate;
                https.ClientCertificateValidation = (leaf, _, _) => TrustRoot(leaf, _root, client: true);
            }));
        });
        builder.Services.AddSingleton(TimeProvider.System);
        builder.Services.AddAuthentication().AddScheme<AuthenticationSchemeOptions, CentralBranchCertificateAuthentication>(CentralBranchCertificateAuthentication.SchemeName, _ => { });
        builder.Services.AddCentralCloudIngestionAuthorization(CentralBranchCertificateAuthentication.SchemeName);
        builder.Services.AddCentralManualDrawerAudits(builder.Configuration);
        builder.Services.AddSingleton<IManualDrawerAuditIngestionStore>(UsesControlledPostgres
            ? new PostgresManualDrawerAuditIngestionStore(Sessions)
            : _storeFactory!() ?? throw new InvalidOperationException("The PostgreSQL acceptance store was not supplied."));
        builder.Services.AddSingleton<IPostgresManualDrawerAuditReadinessProbe>(UsesControlledPostgres
            ? new Readiness(this)
            : _readinessFactory!() ?? throw new InvalidOperationException("The PostgreSQL acceptance readiness probe was not supplied."));
        _app = builder.Build();
        _app.UseCentralManualDrawerAuditHttpsOnly(_app.Configuration);
        _app.UseHttpsRedirection();
        _app.UseCentralCloudIngestionSecurityIfEnabled(_app.Configuration);
        _app.Use(async (context, next) =>
        {
            if (context.Request.Path != CentralManualDrawerAuditEndpoints.Route) { await next(context); return; }
            context.Request.EnableBuffering();
            using (var reader = new StreamReader(context.Request.Body, Encoding.UTF8, leaveOpen: true))
            { ReceivedPayloads.Add(await reader.ReadToEndAsync(context.RequestAborted)); }
            context.Request.Body.Position = 0;
            if (RedirectNext)
            {
                RedirectNext = false; context.Response.StatusCode = 307;
                context.Response.Headers.Location = new Uri(HttpsOrigin, "/redirect-target").AbsoluteUri; return;
            }
            var actual = context.Response.Body;
            await using var captured = new MemoryStream(); context.Response.Body = captured;
            try
            {
                await next(context);
                var bytes = captured.ToArray();
                if (context.Response.StatusCode == 200)
                {
                    using var ack = JsonDocument.Parse(bytes); var root = ack.RootElement;
                    Acknowledgements.Add(root.GetProperty("status").GetString()!);
                    if (LoseNextAcknowledgement) { LoseNextAcknowledgement = false; context.Abort(); return; }
                    if (HoldNextResponse)
                    {
                        HoldNextResponse = false; ResponseHeld.TrySetResult();
                        await ReleaseResponse.Task.WaitAsync(context.RequestAborted);
                    }
                    if (WrongAcknowledgementBranch || WrongAcknowledgementHash)
                    {
                        bytes = JsonSerializer.SerializeToUtf8Bytes(new
                        {
                            schemaVersion = 1,
                            branchId = WrongAcknowledgementBranch ? "foreign" : root.GetProperty("branchId").GetString(),
                            auditId = root.GetProperty("auditId").GetString(),
                            contentSha256 = WrongAcknowledgementHash ? new string('0', 64) : root.GetProperty("contentSha256").GetString(),
                            status = root.GetProperty("status").GetString()
                        });
                    }
                }
                context.Response.Body = actual; context.Response.ContentLength = bytes.Length;
                await actual.WriteAsync(bytes, context.RequestAborted);
            }
            finally { context.Response.Body = actual; }
        });
        _app.MapPost("/redirect-target", () => { RedirectTargetRequests++; return Results.Ok(); });
        _app.MapCentralManualDrawerAuditsIfEnabled(_app.Configuration);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30)); await _app.StartAsync(timeout.Token);
        HttpsOrigin = new Uri(_app.Urls.Single(url => url.StartsWith("https:", StringComparison.Ordinal)));
        HttpOrigin = new Uri(_app.Urls.Single(url => url.StartsWith("http:", StringComparison.Ordinal)));
        Client = CreateClient(); await SeedBranchAsync();
    }

    private Task WriteCertificateAsync(string name, X509Certificate2 certificate, RSA key) => Task.WhenAll(
        File.WriteAllTextAsync(Path.Combine(_directory, name + ".crt"), certificate.ExportCertificatePem()),
        File.WriteAllTextAsync(Path.Combine(_directory, name + ".key"), key.ExportPkcs8PrivateKeyPem()));

    internal HttpClient CreateClient(ManualDrawerSecureCertificate kind = ManualDrawerSecureCertificate.Registered)
    {
        HttpClientHandler handler;
        if (kind == ManualDrawerSecureCertificate.None) { handler = new() { AllowAutoRedirect = false }; }
        else
        {
            var name = kind == ManualDrawerSecureCertificate.Registered ? "registered" : "unregistered";
            var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
            { ["BranchCentralMtls:CertificatePath"] = Path.Combine(_directory, name + ".crt"), ["BranchCentralMtls:PrivateKeyPath"] = Path.Combine(_directory, name + ".key") }).Build();
            handler = Assert.IsAssignableFrom<HttpClientHandler>(new BranchCertificateHttpHandlerFactory(config).CreateHandler());
            Assert.False(handler.AllowAutoRedirect);
        }
        handler.UseProxy = false; handler.CheckCertificateRevocationList = false;
        handler.ServerCertificateCustomValidationCallback = (_, leaf, _, errors) => leaf is not null &&
            (errors & ~SslPolicyErrors.RemoteCertificateChainErrors) == SslPolicyErrors.None && TrustRoot(leaf, _root, client: false);
        var client = new HttpClient(handler) { Timeout = Timeout.InfiniteTimeSpan }; _clients.Add(client); return client;
    }

    internal ManualDrawerAuditDeliveryCycle Cycle(SqliteTableSessionCommandStore? store = null, HttpClient? client = null) =>
        new(store ?? Store, new HttpManualDrawerAuditTransport(client ?? Client, new Uri(HttpsOrigin, HttpManualDrawerAuditTransport.Route),
            TimeSpan.FromSeconds(15), TimeProvider.System), Clock, Options.Create(new ManualDrawerAuditDeliveryOptions
            { Enabled = true, BranchId = BranchId, LeaseDuration = TimeSpan.FromMinutes(1), RetryDelay = TimeSpan.FromSeconds(10) }));
    internal Task<ManualDrawerAuditDeliveryStatus> DeliveryAsync() => Store.ReadManualDrawerAuditDeliveryAsync(BranchId, "requester", "device", Clock.Utc);
    internal async Task<ManualDrawerAuditDeliveryDetail> InspectionAsync() =>
        await Store.ReadManualDrawerAuditRequestDeliveryAsync(BranchId, "requester", "device", RequestId, Clock.Utc) ?? throw new InvalidOperationException("Missing synthetic request.");
    internal async Task<string> PayloadAsync()
    {
        await using var connection = new SqliteConnection($"Data Source={DatabasePath};Mode=ReadOnly;Pooling=False"); await connection.OpenAsync();
        using var command = connection.CreateCommand(); command.CommandText = "SELECT audit_id,content_json,content_sha256 FROM manual_drawer_sync_outbox ORDER BY rowid LIMIT 1;";
        await using var reader = await command.ExecuteReaderAsync(); Assert.True(await reader.ReadAsync());
        return ManualDrawerAuditEnvelope.Create(BranchId, reader.GetString(0), reader.GetString(1), reader.GetString(2)).ToJson();
    }
    private async Task SeedBranchAsync()
    {
        Store = new SqliteTableSessionCommandStore(DatabasePath); await Store.InitializeAsync();
        await Store.ExecuteStoreLifecycleAsync(BranchId, new("open", "store", "shift", StoreLifecycleAction.OpenStore, 500,
            new("requester", "device", Clock.Utc, DateOnly.FromDateTime(Clock.Utc.UtcDateTime))));
        await using var connection = new SqliteConnection($"Data Source={DatabasePath};Pooling=False"); await connection.OpenAsync();
        using var command = connection.CreateCommand(); command.CommandText = """
            INSERT INTO printer_profiles(printer_id,branch_id,display_name,production_station_id,host,port,protocol,
                compatibility_profile_id,manufacturer,model,paper_width_millimeters,dpi,printable_width_dots,
                render_mode,thai_encoding_mode,status_mode,supports_cash_drawer,cutter_command_hex,drawer_pulse_command_hex,
                connect_timeout_ms,send_timeout_ms,maximum_automatic_retries_before_send,automatic_retry_backoff_ms,is_active,updated_at)
            VALUES('printer','branch','Cashier','Cashier','drawer.invalid',9100,'RawTcpEscPos','fixture','Test','Fixture',
                80,203,576,'BitmapRaster','UnicodeRaster','Unsupported',1,'1D5601','1B700019FA',2000,10000,0,1000,1,$now);
            """; command.Parameters.AddWithValue("$now", Clock.Utc.ToString("O")); await command.ExecuteNonQueryAsync();
        await Store.QueueManualDrawerAsync(BranchId, new(RequestId, "store", "shift", "device", "requester", "approver", Clock.Utc));
    }
    internal async Task<string> FingerprintAsync()
    {
        await using var connection = new SqliteConnection($"Data Source={DatabasePath};Mode=ReadOnly;Pooling=False"); await connection.OpenAsync();
        var tables = new[] { "manual_drawer_events", "manual_drawer_requests", "manual_drawer_audit", "manual_drawer_sync_outbox", "print_jobs", "print_attempts", "cash_sales", "command_receipts", "cloud_sync_outbox", "order_batches", "order_lines", "table_sessions", "store_lifecycle_commands" };
        var result = new StringBuilder();
        foreach (var table in tables)
        {
            using var command = connection.CreateCommand(); command.CommandText = $"SELECT * FROM {table} ORDER BY rowid;";
            await using var reader = await command.ExecuteReaderAsync();
            while (await reader.ReadAsync()) { for (var i = 0; i < reader.FieldCount; i++) { result.Append(reader.GetValue(i)).Append('|'); } }
        }
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(result.ToString())));
    }
    private static X509Certificate2 Issue(X509Certificate2 root, RSA key, DateTimeOffset now, bool client)
    {
        var request = new CertificateRequest(client ? "CN=Ephemeral branch" : "CN=Ephemeral loopback", key, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
        request.CertificateExtensions.Add(new X509BasicConstraintsExtension(false, false, 0, true));
        request.CertificateExtensions.Add(new X509KeyUsageExtension(X509KeyUsageFlags.DigitalSignature, true));
        request.CertificateExtensions.Add(new X509EnhancedKeyUsageExtension(new OidCollection { new(client ? "1.3.6.1.5.5.7.3.2" : "1.3.6.1.5.5.7.3.1") }, true));
        if (!client) { var names = new SubjectAlternativeNameBuilder(); names.AddIpAddress(IPAddress.Loopback); request.CertificateExtensions.Add(names.Build()); }
        using var leaf = request.Create(root, now.AddHours(-1), now.AddHours(1), RandomNumberGenerator.GetBytes(16));
        using var withKey = leaf.CopyWithPrivateKey(key); return X509CertificateLoader.LoadPkcs12(withKey.Export(X509ContentType.Pkcs12), null);
    }
    private static bool TrustRoot(X509Certificate2 leaf, X509Certificate2 root, bool client)
    {
        using var chain = new X509Chain(); chain.ChainPolicy.TrustMode = X509ChainTrustMode.CustomRootTrust;
        chain.ChainPolicy.ApplicationPolicy.Add(new Oid(client ? "1.3.6.1.5.5.7.3.2" : "1.3.6.1.5.5.7.3.1"));
        chain.ChainPolicy.CustomTrustStore.Add(root); chain.ChainPolicy.RevocationMode = X509RevocationMode.NoCheck;
        chain.ChainPolicy.DisableCertificateDownloads = true; return chain.Build(leaf);
    }
    internal sealed class MutableClock : TimeProvider { internal DateTimeOffset Utc { get; set; } = DateTimeOffset.UtcNow; public override DateTimeOffset GetUtcNow() => Utc; }
    private sealed class Readiness(ManualDrawerSecureFixture fixture) : IPostgresManualDrawerAuditReadinessProbe
    { public Task<bool> IsReadyAsync(CancellationToken token = default) => Task.FromResult(fixture.Ready); }
    internal sealed class CentralSessions : IPostgresManualDrawerAuditSessionFactory
    {
        private readonly SemaphoreSlim _transaction = new(1);
        private readonly ConcurrentDictionary<(string Branch, string Audit), PostgresManualDrawerAuditRecord> _rows = [];
        internal IReadOnlyCollection<PostgresManualDrawerAuditRecord> Rows => _rows.Values.ToArray();
        internal int InsertCount; internal int CommitCount;
        public async ValueTask<IPostgresManualDrawerAuditSession> OpenTransactionAsync(CancellationToken token = default)
        { await _transaction.WaitAsync(token); return new Session(this); }
        private sealed class Session(CentralSessions owner) : IPostgresManualDrawerAuditSession
        {
            private PostgresManualDrawerAuditRecord? _staged;
            public Task<bool> TryInsertAsync(PostgresManualDrawerAuditRecord audit, CancellationToken token = default)
            { token.ThrowIfCancellationRequested(); if (owner._rows.ContainsKey((audit.BranchId, audit.AuditId))) return Task.FromResult(false); _staged = audit; return Task.FromResult(true); }
            public Task<IReadOnlyList<PostgresManualDrawerAuditRecord>> ReadIdentityMatchesAsync(PostgresManualDrawerAuditRecord audit, CancellationToken token = default) =>
                Task.FromResult<IReadOnlyList<PostgresManualDrawerAuditRecord>>(owner._rows.TryGetValue((audit.BranchId, audit.AuditId), out var saved) ? [saved] : []);
            public Task CommitAsync(CancellationToken token = default)
            {
                token.ThrowIfCancellationRequested(); owner.CommitCount++;
                if (_staged is not null) { if (!owner._rows.TryAdd((_staged.BranchId, _staged.AuditId), _staged)) throw new InvalidOperationException("Synthetic duplicate transaction."); owner.InsertCount++; _staged = null; }
                return Task.CompletedTask;
            }
            public ValueTask DisposeAsync() { _staged = null; owner._transaction.Release(); return ValueTask.CompletedTask; }
        }
    }
    public async ValueTask DisposeAsync()
    {
        ReleaseResponse.TrySetResult();
        foreach (var client in _clients) client.Dispose();
        try
        {
            if (_app is not null)
            {
                using var stop = new CancellationTokenSource(TimeSpan.FromSeconds(10));
                try { await _app.StopAsync(stop.Token); } finally { await _app.DisposeAsync(); }
            }
        }
        finally
        {
            foreach (var certificate in _certificates) certificate.Dispose(); SqliteConnection.ClearAllPools();
            var target = Path.GetFullPath(_directory); var temp = Path.GetFullPath(Path.GetTempPath()).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            if (!target.StartsWith(temp, OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal) ||
                Path.GetFileName(target) != _name || !_name.StartsWith(Prefix, StringComparison.Ordinal) || !Guid.TryParseExact(_name[Prefix.Length..], "N", out _) ||
                new DirectoryInfo(target).LinkTarget is not null || (File.GetAttributes(target) & FileAttributes.ReparsePoint) != 0)
            { throw new InvalidOperationException("Unsafe synthetic acceptance cleanup target."); }
            Directory.Delete(target, recursive: true);
        }
    }
}

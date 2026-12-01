using System.Net;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Options;
using Pos.Branch.Api.Synchronization;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Central.Api.Synchronization;
using Pos.Central.Persistence;

namespace Pos.Central.Api.Tests;

public sealed class ManualDrawerAuditRoundTripTests : IDisposable
{
    private readonly string _path = Path.Combine(Path.GetTempPath(), $"drawer-audit-roundtrip-{Guid.NewGuid():N}.db");
    private static readonly DateTimeOffset Now = new(2026, 12, 1, 3, 0, 0, TimeSpan.Zero);
    private const string RequestId = "00000000-0000-4000-8000-000000000001";

    [Fact]
    public async Task Actual_receiver_and_store_deduplicate_lost_ack_after_branch_restart_without_physical_changes()
    {
        var branch = await Seed(); var immutable = await Fingerprint(); var clock = new Clock();
        var sessions = new Sessions(); var central = new PostgresManualDrawerAuditIngestionStore(sessions);
        await using var app = WebApplication.CreateBuilder().Build();
        var requests = new List<string>(); var acknowledgements = new List<string>();
        using var peer = new Peer(async (request, token) =>
        {
            var payload = await request.Content!.ReadAsStringAsync(token); requests.Add(payload);
            var context = new DefaultHttpContext
            {
                RequestServices = app.Services,
                User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(CentralCloudClaimTypes.BranchId, "branch")], "synthetic-trusted-certificate"))
            };
            context.Request.Scheme = "https"; context.Request.Method = "POST";
            context.Request.Path = CentralManualDrawerAuditEndpoints.Route; context.Request.ContentType = "application/json";
            var bytes = Encoding.UTF8.GetBytes(payload); context.Request.ContentLength = bytes.Length;
            await using var input = new MemoryStream(bytes); context.Request.Body = input;
            await using var output = new MemoryStream(); context.Response.Body = output;
            var result = await CentralManualDrawerAuditEndpoints.HandleAsync(context, central, new Ready(), token);
            await result.ExecuteAsync(context);
            Assert.Equal(200, context.Response.StatusCode); Assert.Equal("no-store", context.Response.Headers.CacheControl.ToString());
            var body = Encoding.UTF8.GetString(output.ToArray());
            using var ack = JsonDocument.Parse(body); acknowledgements.Add(ack.RootElement.GetProperty("status").GetString()!);
            // The actual durable-ingestion store committed before the response
            // disappears. No network, certificate exchange or Postgres is used.
            Assert.Single(sessions.Committed);
            if (requests.Count == 1) { throw new HttpRequestException("synthetic response loss after durable acceptance"); }
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        });
        using var client = new HttpClient(peer);
        IManualDrawerAuditTransport Transport() => new HttpManualDrawerAuditTransport(client,
            new("https://central.example/api/v1/manual-drawer-audits"), TimeSpan.FromSeconds(5), TimeProvider.System);
        ManualDrawerAuditDeliveryCycle Publisher(SqliteTableSessionCommandStore store) => new(store, Transport(), clock,
            Options.Create(new ManualDrawerAuditDeliveryOptions { Enabled = true, BranchId = "branch", RetryDelay = TimeSpan.FromSeconds(10) }));
        Assert.True(await Publisher(branch).RunOnceAsync());
        var pending = await branch.ReadManualDrawerAuditDeliveryAsync("branch", "requester", "device", Now);
        Assert.Equal(1, pending.PendingCount); Assert.Equal(0, pending.DeliveredCount); Assert.Equal(1, sessions.InsertCount);
        var reopened = new SqliteTableSessionCommandStore(_path); clock.Utc = Now.AddSeconds(9);
        Assert.False(await Publisher(reopened).RunOnceAsync()); clock.Utc = Now.AddSeconds(10);
        Assert.True(await Publisher(reopened).RunOnceAsync());
        var delivered = await reopened.ReadManualDrawerAuditDeliveryAsync("branch", "requester", "device", clock.Utc);
        Assert.Equal(0, delivered.PendingCount); Assert.Equal(0, delivered.LeasedCount); Assert.Equal(1, delivered.DeliveredCount);
        Assert.Equal(new[] { "Accepted", "AlreadyAccepted" }, acknowledgements);
        Assert.Equal(2, requests.Count); Assert.Equal(requests[0], requests[1]);
        Assert.Single(sessions.Committed); Assert.Equal(1, sessions.InsertCount); Assert.Equal(2, sessions.CommitCount);
        Assert.Equal(immutable, await Fingerprint());
        var physical = await reopened.ReadManualDrawerStatusAsync("branch", "requester", "device", RequestId, clock.Utc);
        Assert.Equal("Pending", physical!.Status); Assert.Equal(0, physical.AttemptCount);
    }

    private async Task<SqliteTableSessionCommandStore> Seed()
    {
        var store = new SqliteTableSessionCommandStore(_path); await store.InitializeAsync();
        await store.ExecuteStoreLifecycleAsync("branch", new("open", "store", "shift", StoreLifecycleAction.OpenStore, 500,
            new("requester", "device", Now, new(2026, 12, 1))));
        await using var connection = new SqliteConnection($"Data Source={_path};Pooling=False"); await connection.OpenAsync();
        using var command = connection.CreateCommand(); command.CommandText = """
            INSERT INTO printer_profiles(printer_id,branch_id,display_name,production_station_id,host,port,protocol,
                compatibility_profile_id,manufacturer,model,paper_width_millimeters,dpi,printable_width_dots,
                render_mode,thai_encoding_mode,status_mode,supports_cash_drawer,cutter_command_hex,drawer_pulse_command_hex,
                connect_timeout_ms,send_timeout_ms,maximum_automatic_retries_before_send,automatic_retry_backoff_ms,is_active,updated_at)
            VALUES('printer','branch','Cashier','Cashier','drawer.invalid',9100,'RawTcpEscPos','fixture','Test','Fixture',
                80,203,576,'BitmapRaster','UnicodeRaster','Unsupported',1,'1D5601','1B700019FA',2000,10000,0,1000,1,$now);
            """; command.Parameters.AddWithValue("$now", Now.ToString("O")); await command.ExecuteNonQueryAsync();
        await store.QueueManualDrawerAsync("branch", new(RequestId, "store", "shift", "device", "requester", "approver", Now)); return store;
    }
    private async Task<string> Fingerprint()
    {
        await using var connection = new SqliteConnection($"Data Source={_path};Mode=ReadOnly;Pooling=False"); await connection.OpenAsync();
        var tables = new[] { "manual_drawer_events", "manual_drawer_requests", "manual_drawer_audit", "manual_drawer_sync_outbox", "print_jobs", "print_attempts", "cash_sales", "command_receipts", "cloud_sync_outbox" };
        var result = new StringBuilder();
        foreach (var table in tables)
        {
            using var command = connection.CreateCommand(); command.CommandText = $"SELECT * FROM {table} ORDER BY rowid;";
            await using var reader = await command.ExecuteReaderAsync();
            while (await reader.ReadAsync()) { for (var i = 0; i < reader.FieldCount; i++) { result.Append(reader.GetValue(i)).Append('|'); } }
        }
        return result.ToString();
    }
    private sealed class Clock : TimeProvider { internal DateTimeOffset Utc { get; set; } = Now; public override DateTimeOffset GetUtcNow() => Utc; }
    private sealed class Ready : IPostgresManualDrawerAuditReadinessProbe { public Task<bool> IsReadyAsync(CancellationToken token = default) => Task.FromResult(true); }
    private sealed class Peer(Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> send) : HttpMessageHandler
    { protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token) => send(request, token); }
    private sealed class Sessions : IPostgresManualDrawerAuditSessionFactory
    {
        private readonly SemaphoreSlim _transaction = new(1);
        internal readonly Dictionary<(string Branch, string Audit), PostgresManualDrawerAuditRecord> Committed = [];
        internal int InsertCount; internal int CommitCount;
        public async ValueTask<IPostgresManualDrawerAuditSession> OpenTransactionAsync(CancellationToken token = default)
        { await _transaction.WaitAsync(token); return new Session(this); }
        private sealed class Session(Sessions owner) : IPostgresManualDrawerAuditSession
        {
            private PostgresManualDrawerAuditRecord? _staged;
            public Task<bool> TryInsertAsync(PostgresManualDrawerAuditRecord audit, CancellationToken token = default)
            { token.ThrowIfCancellationRequested(); if (owner.Committed.ContainsKey((audit.BranchId, audit.AuditId))) return Task.FromResult(false); _staged = audit; return Task.FromResult(true); }
            public Task<IReadOnlyList<PostgresManualDrawerAuditRecord>> ReadIdentityMatchesAsync(PostgresManualDrawerAuditRecord audit, CancellationToken token = default) =>
                Task.FromResult<IReadOnlyList<PostgresManualDrawerAuditRecord>>(owner.Committed.TryGetValue((audit.BranchId, audit.AuditId), out var saved) ? [saved] : []);
            public Task CommitAsync(CancellationToken token = default)
            {
                token.ThrowIfCancellationRequested(); owner.CommitCount++;
                if (_staged is not null) { owner.Committed.Add((_staged.BranchId, _staged.AuditId), _staged); owner.InsertCount++; _staged = null; }
                return Task.CompletedTask;
            }
            public ValueTask DisposeAsync() { _staged = null; owner._transaction.Release(); return ValueTask.CompletedTask; }
        }
    }
    public void Dispose() { SqliteConnection.ClearAllPools(); foreach (var suffix in new[] { "", "-wal", "-shm" }) { File.Delete(_path + suffix); } }
}

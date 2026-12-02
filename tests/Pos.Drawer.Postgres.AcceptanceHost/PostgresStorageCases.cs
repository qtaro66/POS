using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Npgsql;
using Pos.Application.Synchronization;
using Pos.Central.Persistence;
using Xunit;

namespace Pos.Drawer.Postgres.AcceptanceHost;

internal static class PostgresStorageCases
{
    internal static async Task RunAsync(string scenario, DisposablePostgresCluster cluster)
    {
        await using var connections = cluster.CreateConnections();
        var readiness = new NpgsqlPostgresManualDrawerAuditReadinessProbe(connections);
        Assert.False(await readiness.IsReadyAsync());
        var migration = await cluster.MigrateAsync();
        Assert.Equal(0, migration.InitialVersion); Assert.Equal(4, migration.FinalVersion); Assert.Equal(4, migration.AppliedCount);
        Assert.True(await readiness.IsReadyAsync());
        Assert.Equal(4L, await ScalarAsync<long>(cluster, "SELECT COUNT(*) FROM public.central_schema_migrations;"));
        var store = new PostgresManualDrawerAuditIngestionStore(new NpgsqlPostgresManualDrawerAuditSessionFactory(connections));
        var envelope = Envelope();
        switch (scenario)
        {
            case "MigrationReadiness":
                var again = await cluster.MigrateAsync();
                Assert.Equal(4, again.InitialVersion); Assert.Equal(4, again.FinalVersion); Assert.Equal(0, again.AppliedCount);
                Assert.True(await readiness.IsReadyAsync());
                Assert.Equal("on", await ScalarAsync<string>(cluster, "SHOW fsync;"));
                Assert.Equal("on", await ScalarAsync<string>(cluster, "SHOW synchronous_commit;"));
                Assert.Equal("on", await ScalarAsync<string>(cluster, "SHOW full_page_writes;"));
                Assert.Equal("127.0.0.1/32", await ScalarAsync<string>(cluster, "SELECT inet_server_addr()::text;"));
                break;
            case "ImmutableEvidence":
                Assert.Equal(ManualDrawerAuditPersistenceResult.Accepted, await store.PersistAsync(envelope));
                var immutable = await FingerprintAsync(cluster);
                Assert.Equal(ManualDrawerAuditPersistenceResult.AlreadyAccepted, await store.PersistAsync(envelope));
                Assert.Equal(ManualDrawerAuditPersistenceResult.Conflict, await store.PersistAsync(Envelope("different-approver")));
                foreach (var sql in new[] { "UPDATE public.manual_drawer_audits SET content_json='{}';", "DELETE FROM public.manual_drawer_audits;" })
                {
                    var failure = await Assert.ThrowsAsync<PostgresException>(() => ExecuteAsync(cluster, sql));
                    Assert.Equal(PostgresErrorCodes.RaiseException, failure.SqlState);
                }
                Assert.Equal(immutable, await FingerprintAsync(cluster)); Assert.Equal(1L, await CountAsync(cluster));
                Assert.Equal(envelope.ContentJson, await ScalarAsync<string>(cluster, "SELECT content_json FROM public.manual_drawer_audits;"));
                Assert.Equal(envelope.ContentSha256, await ScalarAsync<string>(cluster, "SELECT content_sha256 FROM public.manual_drawer_audits;"));
                break;
            case "ConcurrentIdempotency":
                var outcomes = await Task.WhenAll(Enumerable.Range(0, 16).Select(_ => store.PersistAsync(envelope)));
                Assert.Single(outcomes, result => result == ManualDrawerAuditPersistenceResult.Accepted);
                Assert.Equal(15, outcomes.Count(result => result == ManualDrawerAuditPersistenceResult.AlreadyAccepted));
                Assert.Equal(1L, await CountAsync(cluster));
                Assert.Equal(ManualDrawerAuditPersistenceResult.Conflict, await store.PersistAsync(Envelope("conflicting-approver")));
                Assert.Equal(1L, await CountAsync(cluster));
                break;
            case "PostgresRestart":
                Assert.Equal(ManualDrawerAuditPersistenceResult.Accepted, await store.PersistAsync(envelope));
                var before = await FingerprintAsync(cluster);
                var started = await ScalarAsync<DateTime>(cluster, "SELECT pg_postmaster_start_time();");
                // No pooled connections survive the restart; use the production
                // session factory again against the same owned data directory.
                await cluster.RestartAsync();
                await using (var after = cluster.CreateConnections())
                {
                    Assert.True(await new NpgsqlPostgresManualDrawerAuditReadinessProbe(after).IsReadyAsync());
                    var reopened = new PostgresManualDrawerAuditIngestionStore(new NpgsqlPostgresManualDrawerAuditSessionFactory(after));
                    Assert.Equal(ManualDrawerAuditPersistenceResult.AlreadyAccepted, await reopened.PersistAsync(envelope));
                }
                Assert.NotEqual(started, await ScalarAsync<DateTime>(cluster, "SELECT pg_postmaster_start_time();"));
                Assert.Equal(before, await FingerprintAsync(cluster)); Assert.Equal(1L, await CountAsync(cluster));
                Assert.Equal(4L, await ScalarAsync<long>(cluster, "SELECT MAX(version)::bigint FROM public.central_schema_migrations;"));
                break;
            default: throw new ArgumentException("Unknown PostgreSQL storage acceptance case.", nameof(scenario));
        }
    }

    private static ManualDrawerAuditEnvelope Envelope(string approver = "approver")
    {
        const string branch = "branch"; const string request = "00000000-0000-4000-8000-000000000001";
        const string drawer = branch + ":" + request + ":drawer-event:1";
        var now = new DateTimeOffset(2026, 12, 1, 0, 0, 0, TimeSpan.Zero);
        var content = JsonSerializer.Serialize(new
        {
            SchemaVersion = 1,
            Kind = "ManualOpen",
            Receipt = new { SchemaVersion = 1, BranchId = branch, RequestId = request, DrawerEventId = drawer, StoreSessionId = "store", ShiftId = "shift", QueuedAt = now },
            RequesterEmployeeId = "requester",
            ApproverEmployeeId = approver,
            DeviceId = "device",
            Status = "Pending",
            AttemptCount = 0,
            OccurredAt = now
        });
        return ManualDrawerAuditEnvelope.Create(branch, drawer + ":Pending", content,
            Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(content))));
    }
    private static Task<long> CountAsync(DisposablePostgresCluster cluster) => ScalarAsync<long>(cluster, "SELECT COUNT(*) FROM public.manual_drawer_audits;");
    private static Task<string> FingerprintAsync(DisposablePostgresCluster cluster) => ScalarAsync<string>(cluster,
        "SELECT branch_id||'|'||audit_id||'|'||content_json||'|'||content_sha256||'|'||received_at::text FROM public.manual_drawer_audits;");
    private static async Task<T> ScalarAsync<T>(DisposablePostgresCluster cluster, string sql)
    {
        await using var connection = new NpgsqlConnection(cluster.ConnectionString); await connection.OpenAsync();
        await using var command = connection.CreateCommand(); command.CommandText = sql;
        return (T)(await command.ExecuteScalarAsync() ?? throw new InvalidOperationException("Acceptance SQL did not return a value."));
    }
    private static async Task ExecuteAsync(DisposablePostgresCluster cluster, string sql)
    {
        await using var connection = new NpgsqlConnection(cluster.ConnectionString); await connection.OpenAsync();
        await using var command = connection.CreateCommand(); command.CommandText = sql; await command.ExecuteNonQueryAsync();
    }
}

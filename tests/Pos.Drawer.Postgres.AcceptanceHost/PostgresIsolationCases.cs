using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Npgsql;
using Pos.Application.Synchronization;
using Pos.Central.Persistence;
using Xunit;

namespace Pos.Drawer.Postgres.AcceptanceHost;

internal static class PostgresIsolationCases
{
    internal static async Task RunAsync(string scenario, DisposablePostgresCluster cluster)
    {
        await using var connections = cluster.CreateConnections();
        var readiness = new NpgsqlPostgresManualDrawerAuditReadinessProbe(connections);
        Assert.False(await readiness.IsReadyAsync());
        var migration = await cluster.MigrateAsync();
        Assert.Equal(0, migration.InitialVersion); Assert.Equal(4, migration.FinalVersion); Assert.Equal(4, migration.AppliedCount);
        Assert.True(await readiness.IsReadyAsync());
        var sessions = new NpgsqlPostgresManualDrawerAuditSessionFactory(connections);
        var store = new PostgresManualDrawerAuditIngestionStore(sessions);
        var first = Envelope("branch-a"); var second = Envelope("branch-b");
        switch (scenario)
        {
            case "TransactionRollbackRecovery":
                var record = PostgresManualDrawerAuditRecord.FromEnvelope(first);
                await using (var transaction = await sessions.OpenTransactionAsync())
                {
                    Assert.True(await transaction.TryInsertAsync(record));
                    Assert.Equal(record, Assert.Single(await transaction.ReadIdentityMatchesAsync(record)));
                    // A separate actual connection must not observe the write
                    // until the production transaction commits.
                    Assert.Equal(0L, await CountAsync(cluster));
                }
                Assert.Equal(0L, await CountAsync(cluster));
                Assert.Equal(ManualDrawerAuditPersistenceResult.Accepted, await store.PersistAsync(first));
                var committed = await EvidenceAsync(cluster);
                Assert.Equal(ManualDrawerAuditPersistenceResult.AlreadyAccepted, await store.PersistAsync(first));
                Assert.Equal(committed, await EvidenceAsync(cluster));
                Assert.Equal(PostgresManualDrawerAuditRecord.FromEnvelope(first), Assert.Single(await RowsAsync(cluster)));
                break;
            case "ConcurrentConflictRetention":
                var conflicting = Envelope("branch-a", "other-approver");
                var candidates = Enumerable.Range(0, 16).Select(index => index % 2 == 0 ? first : conflicting).ToArray();
                var outcomes = await Task.WhenAll(candidates.Select(async audit => (Audit: audit, Result: await store.PersistAsync(audit))));
                var accepted = Assert.Single(outcomes, item => item.Result == ManualDrawerAuditPersistenceResult.Accepted);
                Assert.Equal(7, outcomes.Count(item => item.Result == ManualDrawerAuditPersistenceResult.AlreadyAccepted));
                Assert.Equal(8, outcomes.Count(item => item.Result == ManualDrawerAuditPersistenceResult.Conflict));
                Assert.All(outcomes, item => Assert.Equal(
                    item.Audit.ContentSha256 == accepted.Audit.ContentSha256,
                    item.Result is ManualDrawerAuditPersistenceResult.Accepted or ManualDrawerAuditPersistenceResult.AlreadyAccepted));
                Assert.Equal(PostgresManualDrawerAuditRecord.FromEnvelope(accepted.Audit), Assert.Single(await RowsAsync(cluster)));
                var retained = await EvidenceAsync(cluster);
                Assert.Equal(ManualDrawerAuditPersistenceResult.AlreadyAccepted, await store.PersistAsync(accepted.Audit));
                var loser = accepted.Audit.ContentSha256 == first.ContentSha256 ? conflicting : first;
                Assert.Equal(ManualDrawerAuditPersistenceResult.Conflict, await store.PersistAsync(loser));
                Assert.Equal(retained, await EvidenceAsync(cluster));
                break;
            case "ConcurrentBranches":
                // Both valid envelopes have the same request UUID, with their
                // required branch-qualified drawer/audit identities.
                var publications = Enumerable.Range(0, 16).Select(index => index % 2 == 0 ? first : second).ToArray();
                var results = await Task.WhenAll(publications.Select(async audit => (Audit: audit, Result: await store.PersistAsync(audit))));
                Assert.Equal(2, results.Count(item => item.Result == ManualDrawerAuditPersistenceResult.Accepted));
                Assert.Equal(14, results.Count(item => item.Result == ManualDrawerAuditPersistenceResult.AlreadyAccepted));
                foreach (var audit in new[] { first, second })
                {
                    Assert.Single(results, item => item.Audit.BranchId == audit.BranchId && item.Result == ManualDrawerAuditPersistenceResult.Accepted);
                }
                Assert.Equal(new[] { PostgresManualDrawerAuditRecord.FromEnvelope(first), PostgresManualDrawerAuditRecord.FromEnvelope(second) }, await RowsAsync(cluster));
                break;
            case "CrossBranchConflictIsolation":
                Assert.Equal(ManualDrawerAuditPersistenceResult.Accepted, await store.PersistAsync(first));
                Assert.Equal(ManualDrawerAuditPersistenceResult.Accepted, await store.PersistAsync(second));
                var both = await EvidenceAsync(cluster);
                Assert.Equal(ManualDrawerAuditPersistenceResult.Conflict, await store.PersistAsync(Envelope("branch-a", "conflicting-approver")));
                Assert.Equal(ManualDrawerAuditPersistenceResult.AlreadyAccepted, await store.PersistAsync(second));
                Assert.Equal(ManualDrawerAuditPersistenceResult.AlreadyAccepted, await store.PersistAsync(first));
                Assert.Equal(both, await EvidenceAsync(cluster));
                Assert.Equal(new[] { PostgresManualDrawerAuditRecord.FromEnvelope(first), PostgresManualDrawerAuditRecord.FromEnvelope(second) }, await RowsAsync(cluster));
                break;
            default: throw new ArgumentException("Unknown PostgreSQL isolation acceptance case.", nameof(scenario));
        }
        Assert.True(await readiness.IsReadyAsync());
        Assert.Equal(4L, await ScalarAsync<long>(cluster, "SELECT COUNT(*) FROM public.central_schema_migrations;"));
        Assert.Equal(scenario is "ConcurrentBranches" or "CrossBranchConflictIsolation" ? 2L : 1L, await CountAsync(cluster));
    }

    private static ManualDrawerAuditEnvelope Envelope(string branch, string approver = "approver")
    {
        const string request = "00000000-0000-4000-8000-000000000001";
        var drawer = branch + ":" + request + ":drawer-event:1";
        var now = new DateTimeOffset(2026, 12, 2, 0, 0, 0, TimeSpan.Zero);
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
    private static Task<string> EvidenceAsync(DisposablePostgresCluster cluster) => ScalarAsync<string>(cluster,
        "SELECT string_agg(branch_id||'|'||audit_id||'|'||content_json||'|'||content_sha256||'|'||received_at::text,E'\\n' ORDER BY branch_id,audit_id) FROM public.manual_drawer_audits;");
    private static async Task<IReadOnlyList<PostgresManualDrawerAuditRecord>> RowsAsync(DisposablePostgresCluster cluster)
    {
        await using var connection = new NpgsqlConnection(cluster.ConnectionString); await connection.OpenAsync();
        await using var command = connection.CreateCommand();
        command.CommandText = "SELECT branch_id,audit_id,content_json,content_sha256 FROM public.manual_drawer_audits ORDER BY branch_id,audit_id;";
        await using var reader = await command.ExecuteReaderAsync();
        var rows = new List<PostgresManualDrawerAuditRecord>();
        while (await reader.ReadAsync()) { rows.Add(new(reader.GetString(0), reader.GetString(1), reader.GetString(2), reader.GetString(3))); }
        return rows;
    }
    private static async Task<T> ScalarAsync<T>(DisposablePostgresCluster cluster, string sql)
    {
        await using var connection = new NpgsqlConnection(cluster.ConnectionString); await connection.OpenAsync();
        await using var command = connection.CreateCommand(); command.CommandText = sql;
        return (T)(await command.ExecuteScalarAsync() ?? throw new InvalidOperationException("Missing native acceptance value."));
    }
}

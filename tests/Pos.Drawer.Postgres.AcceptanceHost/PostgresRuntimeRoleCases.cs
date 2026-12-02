using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Npgsql;
using Pos.Application.Synchronization;
using Pos.Central.Persistence;
using Xunit;

namespace Pos.Drawer.Postgres.AcceptanceHost;

internal static class PostgresRuntimeRoleCases
{
    internal static async Task RunAsync(string scenario, DisposablePostgresCluster cluster)
    {
        await using var runtime = await PostgresRuntimeRoleFixture.CreateAsync(cluster);
        var readiness = new NpgsqlPostgresManualDrawerAuditReadinessProbe(runtime.Connections);
        Assert.True(await readiness.IsReadyAsync());
        var store = new PostgresManualDrawerAuditIngestionStore(new NpgsqlPostgresManualDrawerAuditSessionFactory(runtime.Connections));
        switch (scenario)
        {
            case "RuntimeRoleReadiness":
                await runtime.RevokeInsertAsync();
                try { Assert.False(await readiness.IsReadyAsync()); }
                finally { await runtime.RestoreInsertAsync(); }
                Assert.True(await readiness.IsReadyAsync());
                await runtime.RevokeSelectAsync();
                try { Assert.False(await readiness.IsReadyAsync()); }
                finally { await runtime.RestoreSelectAsync(); }
                Assert.True(await readiness.IsReadyAsync());
                Assert.Equal(0L, await CountAsync(cluster));
                // Narrow grants are valid when every column actually used by
                // the production INSERT and duplicate read remains accessible.
                await runtime.UseColumnPrivilegesAsync();
                Assert.True(await ScalarAsync<bool>(runtime.ConnectionString,
                    "SELECT NOT has_table_privilege('public.manual_drawer_audits','SELECT') AND NOT has_table_privilege('public.manual_drawer_audits','INSERT');"));
                Assert.True(await readiness.IsReadyAsync());
                await runtime.RevokeHashColumnInsertAsync();
                try { Assert.False(await readiness.IsReadyAsync()); }
                finally { await runtime.RestoreHashColumnInsertAsync(); }
                Assert.True(await readiness.IsReadyAsync());
                var narrow = Envelope("branch-a");
                Assert.Equal(ManualDrawerAuditPersistenceResult.Accepted, await store.PersistAsync(narrow));
                Assert.Equal(ManualDrawerAuditPersistenceResult.AlreadyAccepted, await store.PersistAsync(narrow));
                Assert.Equal(1L, await CountAsync(cluster));
                break;
            case "RuntimeRoleDuplicateConflict":
                var first = Envelope("branch-a"); var second = Envelope("branch-b");
                Assert.Equal(ManualDrawerAuditPersistenceResult.Accepted, await store.PersistAsync(first));
                Assert.Equal(ManualDrawerAuditPersistenceResult.Accepted, await store.PersistAsync(second));
                var both = await EvidenceAsync(cluster);
                Assert.Equal(ManualDrawerAuditPersistenceResult.AlreadyAccepted, await store.PersistAsync(first));
                Assert.Equal(ManualDrawerAuditPersistenceResult.AlreadyAccepted, await store.PersistAsync(second));
                Assert.Equal(ManualDrawerAuditPersistenceResult.Conflict, await store.PersistAsync(Envelope("branch-a", "other-approver")));
                Assert.Equal(both, await EvidenceAsync(cluster));
                Assert.Equal(2L, await CountAsync(cluster));
                Assert.Equal(first.ContentJson, await ScalarAsync<string>(runtime.ConnectionString,
                    "SELECT content_json FROM public.manual_drawer_audits WHERE branch_id='branch-a';"));
                Assert.Equal(second.ContentSha256, await ScalarAsync<string>(runtime.ConnectionString,
                    "SELECT content_sha256 FROM public.manual_drawer_audits WHERE branch_id='branch-b';"));
                break;
            case "RuntimeRoleMutationDenied":
                Assert.Equal(ManualDrawerAuditPersistenceResult.Accepted, await store.PersistAsync(Envelope("branch-a")));
                var beforeMutation = await EvidenceAsync(cluster);
                foreach (var sql in new[]
                {
                    "UPDATE public.manual_drawer_audits SET content_json='{}';",
                    "DELETE FROM public.manual_drawer_audits;",
                    "TRUNCATE public.manual_drawer_audits;"
                }) { await AssertPermissionDeniedAsync(runtime.ConnectionString, sql); }
                Assert.Equal(beforeMutation, await EvidenceAsync(cluster));
                Assert.Equal(1L, await CountAsync(cluster));
                break;
            case "RuntimeRoleSchemaDenied":
                Assert.Equal(ManualDrawerAuditPersistenceResult.Accepted, await store.PersistAsync(Envelope("branch-a")));
                var beforeSchema = await EvidenceAsync(cluster);
                foreach (var sql in new[]
                {
                    "CREATE TABLE public.runtime_probe(value integer);",
                    "ALTER TABLE public.manual_drawer_audits DISABLE TRIGGER manual_drawer_audits_immutable;",
                    "DROP TABLE public.manual_drawer_audits;",
                    "SET ROLE pos_acceptance;"
                }) { await AssertPermissionDeniedAsync(runtime.ConnectionString, sql); }
                Assert.True(await ScalarAsync<bool>(cluster.ConnectionString, "SELECT to_regclass('public.runtime_probe') IS NULL;"));
                Assert.Equal(beforeSchema, await EvidenceAsync(cluster));
                Assert.Equal(1L, await CountAsync(cluster));
                break;
            default: throw new ArgumentException("Unknown PostgreSQL runtime role case.", nameof(scenario));
        }
        Assert.True(await readiness.IsReadyAsync());
        Assert.Equal(4L, await ScalarAsync<long>(cluster.ConnectionString, "SELECT COUNT(*) FROM public.central_schema_migrations;"));
    }

    private static async Task AssertPermissionDeniedAsync(string connectionString, string sql)
    {
        var failure = await Assert.ThrowsAsync<PostgresException>(async () =>
        {
            await using var connection = new NpgsqlConnection(connectionString); await connection.OpenAsync();
            await using var command = connection.CreateCommand(); command.CommandText = sql;
            await command.ExecuteNonQueryAsync();
        });
        // Require privilege denial, not the superuser-visible immutability trigger.
        Assert.Equal(PostgresErrorCodes.InsufficientPrivilege, failure.SqlState);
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
    private static Task<long> CountAsync(DisposablePostgresCluster cluster) => ScalarAsync<long>(cluster.ConnectionString,
        "SELECT COUNT(*) FROM public.manual_drawer_audits;");
    private static Task<string> EvidenceAsync(DisposablePostgresCluster cluster) => ScalarAsync<string>(cluster.ConnectionString,
        "SELECT string_agg(branch_id||'|'||audit_id||'|'||content_json||'|'||content_sha256||'|'||received_at::text,E'\\n' ORDER BY branch_id,audit_id) FROM public.manual_drawer_audits;");
    private static async Task<T> ScalarAsync<T>(string connectionString, string sql)
    {
        await using var connection = new NpgsqlConnection(connectionString); await connection.OpenAsync();
        await using var command = connection.CreateCommand(); command.CommandText = sql;
        return (T)(await command.ExecuteScalarAsync() ?? throw new InvalidOperationException("Missing native acceptance value."));
    }
}

using System.Net;
using System.Text;
using Npgsql;
using Pos.Application.Synchronization;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Central.Api.Synchronization;
using Pos.Central.Api.Tests;
using Pos.Central.Persistence;
using Xunit;

namespace Pos.Drawer.Postgres.AcceptanceHost;

internal static class SecurePostgresRuntimeRoleCases
{
    internal static async Task RunAsync(string scenario, DisposablePostgresCluster cluster)
    {
        await using var runtime = await PostgresRuntimeRoleFixture.CreateAsync(cluster);
        Assert.Equal(4L, await ScalarAsync<long>(cluster, "SELECT MAX(version)::bigint FROM public.central_schema_migrations;"));
        await using (var connection = new NpgsqlConnection(runtime.ConnectionString))
        {
            await connection.OpenAsync();
            await using var command = connection.CreateCommand(); command.CommandText = "SELECT current_user::text;";
            Assert.Equal("drawer_audit_runtime", await command.ExecuteScalarAsync());
        }
        var store = new PostgresManualDrawerAuditIngestionStore(new NpgsqlPostgresManualDrawerAuditSessionFactory(runtime.Connections));
        var readiness = new NpgsqlPostgresManualDrawerAuditReadinessProbe(runtime.Connections);
        Assert.True(await readiness.IsReadyAsync());
        Assert.Equal(0L, await CountAsync(cluster));
        await using var fixture = await ManualDrawerSecureFixture.CreateAsync(() => store, () => readiness);
        Assert.False(fixture.UsesControlledPostgres);
        var before = await fixture.FingerprintAsync();
        var attempts = 1;
        switch (scenario)
        {
            case "RuntimeRoleDelivery":
                Assert.True(await fixture.Cycle().RunOnceAsync());
                Assert.Equal(new[] { "Accepted" }, fixture.Acknowledgements);
                break;
            case "RuntimeRoleRestartReplay":
                fixture.LoseNextAcknowledgement = true;
                Assert.True(await fixture.Cycle().RunOnceAsync());
                Assert.Equal(1L, await CountAsync(cluster));
                var committed = await EvidenceAsync(cluster);
                var pending = Assert.Single((await fixture.InspectionAsync()).Items);
                Assert.Equal("Pending", pending.DeliveryStatus); Assert.Null(pending.AcknowledgedAt);
                var started = await ScalarAsync<DateTime>(cluster, "SELECT pg_postmaster_start_time();");
                await cluster.RestartAsync();
                Assert.NotEqual(started, await ScalarAsync<DateTime>(cluster, "SELECT pg_postmaster_start_time();"));
                Assert.True(await readiness.IsReadyAsync());
                Assert.Equal(committed, await EvidenceAsync(cluster));
                await RetryAtAvailableAsync(fixture);
                Assert.Equal(committed, await EvidenceAsync(cluster));
                Assert.Equal(new[] { "Accepted", "AlreadyAccepted" }, fixture.Acknowledgements);
                attempts = 2;
                break;
            case "RuntimeRoleInsertPermissionRecovery":
                await runtime.RevokeInsertAsync();
                try
                {
                    Assert.False(await readiness.IsReadyAsync());
                    await AssertUnavailableAsync(fixture);
                    Assert.True(await fixture.Cycle().RunOnceAsync());
                    await AssertRetainedAsync(fixture, 1);
                    Assert.Empty(fixture.Acknowledgements);
                    Assert.Equal(0L, await CountAsync(cluster));
                }
                finally { await runtime.RestoreInsertAsync(); }
                Assert.True(await readiness.IsReadyAsync());
                await RetryAtAvailableAsync(fixture);
                Assert.Equal(new[] { "Accepted" }, fixture.Acknowledgements);
                attempts = 2;
                break;
            case "RuntimeRoleReadPermissionRecovery":
                fixture.LoseNextAcknowledgement = true;
                Assert.True(await fixture.Cycle().RunOnceAsync());
                Assert.Equal(1L, await CountAsync(cluster));
                var original = await EvidenceAsync(cluster);
                await runtime.RevokeSelectAsync();
                try
                {
                    Assert.False(await readiness.IsReadyAsync());
                    await AssertUnavailableAsync(fixture);
                    fixture.Clock.Utc = Assert.Single((await fixture.InspectionAsync()).Items).AvailableAt;
                    Assert.True(await fixture.Cycle(new SqliteTableSessionCommandStore(fixture.DatabasePath)).RunOnceAsync());
                    await AssertRetainedAsync(fixture, 2);
                    Assert.Equal(original, await EvidenceAsync(cluster));
                    Assert.Equal(new[] { "Accepted" }, fixture.Acknowledgements);
                }
                finally { await runtime.RestoreSelectAsync(); }
                Assert.True(await readiness.IsReadyAsync());
                await RetryAtAvailableAsync(fixture);
                Assert.Equal(original, await EvidenceAsync(cluster));
                Assert.Equal(new[] { "Accepted", "AlreadyAccepted" }, fixture.Acknowledgements);
                attempts = 3;
                break;
            default: throw new ArgumentException("Unknown PostgreSQL runtime-role delivery case.", nameof(scenario));
        }
        Assert.False(await fixture.Cycle(new SqliteTableSessionCommandStore(fixture.DatabasePath)).RunOnceAsync());
        Assert.Equal(1L, await CountAsync(cluster));
        var source = ManualDrawerAuditEnvelope.Parse(fixture.ReceivedPayloads[0]);
        Assert.Equal(source.BranchId, await ScalarAsync<string>(cluster, "SELECT branch_id FROM public.manual_drawer_audits;"));
        Assert.Equal(source.ContentJson, await ScalarAsync<string>(cluster, "SELECT content_json FROM public.manual_drawer_audits;"));
        Assert.Equal(source.ContentSha256, await ScalarAsync<string>(cluster, "SELECT content_sha256 FROM public.manual_drawer_audits;"));
        Assert.All(fixture.ReceivedPayloads, payload => Assert.Equal(fixture.ReceivedPayloads[0], payload));
        var delivery = await fixture.DeliveryAsync();
        Assert.Equal(1, delivery.DeliveredCount); Assert.Equal(0, delivery.PendingCount); Assert.Equal(0, delivery.LeasedCount);
        var inspection = await fixture.InspectionAsync();
        Assert.Equal("Pending", inspection.EventStatus); Assert.Equal(0, inspection.EventAttemptCount);
        var delivered = Assert.Single(inspection.Items);
        Assert.Equal("Delivered", delivered.DeliveryStatus); Assert.Equal(attempts, delivered.PublicationAttemptCount);
        Assert.NotNull(delivered.AcknowledgedAt); Assert.Null(delivered.LastFailure);
        Assert.True(await readiness.IsReadyAsync());
        Assert.Equal(before, await fixture.FingerprintAsync());
        Assert.Empty(fixture.Sessions.Rows); Assert.Equal(0, fixture.Sessions.InsertCount); Assert.Equal(0, fixture.Sessions.CommitCount);
        Assert.Equal(0, fixture.RedirectTargetRequests);
    }

    private static async Task RetryAtAvailableAsync(ManualDrawerSecureFixture fixture)
    {
        var available = Assert.Single((await fixture.InspectionAsync()).Items).AvailableAt;
        fixture.Clock.Utc = available.AddTicks(-1);
        Assert.False(await fixture.Cycle(new SqliteTableSessionCommandStore(fixture.DatabasePath)).RunOnceAsync());
        fixture.Clock.Utc = available;
        Assert.True(await fixture.Cycle(new SqliteTableSessionCommandStore(fixture.DatabasePath)).RunOnceAsync());
    }
    private static async Task AssertUnavailableAsync(ManualDrawerSecureFixture fixture)
    {
        using var content = new StringContent(await fixture.PayloadAsync(), Encoding.UTF8, "application/json");
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        using var response = await fixture.Client.PostAsync(new Uri(fixture.HttpsOrigin, CentralManualDrawerAuditEndpoints.Route), content, deadline.Token);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
    }
    private static async Task AssertRetainedAsync(ManualDrawerSecureFixture fixture, int attempts)
    {
        var inspection = await fixture.InspectionAsync();
        Assert.Equal("Pending", inspection.EventStatus); Assert.Equal(0, inspection.EventAttemptCount);
        var item = Assert.Single(inspection.Items);
        Assert.Equal("Pending", item.DeliveryStatus); Assert.Equal(attempts, item.PublicationAttemptCount);
        Assert.Equal("CentralRejected", item.LastFailure); Assert.Null(item.AcknowledgedAt);
        var delivery = await fixture.DeliveryAsync();
        Assert.Equal(1, delivery.PendingCount); Assert.Equal(0, delivery.DeliveredCount); Assert.Equal(0, delivery.LeasedCount);
    }
    private static Task<long> CountAsync(DisposablePostgresCluster cluster) => ScalarAsync<long>(cluster,
        "SELECT COUNT(*) FROM public.manual_drawer_audits;");
    private static Task<string> EvidenceAsync(DisposablePostgresCluster cluster) => ScalarAsync<string>(cluster,
        "SELECT branch_id||'|'||audit_id||'|'||content_json||'|'||content_sha256||'|'||received_at::text FROM public.manual_drawer_audits;");
    private static async Task<T> ScalarAsync<T>(DisposablePostgresCluster cluster, string sql)
    {
        await using var connection = new NpgsqlConnection(cluster.ConnectionString); await connection.OpenAsync();
        await using var command = connection.CreateCommand(); command.CommandText = sql;
        return (T)(await command.ExecuteScalarAsync() ?? throw new InvalidOperationException("Missing native acceptance value."));
    }
}

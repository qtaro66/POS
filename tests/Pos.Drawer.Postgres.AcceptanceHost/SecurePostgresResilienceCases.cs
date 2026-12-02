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

internal static class SecurePostgresResilienceCases
{
    internal static async Task RunAsync(string scenario, DisposablePostgresCluster cluster)
    {
        await cluster.MigrateAsync();
        Assert.Equal(4L, await ScalarAsync<long>(cluster, "SELECT MAX(version)::bigint FROM public.central_schema_migrations;"));
        await using var connections = cluster.CreateConnections();
        var store = new PostgresManualDrawerAuditIngestionStore(new NpgsqlPostgresManualDrawerAuditSessionFactory(connections));
        var readiness = new NpgsqlPostgresManualDrawerAuditReadinessProbe(connections);
        Assert.True(await readiness.IsReadyAsync());
        Assert.Equal(0L, await CountAsync(cluster));
        await using var fixture = await ManualDrawerSecureFixture.CreateAsync(() => store, () => readiness);
        Assert.False(fixture.UsesControlledPostgres);
        var before = await fixture.FingerprintAsync();
        switch (scenario)
        {
            case "DatabaseOutageRecovery":
                // Stop only the owned disposable server. The real authenticated
                // endpoint must retain publication while its database is absent.
                await cluster.RunWhileStoppedAsync(async () =>
                {
                    Assert.False(await readiness.IsReadyAsync());
                    Assert.True(await fixture.Cycle().RunOnceAsync());
                    Assert.Empty(fixture.Acknowledgements);
                    var pending = Assert.Single((await fixture.InspectionAsync()).Items);
                    Assert.Equal("Pending", pending.DeliveryStatus);
                    Assert.Equal(1, pending.PublicationAttemptCount);
                    Assert.Equal("CentralRejected", pending.LastFailure);
                    Assert.Null(pending.AcknowledgedAt);
                    Assert.Equal(1, (await fixture.DeliveryAsync()).PendingCount);
                    Assert.Equal(0, (await fixture.DeliveryAsync()).DeliveredCount);
                });
                Assert.True(await readiness.IsReadyAsync());
                Assert.Equal(0L, await CountAsync(cluster));
                var available = Assert.Single((await fixture.InspectionAsync()).Items).AvailableAt;
                fixture.Clock.Utc = available.AddTicks(-1);
                Assert.False(await fixture.Cycle(new SqliteTableSessionCommandStore(fixture.DatabasePath)).RunOnceAsync());
                fixture.Clock.Utc = available;
                Assert.True(await fixture.Cycle(new SqliteTableSessionCommandStore(fixture.DatabasePath)).RunOnceAsync());
                Assert.Equal(new[] { "Accepted" }, fixture.Acknowledgements);
                Assert.Equal(2, fixture.ReceivedPayloads.Count);
                Assert.Equal(fixture.ReceivedPayloads[0], fixture.ReceivedPayloads[1]);
                Assert.Equal(2, Assert.Single((await fixture.InspectionAsync()).Items).PublicationAttemptCount);
                break;
            case "DatabaseRestartAfterLostAcknowledgement":
                fixture.LoseNextAcknowledgement = true;
                Assert.True(await fixture.Cycle().RunOnceAsync());
                Assert.Equal(1L, await CountAsync(cluster));
                var committed = await EvidenceAsync(cluster);
                var started = await ScalarAsync<DateTime>(cluster, "SELECT pg_postmaster_start_time();");
                var retained = Assert.Single((await fixture.InspectionAsync()).Items);
                Assert.Equal("Pending", retained.DeliveryStatus); Assert.Null(retained.AcknowledgedAt);
                Assert.Equal("TransportUnavailable", retained.LastFailure);
                await cluster.RestartAsync();
                Assert.NotEqual(started, await ScalarAsync<DateTime>(cluster, "SELECT pg_postmaster_start_time();"));
                Assert.True(await readiness.IsReadyAsync());
                Assert.Equal(committed, await EvidenceAsync(cluster));
                fixture.Clock.Utc = retained.AvailableAt;
                Assert.True(await fixture.Cycle(new SqliteTableSessionCommandStore(fixture.DatabasePath)).RunOnceAsync());
                Assert.Equal(committed, await EvidenceAsync(cluster));
                Assert.Equal(new[] { "Accepted", "AlreadyAccepted" }, fixture.Acknowledgements);
                Assert.Equal(2, fixture.ReceivedPayloads.Count);
                Assert.Equal(fixture.ReceivedPayloads[0], fixture.ReceivedPayloads[1]);
                Assert.Equal(2, Assert.Single((await fixture.InspectionAsync()).Items).PublicationAttemptCount);
                break;
            case "CrossBranchReplayRejected":
                Assert.True(await fixture.Cycle().RunOnceAsync());
                Assert.Equal(1L, await CountAsync(cluster));
                var accepted = await EvidenceAsync(cluster);
                var original = Assert.Single((await fixture.InspectionAsync()).Items);
                Assert.Equal("Delivered", original.DeliveryStatus);
                Assert.Equal(1, original.PublicationAttemptCount);
                Assert.NotNull(original.AcknowledgedAt);
                fixture.Configuration[CentralBranchCertificateAuthentication.RegistryPath + ":0:BranchId"] = "other-branch";
                using (var content = new StringContent(await fixture.PayloadAsync(), Encoding.UTF8, "application/json"))
                using (var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(20)))
                using (var response = await fixture.Client.PostAsync(new Uri(fixture.HttpsOrigin, CentralManualDrawerAuditEndpoints.Route), content, deadline.Token))
                { Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode); }
                Assert.Equal(accepted, await EvidenceAsync(cluster));
                Assert.Equal(0L, await ScalarAsync<long>(cluster, "SELECT COUNT(*) FROM public.manual_drawer_audits WHERE branch_id='other-branch';"));
                var unchanged = Assert.Single((await fixture.InspectionAsync()).Items);
                Assert.Equal(original.PublicationAttemptCount, unchanged.PublicationAttemptCount);
                Assert.Equal(original.AcknowledgedAt, unchanged.AcknowledgedAt);
                Assert.Equal("Delivered", unchanged.DeliveryStatus);
                Assert.Equal(new[] { "Accepted" }, fixture.Acknowledgements);
                break;
            default: throw new ArgumentException("Unknown PostgreSQL resilience acceptance case.", nameof(scenario));
        }
        Assert.Equal(1L, await CountAsync(cluster));
        var source = ManualDrawerAuditEnvelope.Parse(fixture.ReceivedPayloads[0]);
        Assert.Equal(source.BranchId, await ScalarAsync<string>(cluster, "SELECT branch_id FROM public.manual_drawer_audits;"));
        Assert.Equal(source.ContentJson, await ScalarAsync<string>(cluster, "SELECT content_json FROM public.manual_drawer_audits;"));
        Assert.Equal(source.ContentSha256, await ScalarAsync<string>(cluster, "SELECT content_sha256 FROM public.manual_drawer_audits;"));
        var delivery = await fixture.DeliveryAsync();
        Assert.Equal(1, delivery.DeliveredCount); Assert.Equal(0, delivery.PendingCount); Assert.Equal(0, delivery.LeasedCount);
        var inspection = await fixture.InspectionAsync();
        Assert.Equal("Pending", inspection.EventStatus); Assert.Equal(0, inspection.EventAttemptCount);
        var item = Assert.Single(inspection.Items);
        Assert.Equal("Delivered", item.DeliveryStatus); Assert.NotNull(item.AcknowledgedAt); Assert.Null(item.LastFailure);
        Assert.True(await readiness.IsReadyAsync());
        Assert.Equal(before, await fixture.FingerprintAsync());
        Assert.Empty(fixture.Sessions.Rows); Assert.Equal(0, fixture.Sessions.InsertCount); Assert.Equal(0, fixture.Sessions.CommitCount);
        Assert.Equal(0, fixture.RedirectTargetRequests);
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

using System.Net;
using System.Security.Cryptography;
using System.Text;
using Npgsql;
using Pos.Application.Synchronization;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Central.Api.Synchronization;
using Pos.Central.Api.Tests;
using Pos.Central.Persistence;
using Xunit;

namespace Pos.Drawer.Postgres.AcceptanceHost;

internal static class SecurePostgresDeliveryCases
{
    internal static async Task RunAsync(string scenario, DisposablePostgresCluster cluster)
    {
        await cluster.MigrateAsync();
        Assert.Equal(4L, await ScalarAsync<long>(cluster, "SELECT MAX(version)::bigint FROM public.central_schema_migrations;"));
        await using var connections = cluster.CreateConnections();
        var store = new PostgresManualDrawerAuditIngestionStore(new NpgsqlPostgresManualDrawerAuditSessionFactory(connections));
        var readiness = new NpgsqlPostgresManualDrawerAuditReadinessProbe(connections);
        Assert.True(await readiness.IsReadyAsync());
        await using var fixture = await ManualDrawerSecureFixture.CreateAsync(() => store, () => readiness);
        Assert.False(fixture.UsesControlledPostgres);
        var before = await fixture.FingerprintAsync();
        switch (scenario)
        {
            case "LostAcknowledgementRestart":
                fixture.LoseNextAcknowledgement = true;
                Assert.True(await fixture.Cycle().RunOnceAsync());
                Assert.Equal(1L, await CountAsync(cluster)); Assert.Equal(1, (await fixture.DeliveryAsync()).PendingCount);
                Assert.Equal(0, (await fixture.DeliveryAsync()).DeliveredCount);
                var retryAt = Assert.Single((await fixture.InspectionAsync()).Items).AvailableAt;
                fixture.Clock.Utc = retryAt.AddTicks(-1);
                Assert.False(await fixture.Cycle(new SqliteTableSessionCommandStore(fixture.DatabasePath)).RunOnceAsync());
                fixture.Clock.Utc = retryAt;
                Assert.True(await fixture.Cycle(new SqliteTableSessionCommandStore(fixture.DatabasePath)).RunOnceAsync());
                Assert.Equal(1L, await CountAsync(cluster));
                Assert.Equal(2, fixture.ReceivedPayloads.Count); Assert.Equal(fixture.ReceivedPayloads[0], fixture.ReceivedPayloads[1]);
                Assert.Equal(new[] { "Accepted", "AlreadyAccepted" }, fixture.Acknowledgements);
                Assert.Equal(1, (await fixture.DeliveryAsync()).DeliveredCount);
                var preserved = ManualDrawerAuditEnvelope.Parse(fixture.ReceivedPayloads[0]);
                Assert.Equal(preserved.ContentJson, await ScalarAsync<string>(cluster, "SELECT content_json FROM public.manual_drawer_audits;"));
                Assert.Equal(preserved.ContentSha256, await ScalarAsync<string>(cluster, "SELECT content_sha256 FROM public.manual_drawer_audits;"));
                break;
            case "ReadinessRecovery":
                await SqlAsync(cluster, "ALTER TABLE public.manual_drawer_audits DISABLE TRIGGER manual_drawer_audits_immutable;");
                try
                {
                    Assert.False(await readiness.IsReadyAsync()); Assert.True(await fixture.Cycle().RunOnceAsync());
                    Assert.Equal(0L, await CountAsync(cluster));
                    var blocked = Assert.Single((await fixture.InspectionAsync()).Items);
                    Assert.Equal("CentralRejected", blocked.LastFailure); Assert.Null(blocked.AcknowledgedAt);
                }
                finally { await SqlAsync(cluster, "ALTER TABLE public.manual_drawer_audits ENABLE TRIGGER manual_drawer_audits_immutable;"); }
                Assert.True(await readiness.IsReadyAsync());
                fixture.Clock.Utc = Assert.Single((await fixture.InspectionAsync()).Items).AvailableAt;
                Assert.True(await fixture.Cycle(new SqliteTableSessionCommandStore(fixture.DatabasePath)).RunOnceAsync());
                Assert.Equal(1L, await CountAsync(cluster)); Assert.Equal(1, (await fixture.DeliveryAsync()).DeliveredCount);
                break;
            case "ConflictRetention":
                var original = ManualDrawerAuditEnvelope.Parse(await fixture.PayloadAsync());
                var changedJson = original.ContentJson.Replace("\"ApproverEmployeeId\":\"approver\"", "\"ApproverEmployeeId\":\"other-approver\"", StringComparison.Ordinal);
                Assert.NotEqual(original.ContentJson, changedJson);
                var conflicting = ManualDrawerAuditEnvelope.Create(original.BranchId, original.AuditId, changedJson,
                    Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(changedJson))));
                using (var accepted = await fixture.Client.PostAsync(new Uri(fixture.HttpsOrigin, CentralManualDrawerAuditEndpoints.Route),
                    new StringContent(conflicting.ToJson(), Encoding.UTF8, "application/json")))
                { Assert.Equal(HttpStatusCode.OK, accepted.StatusCode); }
                Assert.True(await fixture.Cycle().RunOnceAsync());
                Assert.Equal(1L, await CountAsync(cluster));
                Assert.Equal(conflicting.ContentJson, await ScalarAsync<string>(cluster, "SELECT content_json FROM public.manual_drawer_audits;"));
                Assert.Equal(conflicting.ContentSha256, await ScalarAsync<string>(cluster, "SELECT content_sha256 FROM public.manual_drawer_audits;"));
                var retained = Assert.Single((await fixture.InspectionAsync()).Items);
                Assert.Equal("Pending", retained.DeliveryStatus); Assert.Equal("CentralRejected", retained.LastFailure); Assert.Null(retained.AcknowledgedAt);
                Assert.Equal(1, (await fixture.DeliveryAsync()).PendingCount); Assert.Equal(0, (await fixture.DeliveryAsync()).DeliveredCount);
                break;
            case "PhysicalUnknownDelivered":
                // Build durable fixture evidence through the store checkpoint,
                // never through a physical transport or an equipment command.
                var physical = (await fixture.Store.ClaimManualDrawerAsync(ManualDrawerSecureFixture.BranchId, "fixture-checkpoint", fixture.Clock.Utc, TimeSpan.FromMinutes(1)))!;
                Assert.True(await fixture.Store.BeginManualDrawerDispatchAsync(physical, fixture.Clock.Utc));
                Assert.True(await fixture.Store.CompleteManualDrawerAsync(physical, "Unknown", fixture.Clock.Utc));
                before = await fixture.FingerprintAsync();
                for (var index = 0; index < 3; index++) { Assert.True(await fixture.Cycle().RunOnceAsync()); }
                Assert.False(await fixture.Cycle().RunOnceAsync());
                Assert.Equal(3L, await CountAsync(cluster));
                var inspection = await fixture.InspectionAsync();
                Assert.Equal("Unknown", inspection.EventStatus); Assert.Equal(1, inspection.EventAttemptCount);
                Assert.Equal(3, inspection.Items.Count);
                Assert.All(inspection.Items, item => { Assert.Equal("Delivered", item.DeliveryStatus); Assert.Equal(1, item.PublicationAttemptCount); Assert.NotNull(item.AcknowledgedAt); Assert.Null(item.LastFailure); });
                Assert.Equal(3, (await fixture.DeliveryAsync()).DeliveredCount);
                Assert.Equal(0, (await fixture.DeliveryAsync()).PendingCount);
                Assert.Null(await fixture.Store.ClaimManualDrawerAsync(ManualDrawerSecureFixture.BranchId, "no-physical-retry", fixture.Clock.Utc, TimeSpan.FromMinutes(1)));
                break;
            default: throw new ArgumentException("Unknown secure PostgreSQL acceptance case.", nameof(scenario));
        }
        Assert.True(await readiness.IsReadyAsync());
        Assert.Equal(before, await fixture.FingerprintAsync());
        Assert.Empty(fixture.Sessions.Rows); Assert.Equal(0, fixture.Sessions.InsertCount); Assert.Equal(0, fixture.Sessions.CommitCount);
    }

    private static Task<long> CountAsync(DisposablePostgresCluster cluster) => ScalarAsync<long>(cluster, "SELECT count(*) FROM public.manual_drawer_audits;");
    private static async Task<T> ScalarAsync<T>(DisposablePostgresCluster cluster, string sql)
    {
        await using var connection = new NpgsqlConnection(cluster.ConnectionString); await connection.OpenAsync();
        await using var command = connection.CreateCommand(); command.CommandText = sql;
        return (T)(await command.ExecuteScalarAsync() ?? throw new InvalidOperationException("Missing native acceptance value."));
    }
    private static async Task SqlAsync(DisposablePostgresCluster cluster, string sql)
    {
        await using var connection = new NpgsqlConnection(cluster.ConnectionString); await connection.OpenAsync();
        await using var command = connection.CreateCommand(); command.CommandText = sql; await command.ExecuteNonQueryAsync();
    }
}

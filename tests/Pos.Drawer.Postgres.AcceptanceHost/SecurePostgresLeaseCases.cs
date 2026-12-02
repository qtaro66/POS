using Npgsql;
using Pos.Application.Synchronization;
using Pos.Branch.Api.Synchronization;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Central.Api.Tests;
using Pos.Central.Persistence;
using Xunit;

namespace Pos.Drawer.Postgres.AcceptanceHost;

internal static class SecurePostgresLeaseCases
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
        var old = (await fixture.Store.ClaimManualDrawerAuditAsync(ManualDrawerSecureFixture.BranchId,
            "expired-worker", fixture.Clock.Utc, TimeSpan.FromMinutes(1)))!;
        Assert.NotNull(old);
        Assert.Equal(1, old.AttemptCount);
        switch (scenario)
        {
            case "ExpiredLeaseRecovery":
                // The real server durably accepts this publication, but this
                // worker loses its local completion until its lease expires.
                var transport = new HttpManualDrawerAuditTransport(fixture.Client,
                    new Uri(fixture.HttpsOrigin, HttpManualDrawerAuditTransport.Route), TimeSpan.FromSeconds(15), TimeProvider.System);
                Assert.Null(await transport.SendAsync(old, CancellationToken.None));
                Assert.Equal(1L, await CountAsync(cluster));
                var durable = await FingerprintAsync(cluster);
                fixture.Clock.Utc = old.LeaseExpiresAt.AddTicks(-1);
                Assert.False(await fixture.Cycle(new SqliteTableSessionCommandStore(fixture.DatabasePath)).RunOnceAsync());
                fixture.Clock.Utc = old.LeaseExpiresAt;
                Assert.False(await fixture.Store.ConfirmManualDrawerAuditAsync(old, fixture.Clock.Utc));
                Assert.True(await fixture.Cycle(new SqliteTableSessionCommandStore(fixture.DatabasePath)).RunOnceAsync());
                Assert.Equal(durable, await FingerprintAsync(cluster));
                Assert.Equal(2, Assert.Single((await fixture.InspectionAsync()).Items).PublicationAttemptCount);
                break;
            case "CancelledPublicationRecovery":
                fixture.Clock.Utc = old.LeaseExpiresAt;
                var cancelledLeaseExpiresAt = fixture.Clock.Utc.AddMinutes(1);
                fixture.HoldNextResponse = true;
                using (var cancellation = new CancellationTokenSource())
                {
                    var send = fixture.Cycle(new SqliteTableSessionCommandStore(fixture.DatabasePath)).RunOnceAsync(cancellation.Token);
                    try
                    {
                        // ResponseHeld is reached only after the actual SQL
                        // transaction committed and the endpoint formed its ACK.
                        await fixture.ResponseHeld.Task.WaitAsync(TimeSpan.FromSeconds(30));
                        Assert.Equal(1L, await CountAsync(cluster));
                        Assert.False(await fixture.Store.ConfirmManualDrawerAuditAsync(old, fixture.Clock.Utc));
                        cancellation.Cancel();
                        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => send);
                    }
                    finally
                    {
                        cancellation.Cancel();
                        fixture.ReleaseResponse.TrySetResult();
                        // Always observe a started request before disposing its
                        // fixture, including when an assertion above fails.
                        try { await send; }
                        catch (OperationCanceledException) when (cancellation.IsCancellationRequested) { }
                    }
                }
                var committed = await FingerprintAsync(cluster);
                var pending = await fixture.DeliveryAsync();
                Assert.Equal(1, pending.PendingCount); Assert.Equal(1, pending.LeasedCount); Assert.Equal(0, pending.DeliveredCount);
                var retained = Assert.Single((await fixture.InspectionAsync()).Items);
                Assert.Equal(2, retained.PublicationAttemptCount); Assert.Null(retained.AcknowledgedAt);
                Assert.Null(await fixture.Store.ClaimManualDrawerAuditAsync(ManualDrawerSecureFixture.BranchId,
                    "too-early", cancelledLeaseExpiresAt.AddTicks(-1), TimeSpan.FromMinutes(1)));
                fixture.Clock.Utc = cancelledLeaseExpiresAt;
                Assert.True(await fixture.Cycle(new SqliteTableSessionCommandStore(fixture.DatabasePath)).RunOnceAsync());
                Assert.Equal(committed, await FingerprintAsync(cluster));
                Assert.Equal(3, Assert.Single((await fixture.InspectionAsync()).Items).PublicationAttemptCount);
                break;
            default: throw new ArgumentException("Unknown PostgreSQL lease acceptance case.", nameof(scenario));
        }
        Assert.Equal(new[] { "Accepted", "AlreadyAccepted" }, fixture.Acknowledgements);
        Assert.Equal(2, fixture.ReceivedPayloads.Count);
        Assert.Equal(fixture.ReceivedPayloads[0], fixture.ReceivedPayloads[1]);
        Assert.False(await fixture.Store.ConfirmManualDrawerAuditAsync(old, fixture.Clock.Utc));
        Assert.False(await fixture.Cycle(new SqliteTableSessionCommandStore(fixture.DatabasePath)).RunOnceAsync());
        var delivery = await fixture.DeliveryAsync();
        Assert.Equal(1, delivery.DeliveredCount); Assert.Equal(0, delivery.PendingCount); Assert.Equal(0, delivery.LeasedCount);
        var inspection = await fixture.InspectionAsync();
        Assert.Equal("Pending", inspection.EventStatus); Assert.Equal(0, inspection.EventAttemptCount);
        var delivered = Assert.Single(inspection.Items);
        Assert.Equal("Delivered", delivered.DeliveryStatus); Assert.NotNull(delivered.AcknowledgedAt); Assert.Null(delivered.LastFailure);
        var source = ManualDrawerAuditEnvelope.Parse(fixture.ReceivedPayloads[0]);
        Assert.Equal(1L, await CountAsync(cluster));
        Assert.Equal(source.ContentJson, await ScalarAsync<string>(cluster, "SELECT content_json FROM public.manual_drawer_audits;"));
        Assert.Equal(source.ContentSha256, await ScalarAsync<string>(cluster, "SELECT content_sha256 FROM public.manual_drawer_audits;"));
        Assert.True(await readiness.IsReadyAsync());
        Assert.Equal(before, await fixture.FingerprintAsync());
        Assert.Empty(fixture.Sessions.Rows); Assert.Equal(0, fixture.Sessions.InsertCount); Assert.Equal(0, fixture.Sessions.CommitCount);
        Assert.Equal(0, fixture.RedirectTargetRequests);
    }

    private static Task<long> CountAsync(DisposablePostgresCluster cluster) => ScalarAsync<long>(cluster,
        "SELECT count(*) FROM public.manual_drawer_audits;");
    private static Task<string> FingerprintAsync(DisposablePostgresCluster cluster) => ScalarAsync<string>(cluster,
        "SELECT branch_id||'|'||audit_id||'|'||content_json||'|'||content_sha256||'|'||received_at::text FROM public.manual_drawer_audits;");
    private static async Task<T> ScalarAsync<T>(DisposablePostgresCluster cluster, string sql)
    {
        await using var connection = new NpgsqlConnection(cluster.ConnectionString); await connection.OpenAsync();
        await using var command = connection.CreateCommand(); command.CommandText = sql;
        return (T)(await command.ExecuteScalarAsync() ?? throw new InvalidOperationException("Missing native acceptance value."));
    }
}

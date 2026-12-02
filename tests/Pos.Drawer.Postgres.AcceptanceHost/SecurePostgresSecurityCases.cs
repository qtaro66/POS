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

internal static class SecurePostgresSecurityCases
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
        var recovered = scenario is "WrongAcknowledgementBranch" or "WrongAcknowledgementHash";
        if (scenario == "HttpRejected")
        {
            using var client = fixture.CreateClient(ManualDrawerSecureCertificate.None);
            using var request = new HttpRequestMessage(HttpMethod.Post,
                new Uri(fixture.HttpOrigin, CentralManualDrawerAuditEndpoints.Route))
            { Content = new StringContent(await fixture.PayloadAsync(), Encoding.UTF8, "application/json") };
            request.Headers.TryAddWithoutValidation("X-Forwarded-Proto", "https");
            using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(20));
            using var response = await client.SendAsync(request, deadline.Token);
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
            Assert.True(response.Headers.CacheControl?.NoStore);
            Assert.Empty(fixture.ReceivedPayloads);
            Assert.Equal(0L, await CountAsync(cluster));
            var inspection = await fixture.InspectionAsync();
            Assert.Equal("Pending", inspection.EventStatus); Assert.Equal(0, inspection.EventAttemptCount);
            var item = Assert.Single(inspection.Items);
            Assert.Equal("Pending", item.DeliveryStatus); Assert.Equal(0, item.PublicationAttemptCount);
            Assert.Null(item.LastFailure); Assert.Null(item.AcknowledgedAt);
        }
        else if (scenario == "RedirectRejected")
        {
            fixture.RedirectNext = true;
            Assert.True(await fixture.Cycle().RunOnceAsync());
            Assert.Equal(0, fixture.RedirectTargetRequests);
            Assert.Single(fixture.ReceivedPayloads);
            Assert.Equal(0L, await CountAsync(cluster));
            await AssertRetainedPublicationAsync(fixture, "CentralRejected");
        }
        else if (recovered)
        {
            fixture.WrongAcknowledgementBranch = scenario == "WrongAcknowledgementBranch";
            fixture.WrongAcknowledgementHash = scenario == "WrongAcknowledgementHash";
            Assert.True(await fixture.Cycle().RunOnceAsync());
            Assert.Equal(1L, await CountAsync(cluster));
            var source = ManualDrawerAuditEnvelope.Parse(await fixture.PayloadAsync());
            Assert.Equal(source.BranchId, await ScalarAsync<string>(cluster, "SELECT branch_id FROM public.manual_drawer_audits;"));
            Assert.Equal(source.ContentJson, await ScalarAsync<string>(cluster, "SELECT content_json FROM public.manual_drawer_audits;"));
            Assert.Equal(source.ContentSha256, await ScalarAsync<string>(cluster, "SELECT content_sha256 FROM public.manual_drawer_audits;"));
            var committed = await EvidenceAsync(cluster);
            await AssertRetainedPublicationAsync(fixture, "AcknowledgmentUnavailable");
            fixture.WrongAcknowledgementBranch = false; fixture.WrongAcknowledgementHash = false;
            fixture.Clock.Utc = Assert.Single((await fixture.InspectionAsync()).Items).AvailableAt;
            Assert.True(await fixture.Cycle(new SqliteTableSessionCommandStore(fixture.DatabasePath)).RunOnceAsync());
            Assert.Equal(1L, await CountAsync(cluster));
            Assert.Equal(committed, await EvidenceAsync(cluster));
            Assert.Equal(new[] { "Accepted", "AlreadyAccepted" }, fixture.Acknowledgements);
            Assert.Equal(2, fixture.ReceivedPayloads.Count);
            Assert.Equal(fixture.ReceivedPayloads[0], fixture.ReceivedPayloads[1]);
            var inspection = await fixture.InspectionAsync(); var item = Assert.Single(inspection.Items);
            Assert.Equal("Pending", inspection.EventStatus); Assert.Equal(0, inspection.EventAttemptCount);
            Assert.Equal("Delivered", item.DeliveryStatus); Assert.Equal(2, item.PublicationAttemptCount);
            Assert.NotNull(item.AcknowledgedAt); Assert.Null(item.LastFailure);
        }
        else
        {
            var certificate = scenario switch
            {
                "MissingCertificate" => ManualDrawerSecureCertificate.None,
                "UnregisteredCertificate" => ManualDrawerSecureCertificate.Unregistered,
                "DisabledCertificate" or "DuplicateCertificate" or "BranchMismatch" => ManualDrawerSecureCertificate.Registered,
                _ => throw new ArgumentException("Unknown secure PostgreSQL security case.", nameof(scenario))
            };
            var registry = CentralBranchCertificateAuthentication.RegistryPath;
            if (scenario == "DisabledCertificate") { fixture.Configuration[registry + ":0:Enabled"] = "false"; }
            if (scenario == "DuplicateCertificate")
            {
                foreach (var field in new[] { "Sha256", "BranchId", "Enabled" })
                { fixture.Configuration[registry + ":1:" + field] = fixture.Configuration[registry + ":0:" + field]; }
            }
            if (scenario == "BranchMismatch") { fixture.Configuration[registry + ":0:BranchId"] = "other-branch"; }
            using var client = fixture.CreateClient(certificate);
            using var body = new StringContent(await fixture.PayloadAsync(), Encoding.UTF8, "application/json");
            using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(20));
            using var response = await client.PostAsync(new Uri(fixture.HttpsOrigin, CentralManualDrawerAuditEndpoints.Route), body, deadline.Token);
            Assert.Equal(scenario == "BranchMismatch" ? HttpStatusCode.Forbidden : HttpStatusCode.Unauthorized, response.StatusCode);
            Assert.True(await fixture.Cycle(client: client).RunOnceAsync());
            Assert.Equal(0L, await CountAsync(cluster));
            if (scenario != "BranchMismatch") { Assert.Empty(fixture.ReceivedPayloads); }
            await AssertRetainedPublicationAsync(fixture, "CentralRejected");
        }
        var delivery = await fixture.DeliveryAsync();
        Assert.Equal(recovered ? 1 : 0, delivery.DeliveredCount);
        Assert.Equal(recovered ? 0 : 1, delivery.PendingCount);
        Assert.Equal(0, delivery.LeasedCount);
        Assert.Equal(0, fixture.RedirectTargetRequests);
        Assert.True(await readiness.IsReadyAsync());
        Assert.Equal(before, await fixture.FingerprintAsync());
        Assert.Empty(fixture.Sessions.Rows); Assert.Equal(0, fixture.Sessions.InsertCount); Assert.Equal(0, fixture.Sessions.CommitCount);
    }

    private static async Task AssertRetainedPublicationAsync(ManualDrawerSecureFixture fixture, string failure)
    {
        var inspection = await fixture.InspectionAsync();
        Assert.Equal("Pending", inspection.EventStatus); Assert.Equal(0, inspection.EventAttemptCount);
        var item = Assert.Single(inspection.Items);
        Assert.Equal("Pending", item.DeliveryStatus); Assert.Equal(1, item.PublicationAttemptCount);
        Assert.Equal(failure, item.LastFailure); Assert.Null(item.AcknowledgedAt);
    }
    private static Task<long> CountAsync(DisposablePostgresCluster cluster) => ScalarAsync<long>(cluster, "SELECT count(*) FROM public.manual_drawer_audits;");
    private static Task<string> EvidenceAsync(DisposablePostgresCluster cluster) => ScalarAsync<string>(cluster,
        "SELECT branch_id||'|'||audit_id||'|'||content_json||'|'||content_sha256||'|'||received_at::text FROM public.manual_drawer_audits;");
    private static async Task<T> ScalarAsync<T>(DisposablePostgresCluster cluster, string sql)
    {
        await using var connection = new NpgsqlConnection(cluster.ConnectionString); await connection.OpenAsync();
        await using var command = connection.CreateCommand(); command.CommandText = sql;
        return (T)(await command.ExecuteScalarAsync() ?? throw new InvalidOperationException("Missing native acceptance value."));
    }
}

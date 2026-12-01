using System.Net;
using System.Text;
using Pos.Application.Synchronization;
using Pos.Central.Api.Synchronization;

namespace Pos.Central.Api.Tests;

public sealed class ManualDrawerSecureSecurityTests
{
    [Theory]
    [Trait("AcceptanceSuite", "DrawerSecure")]
    [InlineData("MissingCertificate")]
    [InlineData("UnregisteredCertificate")]
    [InlineData("DisabledCertificate")]
    [InlineData("DuplicateCertificate")]
    [InlineData("BranchMismatch")]
    [InlineData("HttpRejected")]
    [InlineData("RedirectRejected")]
    [InlineData("WrongAcknowledgementBranch")]
    [InlineData("WrongAcknowledgementHash")]
    public async Task Security_case_runs_over_real_mtls_loopback(string scenario)
    {
        await using var fixture = await ManualDrawerSecureFixture.CreateAsync();
        var before = await fixture.FingerprintAsync();
        if (scenario == "HttpRejected")
        {
            using var client = fixture.CreateClient(ManualDrawerSecureCertificate.None);
            using var request = new HttpRequestMessage(HttpMethod.Post,
                new Uri(fixture.HttpOrigin, CentralManualDrawerAuditEndpoints.Route))
            { Content = new StringContent(await fixture.PayloadAsync(), Encoding.UTF8, "application/json") };
            // Forwarded headers are not trusted merely because a peer supplies them.
            request.Headers.TryAddWithoutValidation("X-Forwarded-Proto", "https");
            using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(20));
            using var response = await client.SendAsync(request, deadline.Token);
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
            Assert.True(response.Headers.CacheControl?.NoStore);
            Assert.Empty(fixture.ReceivedPayloads);
            Assert.Empty(fixture.Sessions.Rows); Assert.Equal(0, fixture.Sessions.InsertCount); Assert.Equal(0, fixture.Sessions.CommitCount);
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
            Assert.Empty(fixture.Sessions.Rows); Assert.Equal(0, fixture.Sessions.CommitCount);
            await AssertRetainedPublication(fixture, "CentralRejected");
        }
        else if (scenario is "WrongAcknowledgementBranch" or "WrongAcknowledgementHash")
        {
            fixture.WrongAcknowledgementBranch = scenario == "WrongAcknowledgementBranch";
            fixture.WrongAcknowledgementHash = scenario == "WrongAcknowledgementHash";
            Assert.True(await fixture.Cycle().RunOnceAsync());
            // Central committed the original evidence, but a mismatching ACK
            // cannot mark the Branch publication as durably acknowledged.
            Assert.Single(fixture.Sessions.Rows); Assert.Equal(1, fixture.Sessions.CommitCount);
            var saved = fixture.Sessions.Rows.Single(); var source = ManualDrawerAuditEnvelope.Parse(await fixture.PayloadAsync());
            Assert.Equal(source.BranchId, saved.BranchId); Assert.Equal(source.ContentSha256, saved.ContentSha256);
            await AssertRetainedPublication(fixture, "AcknowledgmentUnavailable");
            fixture.WrongAcknowledgementBranch = false; fixture.WrongAcknowledgementHash = false;
            fixture.Clock.Utc = (await fixture.InspectionAsync()).Items.Single().AvailableAt.AddSeconds(1);
            Assert.True(await fixture.Cycle().RunOnceAsync());
            Assert.Single(fixture.Sessions.Rows); Assert.Equal(2, fixture.Sessions.CommitCount);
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
                _ => ManualDrawerSecureCertificate.Registered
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
            Assert.Empty(fixture.Sessions.Rows); Assert.Equal(0, fixture.Sessions.InsertCount); Assert.Equal(0, fixture.Sessions.CommitCount);
            if (scenario != "BranchMismatch") { Assert.Empty(fixture.ReceivedPayloads); }
            await AssertRetainedPublication(fixture, "CentralRejected");
        }
        var delivery = await fixture.DeliveryAsync();
        Assert.Equal(scenario is "WrongAcknowledgementBranch" or "WrongAcknowledgementHash" ? 1 : 0, delivery.DeliveredCount);
        Assert.Equal(scenario is "WrongAcknowledgementBranch" or "WrongAcknowledgementHash" ? 0 : 1, delivery.PendingCount);
        Assert.Equal(0, delivery.LeasedCount);
        Assert.Equal(before, await fixture.FingerprintAsync());
    }

    private static async Task AssertRetainedPublication(ManualDrawerSecureFixture fixture, string failure)
    {
        var inspection = await fixture.InspectionAsync();
        Assert.Equal("Pending", inspection.EventStatus); Assert.Equal(0, inspection.EventAttemptCount);
        var item = Assert.Single(inspection.Items);
        Assert.Equal("Pending", item.DeliveryStatus); Assert.Equal(1, item.PublicationAttemptCount);
        Assert.Equal(failure, item.LastFailure); Assert.Null(item.AcknowledgedAt);
    }
}

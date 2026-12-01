using System.Net;
using System.Security.Cryptography;
using System.Text;
using Pos.Application.Synchronization;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Central.Api.Synchronization;

namespace Pos.Central.Api.Tests;

public sealed class ManualDrawerSecureDeliveryTests
{
    [Theory]
    [Trait("AcceptanceSuite", "DrawerSecure")]
    [InlineData("LostAcknowledgementRestart")]
    [InlineData("ReadinessRecovery")]
    [InlineData("ConflictRetention")]
    [InlineData("LeaseCancellationRecovery")]
    public async Task Delivery_recovers_securely_without_physical_side_effects(string scenario)
    {
        await using var fixture = await ManualDrawerSecureFixture.CreateAsync();
        var immutable = await fixture.FingerprintAsync();
        switch (scenario)
        {
            case "LostAcknowledgementRestart":
                fixture.LoseNextAcknowledgement = true;
                Assert.True(await fixture.Cycle().RunOnceAsync());
                Assert.Equal(1, fixture.Sessions.InsertCount); Assert.Single(fixture.Sessions.Rows);
                Assert.Equal(1, (await fixture.DeliveryAsync()).PendingCount);
                Assert.Equal(0, (await fixture.DeliveryAsync()).DeliveredCount);
                var retry = Assert.Single((await fixture.InspectionAsync()).Items).AvailableAt;
                fixture.Clock.Utc = retry.AddTicks(-1);
                Assert.False(await fixture.Cycle(new SqliteTableSessionCommandStore(fixture.DatabasePath)).RunOnceAsync());
                fixture.Clock.Utc = retry;
                Assert.True(await fixture.Cycle(new SqliteTableSessionCommandStore(fixture.DatabasePath)).RunOnceAsync());
                Assert.Equal(2, fixture.ReceivedPayloads.Count); Assert.Equal(fixture.ReceivedPayloads[0], fixture.ReceivedPayloads[1]);
                Assert.Equal(new[] { "Accepted", "AlreadyAccepted" }, fixture.Acknowledgements);
                Assert.Equal(1, fixture.Sessions.InsertCount); Assert.Equal(2, fixture.Sessions.CommitCount);
                Assert.Equal(1, (await fixture.DeliveryAsync()).DeliveredCount);
                break;
            case "ReadinessRecovery":
                fixture.Ready = false;
                Assert.True(await fixture.Cycle().RunOnceAsync());
                Assert.Empty(fixture.Sessions.Rows); Assert.Equal(0, fixture.Sessions.CommitCount);
                var blocked = Assert.Single((await fixture.InspectionAsync()).Items);
                Assert.Equal("CentralRejected", blocked.LastFailure); Assert.Null(blocked.AcknowledgedAt);
                fixture.Ready = true; fixture.Clock.Utc = blocked.AvailableAt;
                Assert.True(await fixture.Cycle(new SqliteTableSessionCommandStore(fixture.DatabasePath)).RunOnceAsync());
                Assert.Single(fixture.Sessions.Rows); Assert.Equal(1, fixture.Sessions.InsertCount);
                Assert.Equal(1, (await fixture.DeliveryAsync()).DeliveredCount);
                break;
            case "ConflictRetention":
                var original = ManualDrawerAuditEnvelope.Parse(await fixture.PayloadAsync());
                var different = original.ContentJson.Replace("\"ApproverEmployeeId\":\"approver\"", "\"ApproverEmployeeId\":\"other-approver\"", StringComparison.Ordinal);
                Assert.NotEqual(original.ContentJson, different);
                var conflict = ManualDrawerAuditEnvelope.Create(original.BranchId, original.AuditId, different,
                    Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(different))));
                using (var accepted = await fixture.Client.PostAsync(new Uri(fixture.HttpsOrigin, CentralManualDrawerAuditEndpoints.Route),
                    new StringContent(conflict.ToJson(), Encoding.UTF8, "application/json")))
                { Assert.Equal(HttpStatusCode.OK, accepted.StatusCode); }
                Assert.True(await fixture.Cycle().RunOnceAsync());
                Assert.Equal(conflict.ContentJson, Assert.Single(fixture.Sessions.Rows).ContentJson);
                Assert.Equal(1, fixture.Sessions.InsertCount); Assert.Equal(1, fixture.Sessions.CommitCount);
                var retained = Assert.Single((await fixture.InspectionAsync()).Items);
                Assert.Equal("Pending", retained.DeliveryStatus); Assert.Equal("CentralRejected", retained.LastFailure); Assert.Null(retained.AcknowledgedAt);
                Assert.Equal(1, (await fixture.DeliveryAsync()).PendingCount); Assert.Equal(0, (await fixture.DeliveryAsync()).DeliveredCount);
                break;
            case "LeaseCancellationRecovery":
                var old = (await fixture.Store.ClaimManualDrawerAuditAsync(ManualDrawerSecureFixture.BranchId, "old-worker", fixture.Clock.Utc, TimeSpan.FromMinutes(1)))!;
                fixture.Clock.Utc = old.LeaseExpiresAt;
                fixture.HoldNextResponse = true; using (var cancellation = new CancellationTokenSource())
                {
                    var send = fixture.Cycle(new SqliteTableSessionCommandStore(fixture.DatabasePath)).RunOnceAsync(cancellation.Token);
                    await fixture.ResponseHeld.Task.WaitAsync(TimeSpan.FromSeconds(30));
                    Assert.Single(fixture.Sessions.Rows);
                    Assert.False(await fixture.Store.ConfirmManualDrawerAuditAsync(old, fixture.Clock.Utc));
                    cancellation.Cancel();
                    await Assert.ThrowsAnyAsync<OperationCanceledException>(() => send);
                    fixture.ReleaseResponse.TrySetResult();
                }
                Assert.Equal(1, (await fixture.DeliveryAsync()).PendingCount); Assert.Equal(1, (await fixture.DeliveryAsync()).LeasedCount);
                Assert.Null(await fixture.Store.ClaimManualDrawerAuditAsync(ManualDrawerSecureFixture.BranchId, "early", fixture.Clock.Utc.AddSeconds(59), TimeSpan.FromMinutes(1)));
                fixture.Clock.Utc = fixture.Clock.Utc.AddMinutes(1);
                Assert.True(await fixture.Cycle(new SqliteTableSessionCommandStore(fixture.DatabasePath)).RunOnceAsync());
                Assert.Equal(new[] { "Accepted", "AlreadyAccepted" }, fixture.Acknowledgements);
                Assert.Equal(1, fixture.Sessions.InsertCount); Assert.Equal(1, (await fixture.DeliveryAsync()).DeliveredCount);
                Assert.False(await fixture.Store.ConfirmManualDrawerAuditAsync(old, fixture.Clock.Utc));
                break;
            default: throw new ArgumentException("Unknown secure delivery scenario.", nameof(scenario));
        }
        Assert.Equal(immutable, await fixture.FingerprintAsync());
        var physical = await fixture.Store.ReadManualDrawerStatusAsync(ManualDrawerSecureFixture.BranchId, "requester", "device", ManualDrawerSecureFixture.RequestId, fixture.Clock.Utc);
        Assert.Equal("Pending", physical!.Status); Assert.Equal(0, physical.AttemptCount);
        Assert.Equal(0, fixture.RedirectTargetRequests);
    }
}

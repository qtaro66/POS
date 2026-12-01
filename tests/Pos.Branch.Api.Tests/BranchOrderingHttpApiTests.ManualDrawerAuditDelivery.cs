using System.Security.Claims;
using Pos.Branch.Api.Security;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private const string DrawerAuditDelivery = "GetManualDrawerAuditDelivery";

    [Fact]
    public async Task Drawer_audit_delivery_status_is_scoped_readonly_and_independent_of_queue_flag()
    {
        var pins = new ReprintPins();
        await using var fixture = await Fixture.CreateAsync(pinValidator: pins, enableManualDrawerQueue: true);
        await ConfigureDrawer(fixture);
        Assert.Equal(200, (await DrawerQueue(fixture, DrawerRequest())).Status);
        fixture.ConfigureManualDrawerQueue("false");
        var store = new SqliteTableSessionCommandStore(fixture.Path);
        var before = await PrintHistoryFingerprint(fixture);
        var pending = await fixture.Call(DrawerAuditDelivery, principal: LifecyclePrincipal());
        Assert.Equal(200, pending.Status); Assert.Equal("no-store", pending.CacheControl);
        Assert.Equal(1, pending.Body.GetProperty("pendingCount").GetInt32());
        var now = DateTimeOffset.UtcNow;
        var lease = await store.ClaimManualDrawerAuditAsync("BRANCH-01", "publisher-fixture", now, TimeSpan.FromMinutes(1));
        Assert.NotNull(lease);
        var leased = await fixture.Call(DrawerAuditDelivery, principal: LifecyclePrincipal());
        Assert.Equal(1, leased.Body.GetProperty("leasedCount").GetInt32());
        Assert.True(await store.ConfirmManualDrawerAuditAsync(lease, now));
        var delivered = await fixture.Call(DrawerAuditDelivery, principal: LifecyclePrincipal());
        Assert.Equal(0, delivered.Body.GetProperty("pendingCount").GetInt32());
        Assert.Equal(1, delivered.Body.GetProperty("deliveredCount").GetInt32());
        foreach (var claim in new[] { BranchPosClaimTypes.EmployeeId, BranchPosClaimTypes.DeviceId, BranchPosClaimTypes.BranchId })
        {
            var principal = LifecyclePrincipal(); var identity = (ClaimsIdentity)principal.Identity!;
            identity.RemoveClaim(identity.FindFirst(claim)!); identity.AddClaim(new(claim, "OTHER"));
            var hidden = await fixture.Call(DrawerAuditDelivery, principal: principal);
            Assert.Equal(200, hidden.Status); Assert.Equal(0, hidden.Body.GetProperty("deliveredCount").GetInt32());
        }
        foreach (var field in new[] { "pin", "profile", "leaseId", "payloadJson", "workerId", "host", "pulse" })
        { Assert.DoesNotContain("\"" + field + "\"", delivered.Body.GetRawText(), StringComparison.OrdinalIgnoreCase); }
        Assert.Equal(1, pins.Calls); Assert.Equal(before, await PrintHistoryFingerprint(fixture));
        Assert.Equal("1:1:1:1", await DrawerCounts(fixture));
    }

    [Fact]
    public async Task Drawer_audit_delivery_status_rejects_body_query_and_non_pc_identity()
    {
        await using var fixture = await Fixture.CreateAsync();
        Assert.Equal(400, (await fixture.Call(DrawerAuditDelivery, query: "?branchId=OTHER", principal: LifecyclePrincipal())).Status);
        foreach (var unknown in new[] { false, true })
        { Assert.Equal(400, (await fixture.Call(DrawerAuditDelivery, body: new { retry = true }, unknownLength: unknown, principal: LifecyclePrincipal())).Status); }
        foreach (var role in new[] { "Mobile", "Kitchen", "Stock" })
        { Assert.Equal(403, (await fixture.Call(DrawerAuditDelivery, principal: LifecyclePrincipal(role))).Status); }
        Assert.Equal("0:0:0:0", await DrawerCounts(fixture));
    }
}

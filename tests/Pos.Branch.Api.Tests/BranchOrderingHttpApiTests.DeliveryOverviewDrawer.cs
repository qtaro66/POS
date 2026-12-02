using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.Extensions.Options;
using Pos.Branch.Api.Ordering;
using Pos.Branch.Api.Synchronization;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private static async Task QueueOverviewDrawer(Fixture fixture)
    {
        await ConfigureDrawer(fixture);
        await new SqliteTableSessionCommandStore(fixture.Path).QueueManualDrawerAsync("BRANCH-01",
            new("00000000-0000-4000-8000-000000000001", "drawer-store", "drawer-shift", "DEV-1", "EMP-1", "EMP-2", DateTimeOffset.UtcNow));
    }
    private static async Task<string> OverviewDrawerFingerprint(Fixture fixture) =>
        string.Join("|", await OverviewFingerprint(fixture),
            await fixture.Scalar("SELECT json_group_array(json_object('event',drawer_event_id,'status',status,'attempts',attempt_count)) FROM manual_drawer_events;"),
            await fixture.Scalar("SELECT json_group_array(json_object('id',outbox_id,'available',available_at,'attempts',attempt_count,'lease',lease_id,'ack',delivered_at,'failure',last_failure)) FROM manual_drawer_delivery;"),
            await fixture.Scalar("SELECT json_group_array(json_object('audit',audit_id,'payload',content_json,'hash',content_sha256)) FROM manual_drawer_sync_outbox;"));

    [Fact]
    public async Task Delivery_overview_v3_includes_pending_drawer_and_read_does_not_mutate_business_or_delivery()
    {
        await using var fixture = await Fixture.CreateAsync(); await QueueOverviewDrawer(fixture);
        var before = await OverviewDrawerFingerprint(fixture);
        var response = await fixture.Call("GetDeliveryOverview", principal: LifecyclePrincipal());
        Assert.Equal(200, response.Status); Assert.Equal("no-store", response.CacheControl);
        Assert.Equal(3, response.Body.GetProperty("schemaVersion").GetInt32());
        Assert.False(response.Body.GetProperty("drawerAuditDeliveryEnabled").GetBoolean());
        var snapshot = response.Body.GetProperty("snapshot");
        Assert.Equal("Pending", snapshot.GetProperty("state").GetString());
        var drawer = snapshot.GetProperty("drawerAudits");
        Assert.Equal(1, drawer.GetProperty("pendingCount").GetInt64());
        Assert.Equal(0, drawer.GetProperty("deliveredCount").GetInt64());
        foreach (var field in new[] { "pin", "profile", "pulse", "leaseOwner", "contentJson", "PRIVATE" })
        { Assert.DoesNotContain(field, response.Body.GetRawText(), StringComparison.OrdinalIgnoreCase); }
        Assert.Equal(before, await OverviewDrawerFingerprint(fixture));
    }
    [Fact]
    public async Task Drawer_ack_alone_creates_current_overview_history_and_latest_timestamp()
    {
        await using var fixture = await Fixture.CreateAsync(); await QueueOverviewDrawer(fixture);
        var store = new SqliteTableSessionCommandStore(fixture.Path); var now = DateTimeOffset.UtcNow;
        var lease = Assert.IsType<ManualDrawerAuditLease>(await store.ClaimManualDrawerAuditAsync("BRANCH-01", "worker", now, TimeSpan.FromMinutes(1)));
        Assert.True(await store.ConfirmManualDrawerAuditAsync(lease, now));
        var response = await fixture.Call("GetDeliveryOverview", principal: LifecyclePrincipal());
        var snapshot = response.Body.GetProperty("snapshot");
        Assert.Equal("Current", snapshot.GetProperty("state").GetString());
        Assert.Equal(now, snapshot.GetProperty("lastConfirmedAt").GetDateTimeOffset());
        Assert.Equal(1, snapshot.GetProperty("drawerAudits").GetProperty("deliveredCount").GetInt64());
        var status = await store.ReadManualDrawerStatusAsync("BRANCH-01", "EMP-1", "DEV-1", "00000000-0000-4000-8000-000000000001", now);
        Assert.Equal("Pending", status!.Status); Assert.Equal(0, status.AttemptCount);
    }
    [Theory]
    [InlineData(false, "BRANCH-01", false)]
    [InlineData(true, "OTHER", false)]
    [InlineData(true, "BRANCH-01", true)]
    public async Task Drawer_sender_flag_requires_enabled_configuration_for_authenticated_branch(bool enabled, string branch, bool expected)
    {
        await using var fixture = await Fixture.CreateAsync();
        var context = new DefaultHttpContext();
        var result = await StoreLifecycleEndpoints.DeliveryOverviewAsync(LifecyclePrincipal(), new BranchOrderingRuntime(fixture.Path, TimeProvider.System),
            context, default, drawerAuditDelivery: Options.Create(new ManualDrawerAuditDeliveryOptions
            { Enabled = enabled, BranchId = branch, CentralOrigin = "https://private.invalid" }));
        var value = Assert.IsType<Ok<StoreLifecycleEndpoints.DeliveryOverviewResponse>>(result).Value!;
        Assert.Equal(expected, value.DrawerAuditDeliveryEnabled); Assert.Equal(3, value.SchemaVersion);
        Assert.NotNull(value.Snapshot.DrawerAudits); Assert.Equal("no-store", context.Response.Headers.CacheControl);
    }
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Delivery_overview_rejects_body_even_when_length_is_unknown(bool unknownLength)
    {
        await using var fixture = await Fixture.CreateAsync();
        var context = new DefaultHttpContext(); context.Request.ContentLength = unknownLength ? null : 2;
        context.Features.Set<Microsoft.AspNetCore.Http.Features.IHttpRequestBodyDetectionFeature>(new BodyDetection(true));
        var result = await StoreLifecycleEndpoints.DeliveryOverviewAsync(LifecyclePrincipal(), new BranchOrderingRuntime(fixture.Path, TimeProvider.System), context, default);
        Assert.Equal(400, Assert.IsAssignableFrom<IStatusCodeHttpResult>(result).StatusCode);
        Assert.Equal("no-store", context.Response.Headers.CacheControl);
    }
    [Fact]
    public async Task Missing_scoped_drawer_metadata_returns_unavailable_without_repair()
    {
        await using var fixture = await Fixture.CreateAsync(); await QueueOverviewDrawer(fixture);
        await fixture.Execute("DROP TRIGGER manual_drawer_delivery_no_delete; DELETE FROM manual_drawer_delivery;");
        var before = await OverviewDrawerFingerprint(fixture);
        var response = await fixture.Call("GetDeliveryOverview", principal: LifecyclePrincipal());
        Assert.Equal(503, response.Status); Assert.Equal("no-store", response.CacheControl);
        Assert.Equal(before, await OverviewDrawerFingerprint(fixture));
    }
}

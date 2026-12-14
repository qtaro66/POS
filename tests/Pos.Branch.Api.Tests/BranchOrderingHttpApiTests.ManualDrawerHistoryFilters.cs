using System.Text.Json;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    [Fact]
    public async Task Drawer_history_filter_echo_and_paging_are_owned_and_publication_specific()
    {
        var pins = new ReprintPins();
        await using var fixture = await Fixture.CreateAsync(pinValidator: pins, enableManualDrawerQueue: true);
        await ConfigureDrawer(fixture);
        for (var index = 0; index < 3; index++) { Assert.Equal(200, (await DrawerQueue(fixture, DrawerRequest())).Status); }
        fixture.ConfigureManualDrawerQueue("false");
        var counts = await DrawerCounts(fixture); var before = await PrintHistoryFingerprint(fixture);
        var first = await fixture.Call(DrawerHistory, query: "?publication=Pending&limit=1", principal: LifecyclePrincipal());
        Assert.Equal(200, first.Status); Assert.Equal("no-store", first.CacheControl);
        Assert.Equal(1, first.Body.GetProperty("schemaVersion").GetInt32());
        Assert.Equal("Pending", first.Body.GetProperty("publication").GetString());
        Assert.Single(first.Body.GetProperty("items").EnumerateArray());
        var cursor = Uri.EscapeDataString(first.Body.GetProperty("nextCursor").GetString()!);
        var next = await fixture.Call(DrawerHistory, query: "?publication=Pending&limit=1&cursor=" + cursor, principal: LifecyclePrincipal());
        Assert.Equal(200, next.Status);
        Assert.Equal(400, (await fixture.Call(DrawerHistory, query: "?publication=Delivered&limit=1&cursor=" + cursor, principal: LifecyclePrincipal())).Status);
        Assert.Equal(400, (await fixture.Call(DrawerHistory, query: "?limit=1&cursor=" + cursor, principal: LifecyclePrincipal())).Status);
        var delivered = await fixture.Call(DrawerHistory, query: "?publication=Delivered", principal: LifecyclePrincipal());
        Assert.Equal(200, delivered.Status); Assert.Equal("Delivered", delivered.Body.GetProperty("publication").GetString());
        Assert.Empty(delivered.Body.GetProperty("items").EnumerateArray());
        var all = await fixture.Call(DrawerHistory, principal: LifecyclePrincipal());
        Assert.Equal(JsonValueKind.Null, all.Body.GetProperty("publication").ValueKind);
        Assert.Equal(3, pins.Calls); Assert.Equal(counts, await DrawerCounts(fixture)); Assert.Equal(before, await PrintHistoryFingerprint(fixture));
    }

    [Fact]
    public async Task Drawer_history_delivered_filter_can_show_physical_unknown_without_sending_again()
    {
        await using var fixture = await Fixture.CreateAsync(enableManualDrawerQueue: true);
        await ConfigureDrawer(fixture); Assert.Equal(200, (await DrawerQueue(fixture, DrawerRequest())).Status);
        var store = new SqliteTableSessionCommandStore(fixture.Path); var now = DateTimeOffset.UtcNow;
        var physical = (await store.ClaimManualDrawerAsync("BRANCH-01", "fixture", now, TimeSpan.FromMinutes(1)))!;
        Assert.True(await store.BeginManualDrawerDispatchAsync(physical, now)); Assert.True(await store.CompleteManualDrawerAsync(physical, "Unknown", now));
        for (var index = 0; index < 3; index++)
        {
            var lease = (await store.ClaimManualDrawerAuditAsync("BRANCH-01", "publisher", now, TimeSpan.FromMinutes(1)))!;
            Assert.True(await store.ConfirmManualDrawerAuditAsync(lease, now));
        }
        var before = await PrintHistoryFingerprint(fixture);
        var result = await fixture.Call(DrawerHistory, query: "?publication=Delivered", principal: LifecyclePrincipal());
        Assert.Equal(200, result.Status);
        var item = Assert.Single(result.Body.GetProperty("items").EnumerateArray());
        Assert.Equal("Unknown", item.GetProperty("status").GetString());
        Assert.Equal(3, item.GetProperty("auditDelivery").GetProperty("deliveredCount").GetInt32());
        Assert.Empty((await fixture.Call(DrawerHistory, query: "?publication=Pending", principal: LifecyclePrincipal())).Body.GetProperty("items").EnumerateArray());
        Assert.Equal(before, await PrintHistoryFingerprint(fixture));
    }

    [Theory]
    [InlineData("?publication=")]
    [InlineData("?publication=pending")]
    [InlineData("?publication=All")]
    [InlineData("?publication=Leased")]
    [InlineData("?Publication=Pending")]
    [InlineData("?publication=Pending&publication=Delivered")]
    [InlineData("?publication=Pending&Publication=Pending")]
    public async Task Drawer_history_filter_rejects_noncanonical_or_duplicate_query_without_pin(string query)
    {
        var pins = new ReprintPins(); await using var fixture = await Fixture.CreateAsync(pinValidator: pins);
        var before = await PrintHistoryFingerprint(fixture);
        var result = await fixture.Call(DrawerHistory, query: query, principal: LifecyclePrincipal());
        Assert.Equal(400, result.Status); Assert.Equal("no-store", result.CacheControl);
        Assert.Equal("InvalidManualDrawerHistoryQuery", result.Body.GetProperty("error").GetString());
        Assert.Equal(0, pins.Calls); Assert.Equal(before, await PrintHistoryFingerprint(fixture));
    }

    [Theory]
    [InlineData("Pending")]
    [InlineData("Delivered")]
    public async Task Drawer_history_filtered_missing_delivery_is_unavailable_not_empty(string publication)
    {
        await using var fixture = await Fixture.CreateAsync(enableManualDrawerQueue: true, keepWalAlive: false);
        await ConfigureDrawer(fixture); Assert.Equal(200, (await DrawerQueue(fixture, DrawerRequest())).Status);
        await fixture.Execute("DROP TRIGGER manual_drawer_delivery_no_delete; DELETE FROM manual_drawer_delivery;");
        var before = await File.ReadAllBytesAsync(fixture.Path);
        var result = await fixture.Call(DrawerHistory, query: "?publication=" + publication, principal: LifecyclePrincipal());
        Assert.Equal(503, result.Status); Assert.Equal("no-store", result.CacheControl);
        Assert.Equal(before, await File.ReadAllBytesAsync(fixture.Path));
    }
}

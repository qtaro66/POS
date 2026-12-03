using System.Text.Json;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    [Fact]
    public async Task Drawer_history_outcome_query_echo_cursor_and_readonly_boundary_are_enforced()
    {
        var pins = new ReprintPins();
        await using var fixture = await Fixture.CreateAsync(pinValidator: pins, enableManualDrawerQueue: true);
        await ConfigureDrawer(fixture);
        for (var index = 0; index < 3; index++) { Assert.Equal(200, (await DrawerQueue(fixture, DrawerRequest())).Status); }
        fixture.ConfigureManualDrawerQueue("false");
        var before = await PrintHistoryFingerprint(fixture);
        var first = await fixture.Call(DrawerHistory, query: "?status=Pending&publication=Pending&limit=1", principal: LifecyclePrincipal());
        Assert.Equal(200, first.Status); Assert.Equal("no-store", first.CacheControl);
        Assert.Equal("Pending", first.Body.GetProperty("status").GetString());
        Assert.Equal("Pending", Assert.Single(first.Body.GetProperty("items").EnumerateArray()).GetProperty("status").GetString());
        var cursor = Uri.EscapeDataString(first.Body.GetProperty("nextCursor").GetString()!);
        Assert.Equal(200, (await fixture.Call(DrawerHistory, query: "?status=Pending&publication=Pending&limit=1&cursor=" + cursor, principal: LifecyclePrincipal())).Status);
        foreach (var query in new[] { "?publication=Pending&limit=1", "?status=Unknown&publication=Pending&limit=1", "?status=Pending&limit=1" })
        { Assert.Equal(400, (await fixture.Call(DrawerHistory, query: query + "&cursor=" + cursor, principal: LifecyclePrincipal())).Status); }
        foreach (var status in new[] { "Dispatching", "Dispatched", "Failed", "Unknown" })
        {
            var empty = await fixture.Call(DrawerHistory, query: "?status=" + status, principal: LifecyclePrincipal());
            Assert.Equal(200, empty.Status); Assert.Equal(status, empty.Body.GetProperty("status").GetString());
            Assert.Empty(empty.Body.GetProperty("items").EnumerateArray());
        }
        Assert.Equal(JsonValueKind.Null, (await fixture.Call(DrawerHistory, principal: LifecyclePrincipal())).Body.GetProperty("status").ValueKind);
        Assert.Equal(3, pins.Calls); Assert.Equal(before, await PrintHistoryFingerprint(fixture));
    }

    [Theory]
    [InlineData("?status=")]
    [InlineData("?status=unknown")]
    [InlineData("?status=All")]
    [InlineData("?status=Delivered")]
    [InlineData("?Status=Unknown")]
    [InlineData("?status=Pending&status=Unknown")]
    [InlineData("?status=Pending&Status=Pending")]
    public async Task Drawer_history_outcome_rejects_invalid_query_without_pin_or_changes(string query)
    {
        var pins = new ReprintPins(); await using var fixture = await Fixture.CreateAsync(pinValidator: pins);
        var before = await PrintHistoryFingerprint(fixture);
        var response = await fixture.Call(DrawerHistory, query: query, principal: LifecyclePrincipal());
        Assert.Equal(400, response.Status); Assert.Equal("no-store", response.CacheControl);
        Assert.Equal("InvalidManualDrawerHistoryQuery", response.Body.GetProperty("error").GetString());
        Assert.Equal(0, pins.Calls); Assert.Equal(before, await PrintHistoryFingerprint(fixture));
    }
}

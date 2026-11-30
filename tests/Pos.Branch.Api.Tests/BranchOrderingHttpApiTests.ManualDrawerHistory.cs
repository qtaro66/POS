using System.Security.Claims;
using Pos.Branch.Api.Security;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private const string DrawerHistory = "GetManualDrawerHistory";

    [Fact]
    public async Task Drawer_history_pages_have_no_duplicates_and_cursor_cannot_change_scope_or_limit()
    {
        await using var fixture = await Fixture.CreateAsync(enableManualDrawerQueue: true);
        await ConfigureDrawer(fixture);
        for (var index = 0; index < 3; index++) { Assert.Equal(200, (await DrawerQueue(fixture, DrawerRequest())).Status); }
        var first = await fixture.Call(DrawerHistory, query: "?limit=1", principal: LifecyclePrincipal());
        Assert.Equal(200, first.Status); Assert.Single(first.Body.GetProperty("items").EnumerateArray());
        var cursor = Uri.EscapeDataString(first.Body.GetProperty("nextCursor").GetString()!);
        var second = await fixture.Call(DrawerHistory, query: "?limit=1&cursor=" + cursor, principal: LifecyclePrincipal());
        Assert.Equal(200, second.Status);
        Assert.NotEqual(first.Body.GetProperty("items")[0].GetProperty("receipt").GetProperty("requestId").GetString(),
            second.Body.GetProperty("items")[0].GetProperty("receipt").GetProperty("requestId").GetString());
        Assert.Equal(400, (await fixture.Call(DrawerHistory, query: "?limit=2&cursor=" + cursor, principal: LifecyclePrincipal())).Status);
        var principal = LifecyclePrincipal(); var identity = (ClaimsIdentity)principal.Identity!;
        identity.RemoveClaim(identity.FindFirst(BranchPosClaimTypes.EmployeeId)!);
        identity.AddClaim(new(BranchPosClaimTypes.EmployeeId, "OTHER"));
        Assert.Equal(400, (await fixture.Call(DrawerHistory, query: "?limit=1&cursor=" + cursor, principal: principal)).Status);
    }

    [Fact]
    public async Task Drawer_history_is_scoped_readonly_without_pin_and_survives_disabled_queue()
    {
        var pins = new ReprintPins();
        await using var fixture = await Fixture.CreateAsync(pinValidator: pins, enableManualDrawerQueue: true);
        await ConfigureDrawer(fixture);
        var request = DrawerRequest();
        Assert.Equal(200, (await DrawerQueue(fixture, request)).Status);
        fixture.ConfigureManualDrawerQueue("false");
        var before = await PrintHistoryFingerprint(fixture); var counts = await DrawerCounts(fixture);
        var result = await fixture.Call(DrawerHistory, principal: LifecyclePrincipal());
        Assert.Equal(200, result.Status); Assert.Equal("no-store", result.CacheControl);
        Assert.Equal(1, result.Body.GetProperty("schemaVersion").GetInt32());
        var item = Assert.Single(result.Body.GetProperty("items").EnumerateArray());
        Assert.Equal(request.CommandRequestId, item.GetProperty("receipt").GetProperty("requestId").GetString());
        Assert.Equal("Pending", item.GetProperty("status").GetString());
        Assert.Equal(0, item.GetProperty("attemptCount").GetInt32());
        Assert.Equal("Pending", Assert.Single(item.GetProperty("transitions").EnumerateArray()).GetProperty("status").GetString());
        foreach (var field in new[] { "pin", "host", "port", "printer", "pulse", "leaseToken", "workerId", "credential", "approverEmployeeId" })
        { Assert.DoesNotContain("\"" + field + "\"", result.Body.GetRawText(), StringComparison.OrdinalIgnoreCase); }
        foreach (var claim in new[] { BranchPosClaimTypes.EmployeeId, BranchPosClaimTypes.DeviceId, BranchPosClaimTypes.BranchId })
        {
            var principal = LifecyclePrincipal(); var identity = (ClaimsIdentity)principal.Identity!;
            identity.RemoveClaim(identity.FindFirst(claim)!); identity.AddClaim(new(claim, "OTHER"));
            var hidden = await fixture.Call(DrawerHistory, principal: principal);
            Assert.Equal(200, hidden.Status); Assert.Empty(hidden.Body.GetProperty("items").EnumerateArray());
        }
        foreach (var role in new[] { "Mobile", "Kitchen", "Stock" })
        { Assert.Equal(403, (await fixture.Call(DrawerHistory, principal: LifecyclePrincipal(role))).Status); }
        Assert.Equal(1, pins.Calls); Assert.Equal(counts, await DrawerCounts(fixture));
        Assert.Equal(before, await PrintHistoryFingerprint(fixture));
    }

    [Theory]
    [InlineData("?limit=0")]
    [InlineData("?limit=51")]
    [InlineData("?limit=01")]
    [InlineData("?limit=%2B1")]
    [InlineData("?limit=1&limit=2")]
    [InlineData("?limit=1&Limit=2")]
    [InlineData("?Limit=1")]
    [InlineData("?cursor=")]
    [InlineData("?cursor=bad")]
    [InlineData("?cursor=a&cursor=b")]
    [InlineData("?pin=111111")]
    public async Task Drawer_history_rejects_noncanonical_duplicate_or_unknown_query_without_writes(string query)
    {
        var pins = new ReprintPins(); await using var fixture = await Fixture.CreateAsync(pinValidator: pins);
        var result = await fixture.Call(DrawerHistory, query: query, principal: LifecyclePrincipal());
        Assert.Equal(400, result.Status); Assert.Equal("no-store", result.CacheControl);
        Assert.Equal("InvalidManualDrawerHistoryQuery", result.Body.GetProperty("error").GetString());
        Assert.Equal(0, pins.Calls); Assert.Equal("0:0:0:0", await DrawerCounts(fixture));
    }

    [Fact]
    public async Task Drawer_history_rejects_body_and_oversized_cursor_and_fails_closed_on_corrupt_evidence()
    {
        var pins = new ReprintPins(); await using var fixture = await Fixture.CreateAsync(pinValidator: pins, enableManualDrawerQueue: true);
        await ConfigureDrawer(fixture); Assert.Equal(200, (await DrawerQueue(fixture, DrawerRequest())).Status);
        foreach (var unknown in new[] { false, true })
        { Assert.Equal(400, (await fixture.Call(DrawerHistory, body: new { pin = "ignored" }, unknownLength: unknown, principal: LifecyclePrincipal())).Status); }
        Assert.Equal(400, (await fixture.Call(DrawerHistory, query: "?cursor=" + new string('a', 2049), principal: LifecyclePrincipal())).Status);
        await fixture.Execute("DROP TRIGGER manual_drawer_requests_no_update; UPDATE manual_drawer_requests SET receipt_json=json_set(receipt_json,'$.DrawerEventId','CORRUPT');");
        var counts = await DrawerCounts(fixture);
        var result = await fixture.Call(DrawerHistory, principal: LifecyclePrincipal());
        Assert.Equal(503, result.Status); Assert.Equal("no-store", result.CacheControl);
        Assert.Equal(System.Text.Json.JsonValueKind.Undefined, result.Body.ValueKind);
        Assert.Equal(1, pins.Calls); Assert.Equal(counts, await DrawerCounts(fixture));
    }
}

using System.Security.Claims;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    [Fact]
    public async Task Fixture_database_images_keep_schema_changes_private_and_leave_the_template_intact()
    {
        await using var first = await Fixture.CreateAsync(); await using var second = await Fixture.CreateAsync();
        const string trigger = "SELECT COUNT(*) FROM sqlite_master WHERE type='trigger' AND name='draft_price_no_update';";
        Assert.Equal("1", await first.Scalar(trigger)); Assert.Equal("1", await second.Scalar(trigger));
        await first.Execute("DROP TRIGGER draft_price_no_update;");
        Assert.Equal("0", await first.Scalar(trigger)); Assert.Equal("1", await second.Scalar(trigger));
        await using var later = await Fixture.CreateAsync(); Assert.Equal("1", await later.Scalar(trigger));
        Assert.NotEqual(first.Path, second.Path); Assert.NotEqual(first.Path, later.Path);
    }
    [Fact]
    public async Task Repeated_endpoint_calls_read_fresh_fixture_services_and_isolated_databases()
    {
        await using var first = await Fixture.CreateAsync(); await using var second = await Fixture.CreateAsync();
        Assert.Equal(200, (await first.Call("ListActiveBranchTableSessions")).Status);
        Assert.Equal(200, (await second.Call("ListActiveBranchTableSessions")).Status);
        await first.Execute("UPDATE master_data_sellable_items SET resolved_price='210' WHERE master_data_version='OLD' AND sellable_item_id='ITEM-1';");
        Assert.Equal(200, (await first.Call("OpenBranchTable", Open("CACHE-OPEN", "SESSION-1", "A01"))).Status);
        Assert.Equal(200, (await second.Call("OpenBranchTable", Open("CACHE-OPEN", "SESSION-1", "A01"))).Status);
        var firstMenu = await first.Call("GetBranchSessionMenu", routeValue: "SESSION-1");
        var secondMenu = await second.Call("GetBranchSessionMenu", routeValue: "SESSION-1");
        Assert.Equal(210, firstMenu.Body.GetProperty("items")[0].GetProperty("unitPrice").GetDecimal());
        Assert.Equal(100, secondMenu.Body.GetProperty("items")[0].GetProperty("unitPrice").GetDecimal());
    }
    [Fact]
    public async Task Repeated_endpoint_calls_authenticate_each_request_instead_of_reusing_prior_results()
    {
        await using var fixture = await Fixture.CreateAsync();
        Assert.Equal(200, (await fixture.Call("GetCashHistory", principal: LifecyclePrincipal())).Status);
        Assert.Equal(403, (await fixture.Call("GetCashHistory", principal: LifecyclePrincipal("Mobile"))).Status);
        Assert.Equal(403, (await fixture.Call("GetCashHistory", principal: new ClaimsPrincipal())).Status);
        Assert.Equal(200, (await fixture.Call("GetCashHistory", principal: LifecyclePrincipal())).Status);
    }
}

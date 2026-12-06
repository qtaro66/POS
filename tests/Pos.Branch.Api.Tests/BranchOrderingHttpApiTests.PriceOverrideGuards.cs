using Pos.Contracts.Ordering;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    [Fact]
    public async Task Price_override_numeric_overflow_is_sanitized_and_leaves_projection_and_audit_unchanged()
    {
        await using var fixture = await Fixture.CreateAsync(); var command = (await PriceSetup(fixture)) with { NewUnitPrice = decimal.MaxValue };
        var result = await fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(command), principal: LifecyclePrincipal()); Assert.Equal(503, result.Status); Assert.Equal("PriceOverrideUnavailable", result.Body.GetProperty("errorCode").GetString());
        Assert.Equal("100", await fixture.Scalar("SELECT unit_price FROM order_lines LIMIT 1;")); Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM price_override_commands;")); Assert.Equal("1", await fixture.Scalar("SELECT version FROM table_sessions WHERE table_session_id='SESSION-1';"));
    }
    [Fact]
    public async Task Price_override_owner_get_checks_role_identity_id_and_query_before_reading_evidence()
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await PriceSetup(fixture);
        Assert.Equal(403, (await fixture.Call("GetBranchPriceOverride", commandRequestId: command.CommandRequestId, principal: LifecyclePrincipal("Mobile"))).Status);
        Assert.Equal(401, (await fixture.Call("GetBranchPriceOverride", commandRequestId: command.CommandRequestId, principal: new System.Security.Claims.ClaimsPrincipal())).Status);
        Assert.Equal(400, (await fixture.Call("GetBranchPriceOverride", commandRequestId: "bad", principal: LifecyclePrincipal())).Status);
        Assert.Equal(400, (await fixture.Call("GetBranchPriceOverride", commandRequestId: command.CommandRequestId, query: "?pin=not-sent", principal: LifecyclePrincipal())).Status);
        Assert.Equal(404, (await fixture.Call("GetBranchPriceOverride", commandRequestId: command.CommandRequestId, principal: LifecyclePrincipal())).Status);
    }
}

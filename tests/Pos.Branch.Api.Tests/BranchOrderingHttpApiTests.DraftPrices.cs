using System.Security.Claims;
using System.Text.Json;
using System.Text.Json.Nodes;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Contracts.Ordering;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private static async Task<BranchDraftPriceCommand> DraftPriceSetup(Fixture fixture)
    {
        Assert.Equal(200, (await fixture.Call("OpenBranchTable", Open("DRAFT-OPEN", "SESSION-1", "A01"))).Status);
        await PricePermission(fixture);
        return new(1, Guid.NewGuid().ToString("D"), "SESSION-1", 1, Guid.NewGuid().ToString("D"), "ITEM-1", null, 20, null);
    }
    private static string DraftPriceJson(BranchDraftPriceCommand command, string pin = "111111") => JsonSerializer.Serialize(new { command, pin }, JsonSerializerOptions.Web);
    private static JsonNode DraftPriceSubmit(string id, string authorization, int quantity = 3, string fulfillment = "Takeaway", string comment = "Changed after price approval")
    {
        var request = JsonSerializer.SerializeToNode(Submit(id))!;
        request["lines"] = new JsonArray(request["lines"]![0]!.DeepClone());
        var line = request["lines"]![0]!; line["quantity"] = quantity; line["fulfillmentType"] = fulfillment; line["comment"] = comment; line["priceAuthorizationId"] = authorization;
        return request;
    }

    [Fact]
    public async Task Draft_price_carries_approved_base_across_quantity_options_fulfillment_and_comment_and_consumes_atomically()
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await DraftPriceSetup(fixture);
        var approved = await fixture.Call("AuthorizeBranchDraftPrice", rawJson: DraftPriceJson(command), principal: LifecyclePrincipal());
        Assert.Equal(200, approved.Status); Assert.Equal("no-store", approved.CacheControl);
        Assert.Equal(100, approved.Body.GetProperty("masterUnitPrice").GetDecimal()); Assert.Equal(100, approved.Body.GetProperty("previousUnitPrice").GetDecimal());
        Assert.Equal("EMP-2", approved.Body.GetProperty("approverEmployeeId").GetString()); Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM order_lines;"));
        var submit = DraftPriceSubmit("DRAFT-SUBMIT", command.CommandRequestId);
        Assert.Equal(200, (await fixture.Call("SubmitBranchOrder", submit, principal: LifecyclePrincipal())).Status);
        Assert.Equal("20", await fixture.Scalar("SELECT unit_price FROM order_lines;")); Assert.Equal("100", await fixture.Scalar("SELECT master_unit_price FROM order_lines;"));
        Assert.Equal("3", await fixture.Scalar("SELECT active_quantity FROM order_lines;")); Assert.Equal("Takeaway", await fixture.Scalar("SELECT fulfillment_type FROM order_lines;"));
        Assert.Equal("Changed after price approval", await fixture.Scalar("SELECT comment FROM order_lines;")); Assert.Equal("10", await fixture.Scalar("SELECT unit_price FROM order_line_options;"));
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM draft_price_consumptions;"));
        Assert.Equal(200, (await fixture.Call("SubmitBranchOrder", submit, principal: LifecyclePrincipal())).Status);
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM order_batches;"));
        Assert.Equal(409, (await fixture.Call("SubmitBranchOrder", DraftPriceSubmit("DRAFT-REUSE", command.CommandRequestId), principal: LifecyclePrincipal())).Status);
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM order_lines;"));
        Assert.Equal(approved.Body.GetRawText(), (await fixture.Call("GetBranchDraftPrice", commandRequestId: command.CommandRequestId, principal: LifecyclePrincipal())).Body.GetRawText());
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM table_session_audit WHERE action='OverrideItemPrice';"));
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM draft_price_authorizations WHERE receipt_json LIKE '%111111%';"));
    }

    [Fact]
    public async Task Draft_price_replacements_require_fresh_pin_latest_head_and_keep_historical_owner_receipts()
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await DraftPriceSetup(fixture);
        var original = await fixture.Call("AuthorizeBranchDraftPrice", rawJson: DraftPriceJson(command), principal: LifecyclePrincipal()); Assert.Equal(200, original.Status);
        Assert.Equal(401, (await fixture.Call("AuthorizeBranchDraftPrice", rawJson: DraftPriceJson(command, "wrong"), principal: LifecyclePrincipal())).Status);
        Assert.Equal(original.Body.GetRawText(), (await fixture.Call("AuthorizeBranchDraftPrice", rawJson: DraftPriceJson(command, "222222"), principal: LifecyclePrincipal())).Body.GetRawText());
        var replacement = command with { CommandRequestId = Guid.NewGuid().ToString("D"), ExpectedVersion = 2, PreviousAuthorizationId = command.CommandRequestId, NewUnitPrice = 0, Reason = "Approved zero" };
        var replaced = await fixture.Call("AuthorizeBranchDraftPrice", rawJson: DraftPriceJson(replacement), principal: LifecyclePrincipal()); Assert.Equal(200, replaced.Status);
        Assert.Equal(20, replaced.Body.GetProperty("previousUnitPrice").GetDecimal());
        Assert.Equal(409, (await fixture.Call("AuthorizeBranchDraftPrice", rawJson: DraftPriceJson(replacement with { CommandRequestId = Guid.NewGuid().ToString("D"), ExpectedVersion = 3 }), principal: LifecyclePrincipal())).Status);
        Assert.Equal(409, (await fixture.Call("SubmitBranchOrder", DraftPriceSubmit("STALE-APPROVAL", command.CommandRequestId), principal: LifecyclePrincipal())).Status);
        var restored = await new SqliteTableSessionCommandStore(fixture.Path).ReadDraftPriceAsync("BRANCH-01", "DEV-1", "EMP-1", command.CommandRequestId);
        Assert.NotNull(restored); Assert.Equal(20, restored.EffectiveUnitPrice);
        Assert.Equal(200, (await fixture.Call("SubmitBranchOrder", DraftPriceSubmit("LATEST-APPROVAL", replacement.CommandRequestId, 2, "DineIn", "New note"), principal: LifecyclePrincipal())).Status);
        Assert.Equal("0", await fixture.Scalar("SELECT unit_price FROM order_lines;")); Assert.Equal("100", await fixture.Scalar("SELECT master_unit_price FROM order_lines;"));
        Assert.Equal(409, (await fixture.Call("AuthorizeBranchDraftPrice", rawJson: DraftPriceJson(replacement with { CommandRequestId = Guid.NewGuid().ToString("D"), ExpectedVersion = 3, PreviousAuthorizationId = replacement.CommandRequestId }), principal: LifecyclePrincipal())).Status);
    }

    [Fact]
    public async Task Draft_price_is_pc_only_owner_scoped_and_never_accepts_an_unapproved_client_price()
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await DraftPriceSetup(fixture);
        Assert.Equal(403, (await fixture.Call("AuthorizeBranchDraftPrice", rawJson: DraftPriceJson(command), principal: LifecyclePrincipal("Mobile"))).Status);
        Assert.Equal(400, (await fixture.Call("AuthorizeBranchDraftPrice", rawJson: DraftPriceJson(command), principal: LifecyclePrincipal(), https: false)).Status);
        Assert.Equal(401, (await fixture.Call("AuthorizeBranchDraftPrice", rawJson: DraftPriceJson(command), principal: new ClaimsPrincipal())).Status);
        Assert.Equal(200, (await fixture.Call("AuthorizeBranchDraftPrice", rawJson: DraftPriceJson(command), principal: LifecyclePrincipal())).Status);
        Assert.Equal(403, (await fixture.Call("SubmitBranchOrder", DraftPriceSubmit("MOBILE-PRICE", command.CommandRequestId), principal: LifecyclePrincipal("Mobile"))).Status);
        var other = LifecyclePrincipal(); var otherIdentity = (ClaimsIdentity)other.Identity!;
        otherIdentity.RemoveClaim(otherIdentity.FindFirst("pos_employee_id")!); otherIdentity.AddClaim(new Claim("pos_employee_id", "EMP-3"));
        Assert.Equal(404, (await fixture.Call("GetBranchDraftPrice", commandRequestId: command.CommandRequestId, principal: other)).Status);
        var forged = DraftPriceSubmit("FORGED", command.CommandRequestId); forged["lines"]![0]!["unitPrice"] = 1;
        Assert.Equal(400, (await fixture.Call("SubmitBranchOrder", forged, principal: LifecyclePrincipal())).Status);
        Assert.Equal(409, (await fixture.Call("SubmitBranchOrder", DraftPriceSubmit("MISSING", Guid.NewGuid().ToString("D")), principal: LifecyclePrincipal())).Status);
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM order_batches;"));
        await PricePermission(fixture, 3, false);
        Assert.Equal(403, (await fixture.Call("AuthorizeBranchDraftPrice", rawJson: DraftPriceJson(command), principal: LifecyclePrincipal())).Status);
        Assert.Equal(200, (await fixture.Call("GetBranchDraftPrice", commandRequestId: command.CommandRequestId, principal: LifecyclePrincipal())).Status);
    }
}

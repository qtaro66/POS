using System.Security.Claims;
using Pos.Branch.Api.Security;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Contracts.Ordering;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private static async Task<BranchDraftPriceCommand[]> DraftHeadSetup(Fixture fixture, int count = 3)
    {
        var first = await DraftPriceSetup(fixture); var commands = new List<BranchDraftPriceCommand>();
        for (var index = 0; index < count; index++)
        {
            var command = first with { CommandRequestId = Guid.NewGuid().ToString("D"), ExpectedVersion = index + 1, PreviousAuthorizationId = index == 0 ? null : commands[^1].CommandRequestId, NewUnitPrice = 20 + index * 5, Reason = $"Approval {index + 1}" };
            Assert.Equal(200, (await fixture.Call("AuthorizeBranchDraftPrice", rawJson: DraftPriceJson(command), principal: LifecyclePrincipal())).Status); commands.Add(command);
        }
        return commands.ToArray();
    }
    [Fact]
    public async Task Draft_head_returns_latest_validated_owner_chain_without_writing_or_requiring_another_pin()
    {
        await using var fixture = await Fixture.CreateAsync(); var commands = await DraftHeadSetup(fixture); var head = commands[^1];
        var before = await fixture.Scalar("SELECT (SELECT COUNT(*) FROM command_receipts)||':'||(SELECT COUNT(*) FROM cloud_sync_outbox)||':'||(SELECT version FROM table_sessions)||':'||(SELECT COUNT(*) FROM draft_price_consumptions);");
        await PricePermission(fixture, 3, false);
        var result = await fixture.Call("GetBranchDraftPriceHead", routeValue: head.TableSessionId, draftLineId: head.DraftLineId, principal: LifecyclePrincipal());
        Assert.Equal(200, result.Status); Assert.Equal("no-store", result.CacheControl); Assert.Equal(head.CommandRequestId, result.Body.GetProperty("receipt").GetProperty("command").GetProperty("commandRequestId").GetString());
        Assert.Equal(30, result.Body.GetProperty("receipt").GetProperty("effectiveUnitPrice").GetDecimal()); Assert.Equal(25, result.Body.GetProperty("receipt").GetProperty("previousUnitPrice").GetDecimal()); Assert.Equal(100, result.Body.GetProperty("receipt").GetProperty("masterUnitPrice").GetDecimal());
        Assert.Equal("Ordering", result.Body.GetProperty("sessionStatus").GetString()); Assert.Equal(4, result.Body.GetProperty("tableVersion").GetInt64()); Assert.Equal(System.Text.Json.JsonValueKind.Null, result.Body.GetProperty("consumption").ValueKind);
        Assert.Equal(before, await fixture.Scalar("SELECT (SELECT COUNT(*) FROM command_receipts)||':'||(SELECT COUNT(*) FROM cloud_sync_outbox)||':'||(SELECT version FROM table_sessions)||':'||(SELECT COUNT(*) FROM draft_price_consumptions);"));
        var restored = await new SqliteTableSessionCommandStore(fixture.Path).ReadDraftPriceHeadAsync("BRANCH-01", "DEV-1", "EMP-1", head.TableSessionId, head.DraftLineId, DateTimeOffset.UtcNow); Assert.NotNull(restored); Assert.Equal(head, restored.Receipt.Command);
        Assert.DoesNotContain("111111", result.Body.GetRawText(), StringComparison.Ordinal);
    }
    [Fact]
    public async Task Draft_head_reports_consumption_after_accepted_price_changes_without_reusing_or_repricing_it()
    {
        await using var fixture = await Fixture.CreateAsync(); var command = (await DraftHeadSetup(fixture, 1))[0];
        Assert.Equal(200, (await fixture.Call("SubmitBranchOrder", DraftPriceSubmit("HEAD-CONSUMED", command.CommandRequestId), principal: LifecyclePrincipal())).Status);
        var line = (await fixture.Scalar("SELECT order_line_id FROM order_lines;"))!;
        var change = new BranchPriceOverrideCommand(1, Guid.NewGuid().ToString("D"), "SESSION-1", 2, line, 40, null);
        Assert.Equal(200, (await fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(change), principal: LifecyclePrincipal())).Status);
        await fixture.Execute("UPDATE table_sessions SET status='Closed' WHERE table_session_id='SESSION-1';");
        var result = await fixture.Call("GetBranchDraftPriceHead", routeValue: command.TableSessionId, draftLineId: command.DraftLineId, principal: LifecyclePrincipal());
        Assert.Equal(200, result.Status); Assert.Equal("HEAD-CONSUMED", result.Body.GetProperty("consumption").GetProperty("orderRequestId").GetString()); Assert.Equal(line, result.Body.GetProperty("consumption").GetProperty("orderLineId").GetString());
        Assert.Equal(20, result.Body.GetProperty("receipt").GetProperty("effectiveUnitPrice").GetDecimal()); Assert.Equal("Closed", result.Body.GetProperty("sessionStatus").GetString()); Assert.Equal("40", await fixture.Scalar("SELECT unit_price FROM order_lines;")); Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM draft_price_consumptions;"));
    }
    [Theory]
    [InlineData("employee")]
    [InlineData("device")]
    [InlineData("branch")]
    [InlineData("session")]
    [InlineData("line")]
    public async Task Draft_head_filters_foreign_owner_or_slot_before_parsing_corrupt_evidence(string changed)
    {
        await using var fixture = await Fixture.CreateAsync(); var command = (await DraftHeadSetup(fixture, 1))[0];
        await fixture.Execute("DROP TRIGGER draft_price_no_update; UPDATE draft_price_authorizations SET receipt_sha256='bad';");
        var principal = LifecyclePrincipal(); var identity = (ClaimsIdentity)principal.Identity!;
        if (changed is "employee" or "device" or "branch") { var type = changed == "employee" ? BranchPosClaimTypes.EmployeeId : changed == "device" ? BranchPosClaimTypes.DeviceId : BranchPosClaimTypes.BranchId; identity.RemoveClaim(identity.FindFirst(type)!); identity.AddClaim(new(type, "OTHER")); }
        var result = await fixture.Call("GetBranchDraftPriceHead", routeValue: changed == "session" ? "OTHER" : command.TableSessionId, draftLineId: changed == "line" ? Guid.NewGuid().ToString("D") : command.DraftLineId, principal: principal);
        Assert.Equal(404, result.Status);
        Assert.Equal(503, (await fixture.Call("GetBranchDraftPriceHead", routeValue: command.TableSessionId, draftLineId: command.DraftLineId, principal: LifecyclePrincipal())).Status);
    }
    [Theory]
    [InlineData("hash")]
    [InlineData("ancestor")]
    [InlineData("cycle")]
    [InlineData("missing-parent")]
    [InlineData("audit")]
    [InlineData("catalog")]
    [InlineData("version")]
    public async Task Draft_head_rejects_corrupt_chain_provenance_or_session_without_repair(string fault)
    {
        await using var fixture = await Fixture.CreateAsync(); var commands = await DraftHeadSetup(fixture); var head = commands[^1];
        if (fault is "hash" or "ancestor") await fixture.Execute($"DROP TRIGGER draft_price_no_update; UPDATE draft_price_authorizations SET receipt_sha256='bad' WHERE request_id='{commands[fault == "hash" ? 2 : 0].CommandRequestId}';");
        if (fault == "cycle") await fixture.Execute($"DROP TRIGGER draft_price_no_update; UPDATE draft_price_authorizations SET previous_authorization_id='{head.CommandRequestId}' WHERE request_id='{commands[0].CommandRequestId}';");
        if (fault == "missing-parent") await fixture.Execute($"DROP TRIGGER draft_price_no_update; UPDATE draft_price_authorizations SET previous_authorization_id='{Guid.NewGuid():D}' WHERE request_id='{head.CommandRequestId}';");
        if (fault == "audit") await fixture.Execute($"DELETE FROM table_session_audit WHERE request_id='{commands[0].CommandRequestId}';");
        if (fault == "catalog") await fixture.Execute("UPDATE master_data_sellable_items SET resolved_price='101' WHERE master_data_version='OLD' AND sellable_item_id='ITEM-1';");
        if (fault == "version") await fixture.Execute("UPDATE table_sessions SET version=1;");
        Assert.Equal(503, (await fixture.Call("GetBranchDraftPriceHead", routeValue: head.TableSessionId, draftLineId: head.DraftLineId, principal: LifecyclePrincipal())).Status);
        Assert.Equal("3", await fixture.Scalar("SELECT COUNT(*) FROM draft_price_authorizations;")); Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM draft_price_consumptions;"));
    }
    [Fact]
    public async Task Draft_head_rejects_unproven_consumption_and_does_not_mark_it_available()
    {
        await using var fixture = await Fixture.CreateAsync(); var command = (await DraftHeadSetup(fixture, 1))[0];
        Assert.Equal(200, (await fixture.Call("SubmitBranchOrder", DraftPriceSubmit("HEAD-ORDER", command.CommandRequestId), principal: LifecyclePrincipal())).Status);
        await fixture.Execute("DROP TRIGGER draft_price_consumption_no_update; UPDATE draft_price_consumptions SET order_request_id='WRONG';");
        Assert.Equal(503, (await fixture.Call("GetBranchDraftPriceHead", routeValue: command.TableSessionId, draftLineId: command.DraftLineId, principal: LifecyclePrincipal())).Status);
        Assert.Equal("WRONG", await fixture.Scalar("SELECT order_request_id FROM draft_price_consumptions;")); Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM order_lines;"));
    }
    [Fact]
    public async Task Draft_head_requires_pc_identity_https_canonical_ids_and_no_query()
    {
        await using var fixture = await Fixture.CreateAsync(); var command = (await DraftHeadSetup(fixture, 1))[0];
        Assert.Equal(401, (await fixture.Call("GetBranchDraftPriceHead", routeValue: command.TableSessionId, draftLineId: command.DraftLineId, principal: new ClaimsPrincipal())).Status);
        Assert.Equal(403, (await fixture.Call("GetBranchDraftPriceHead", routeValue: command.TableSessionId, draftLineId: command.DraftLineId, principal: LifecyclePrincipal("Mobile"))).Status);
        Assert.Equal(400, (await fixture.Call("GetBranchDraftPriceHead", routeValue: command.TableSessionId, draftLineId: command.DraftLineId, principal: LifecyclePrincipal(), https: false)).Status);
        Assert.Equal(400, (await fixture.Call("GetBranchDraftPriceHead", routeValue: command.TableSessionId, draftLineId: "bad", principal: LifecyclePrincipal())).Status);
        Assert.Equal(400, (await fixture.Call("GetBranchDraftPriceHead", routeValue: command.TableSessionId, draftLineId: command.DraftLineId, principal: LifecyclePrincipal(), query: "?pin=not-sent")).Status);
    }
}

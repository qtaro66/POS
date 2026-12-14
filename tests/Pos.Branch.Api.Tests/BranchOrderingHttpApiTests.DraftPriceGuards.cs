using System.Security.Claims;
using System.Text.Json.Nodes;
using Pos.Branch.Api.Security;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    [Theory]
    [InlineData("PaymentPending")]
    [InlineData("PaymentInProgress")]
    [InlineData("PartiallyPaid")]
    [InlineData("Completed")]
    [InlineData("Closed")]
    [InlineData("Cancelled")]
    public async Task Draft_price_approval_and_submission_fail_closed_after_ordering(string status)
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await DraftPriceSetup(fixture);
        Assert.Equal(200, (await fixture.Call("AuthorizeBranchDraftPrice", rawJson: DraftPriceJson(command), principal: LifecyclePrincipal())).Status);
        await fixture.Execute($"UPDATE table_sessions SET status='{status}' WHERE table_session_id='SESSION-1';");
        Assert.Equal(409, (await fixture.Call("AuthorizeBranchDraftPrice", rawJson: DraftPriceJson(command with { CommandRequestId = Guid.NewGuid().ToString("D"), PreviousAuthorizationId = command.CommandRequestId, ExpectedVersion = 2 }), principal: LifecyclePrincipal())).Status);
        Assert.Equal(409, (await fixture.Call("SubmitBranchOrder", DraftPriceSubmit("LOCKED-PRICE", command.CommandRequestId), principal: LifecyclePrincipal())).Status);
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM order_batches;")); Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM draft_price_consumptions;"));
        Assert.Equal(200, (await fixture.Call("GetBranchDraftPrice", commandRequestId: command.CommandRequestId, principal: LifecyclePrincipal())).Status);
    }

    [Theory]
    [InlineData("employee")]
    [InlineData("device")]
    [InlineData("session")]
    [InlineData("item")]
    public async Task Draft_price_cannot_change_owner_session_or_sellable_item(string changed)
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await DraftPriceSetup(fixture);
        Assert.Equal(200, (await fixture.Call("AuthorizeBranchDraftPrice", rawJson: DraftPriceJson(command), principal: LifecyclePrincipal())).Status);
        var submit = DraftPriceSubmit("FOREIGN-PRICE", command.CommandRequestId); var principal = LifecyclePrincipal(); var identity = (ClaimsIdentity)principal.Identity!;
        if (changed is "employee" or "device")
        {
            var type = changed == "employee" ? BranchPosClaimTypes.EmployeeId : BranchPosClaimTypes.DeviceId;
            identity.RemoveClaim(identity.FindFirst(type)!); identity.AddClaim(new(type, "OTHER"));
            submit["context"]![changed == "employee" ? "employeeId" : "deviceId"] = "OTHER";
        }
        if (changed == "session")
        {
            Assert.Equal(200, (await fixture.Call("OpenBranchTable", Open("OTHER-OPEN", "SESSION-2", "A02"))).Status);
            submit["context"]!["tableSessionId"] = "SESSION-2";
        }
        if (changed == "item")
        {
            await fixture.Execute("INSERT INTO master_data_sellable_items SELECT branch_id,master_data_version,'OTHER-ITEM',item_kind,display_name,resolved_price,central_active,branch_catalog_enabled,production_station_id FROM master_data_sellable_items WHERE sellable_item_id='ITEM-1';");
            submit["lines"]![0]!["sellableItemId"] = "OTHER-ITEM"; submit["lines"]![0]!["options"] = new JsonArray();
        }
        Assert.Equal(409, (await fixture.Call("SubmitBranchOrder", submit, principal: principal)).Status);
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM order_batches;")); Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM draft_price_consumptions;"));
    }

    [Theory]
    [InlineData("negative")]
    [InlineData("id")]
    [InlineData("draft-id")]
    [InlineData("version")]
    [InlineData("reason")]
    [InlineData("unknown")]
    [InlineData("duplicate")]
    public async Task Draft_price_http_contract_is_exact_bounded_and_canonical(string fault)
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await DraftPriceSetup(fixture); var root = JsonNode.Parse(DraftPriceJson(command))!;
        if (fault == "negative") root["command"]!["newUnitPrice"] = -1;
        if (fault == "id") root["command"]!["commandRequestId"] = "BAD";
        if (fault == "draft-id") root["command"]!["draftLineId"] = "BAD";
        if (fault == "version") root["command"]!["expectedVersion"] = 0;
        if (fault == "reason") root["command"]!["reason"] = "unsafe\nreason";
        if (fault == "unknown") root["command"]!["approverEmployeeId"] = "FAKE";
        var json = root.ToJsonString(); if (fault == "duplicate") json = json.Replace("\"schemaVersion\":1", "\"schemaVersion\":1,\"schemaVersion\":1", StringComparison.Ordinal);
        Assert.Equal(400, (await fixture.Call("AuthorizeBranchDraftPrice", rawJson: json, principal: LifecyclePrincipal())).Status);
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM draft_price_authorizations;")); Assert.Equal("1", await fixture.Scalar("SELECT version FROM table_sessions;"));
    }

    [Fact]
    public async Task Draft_price_latest_permission_is_checked_after_pin_and_at_transaction_end()
    {
        var pins = new PricePausedPins(); await using var fixture = await Fixture.CreateAsync(pinValidator: pins); var command = await DraftPriceSetup(fixture);
        var pending = fixture.Call("AuthorizeBranchDraftPrice", rawJson: DraftPriceJson(command), principal: LifecyclePrincipal());
        await pins.Started.Task.WaitAsync(TimeSpan.FromSeconds(10)); await PricePermission(fixture, 3, false); pins.Release.SetResult(); Assert.Equal(403, (await pending).Status);
        var checks = 0; var store = new SqliteTableSessionCommandStore(fixture.Path);
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() => store.AuthorizeDraftPriceAsync("BRANCH-01", "DEV-1", "EMP-1", "EMP-2", command, DateTimeOffset.UtcNow, () => ++checks < 2));
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM draft_price_authorizations;")); Assert.Equal("1", await fixture.Scalar("SELECT version FROM table_sessions;"));
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM table_session_audit WHERE action='OverrideItemPrice';"));
    }

    [Theory]
    [InlineData("hash")]
    [InlineData("audit")]
    [InlineData("cloud")]
    [InlineData("receipt")]
    public async Task Draft_price_corruption_blocks_owner_recovery_and_consumption_but_remains_private(string fault)
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await DraftPriceSetup(fixture);
        Assert.Equal(200, (await fixture.Call("AuthorizeBranchDraftPrice", rawJson: DraftPriceJson(command), principal: LifecyclePrincipal())).Status);
        if (fault == "hash") await fixture.Execute("DROP TRIGGER draft_price_no_update; UPDATE draft_price_authorizations SET receipt_sha256='CORRUPT';");
        else if (fault == "audit") await fixture.Execute("DELETE FROM table_session_audit WHERE action='OverrideItemPrice';");
        else if (fault == "cloud") await fixture.Execute("DELETE FROM cloud_sync_outbox WHERE action='OverrideItemPrice';");
        else await fixture.Execute($"DELETE FROM command_receipts WHERE request_id='{command.CommandRequestId}';");
        var other = LifecyclePrincipal(); var identity = (ClaimsIdentity)other.Identity!; identity.RemoveClaim(identity.FindFirst(BranchPosClaimTypes.EmployeeId)!); identity.AddClaim(new(BranchPosClaimTypes.EmployeeId, "OTHER"));
        Assert.Equal(404, (await fixture.Call("GetBranchDraftPrice", commandRequestId: command.CommandRequestId, principal: other)).Status);
        Assert.Equal(503, (await fixture.Call("GetBranchDraftPrice", commandRequestId: command.CommandRequestId, principal: LifecyclePrincipal())).Status);
        Assert.Equal(503, (await fixture.Call("SubmitBranchOrder", DraftPriceSubmit("CORRUPT-PRICE", command.CommandRequestId), principal: LifecyclePrincipal())).Status);
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM draft_price_consumptions;")); Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM order_batches;"));
    }

    [Fact]
    public async Task Draft_price_consumption_fault_rolls_back_all_order_print_cloud_and_consumption_writes()
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await DraftPriceSetup(fixture);
        Assert.Equal(200, (await fixture.Call("AuthorizeBranchDraftPrice", rawJson: DraftPriceJson(command), principal: LifecyclePrincipal())).Status);
        await fixture.Execute("CREATE TRIGGER fail_draft_consume BEFORE INSERT ON draft_price_consumptions BEGIN SELECT RAISE(ABORT,'Synthetic fault'); END;");
        var submit = DraftPriceSubmit("RETRY-CONSUME", command.CommandRequestId);
        Assert.Equal(503, (await fixture.Call("SubmitBranchOrder", submit, principal: LifecyclePrincipal())).Status);
        foreach (var table in new[] { "order_batches", "order_lines", "order_line_options", "draft_price_consumptions", "production_order_snapshots", "print_jobs" }) Assert.Equal("0", await fixture.Scalar($"SELECT COUNT(*) FROM {table};"));
        Assert.Equal("2", await fixture.Scalar("SELECT version FROM table_sessions;"));
        await fixture.Execute("DROP TRIGGER fail_draft_consume;");
        Assert.Equal(200, (await fixture.Call("SubmitBranchOrder", submit, principal: LifecyclePrincipal())).Status);
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM draft_price_consumptions;"));
    }

    [Fact]
    public async Task Draft_price_request_namespace_cannot_be_used_as_an_order_and_grant_cannot_be_duplicated_in_a_batch()
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await DraftPriceSetup(fixture);
        Assert.Equal(200, (await fixture.Call("AuthorizeBranchDraftPrice", rawJson: DraftPriceJson(command), principal: LifecyclePrincipal())).Status);
        Assert.Equal(409, (await fixture.Call("SubmitBranchOrder", DraftPriceSubmit(command.CommandRequestId, command.CommandRequestId), principal: LifecyclePrincipal())).Status);
        var duplicate = DraftPriceSubmit("DOUBLE-PRICE", command.CommandRequestId); ((JsonArray)duplicate["lines"]!).Add(duplicate["lines"]![0]!.DeepClone());
        Assert.Equal(400, (await fixture.Call("SubmitBranchOrder", duplicate, principal: LifecyclePrincipal())).Status);
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM order_batches;"));
    }

    [Fact]
    public async Task Draft_price_schema48_upgrade_is_additive_idempotent_and_does_not_reprice_existing_lines()
    {
        await using var fixture = await Fixture.CreateAsync(keepWalAlive: false); await DraftPriceSetup(fixture);
        Assert.Equal(200, (await fixture.Call("SubmitBranchOrder", Submit("BEFORE-DRAFT-UPGRADE"))).Status);
        await fixture.Execute("DROP TABLE draft_price_authorizations; DROP TABLE draft_price_consumptions; PRAGMA user_version=48;");
        Assert.False(SqliteBranchOrderingReadinessProbe.IsReady(fixture.Path));
        var store = new SqliteTableSessionCommandStore(fixture.Path); await store.InitializeAsync(); await store.InitializeAsync();
        Assert.Equal("50", await fixture.Scalar("PRAGMA user_version;")); Assert.True(SqliteBranchOrderingReadinessProbe.IsReady(fixture.Path));
        Assert.Equal("2", await fixture.Scalar("SELECT COUNT(*) FROM order_lines WHERE unit_price='100' AND master_unit_price='100';"));
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM draft_price_authorizations;"));
    }
}

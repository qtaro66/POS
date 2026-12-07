using System.Text.Json;
using System.Text.Json.Nodes;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    [Fact]
    public async Task Draft_price_preserves_master_through_accepted_override_payment_cash_and_readonly_history()
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await DraftPriceSetup(fixture);
        var approved = await fixture.Call("AuthorizeBranchDraftPrice", rawJson: DraftPriceJson(command), principal: LifecyclePrincipal()); Assert.Equal(200, approved.Status);
        Assert.Equal(200, (await fixture.Call("SubmitBranchOrder", DraftPriceSubmit("DRAFT-CASH-ORDER", command.CommandRequestId), principal: LifecyclePrincipal())).Status);
        var line = (await fixture.Scalar("SELECT order_line_id FROM order_lines;"))!;
        var changed = new Pos.Contracts.Ordering.BranchPriceOverrideCommand(1, Guid.NewGuid().ToString("D"), "SESSION-1", 2, line, 40, "New accepted price");
        var overridden = await fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(changed), principal: LifecyclePrincipal()); Assert.Equal(200, overridden.Status);
        Assert.Equal(100, overridden.Body.GetProperty("masterUnitPrice").GetDecimal()); Assert.Equal(20, overridden.Body.GetProperty("previousUnitPrice").GetDecimal());
        Assert.Equal(200, (await fixture.Call("RequestBranchTablePayment", new { schemaVersion = 1, context = Context("DRAFT-PAY", "SESSION-1"), expectedVersion = 3 })).Status);
        var preview = await fixture.Call("GetBranchOrderingSessionDetail", routeValue: "SESSION-1");
        Assert.Equal(150, preview.Body.GetProperty("billPreviewTotals").GetProperty("netTotal").GetDecimal());
        var store = new SqliteTableSessionCommandStore(fixture.Path); Assert.True(await store.OpenTestCashCycleAsync("BRANCH-01", "SHIFT-DRAFT", "STORE-DRAFT", new DateOnly(2026, 12, 7), 100m, default));
        var cash = await fixture.Call("CompleteBranchCashSale", new { schemaVersion = 1, context = Context("DRAFT-CASH", "SESSION-1"), expectedVersion = 4, tenderedAmount = 200 }, principal: LifecyclePrincipal());
        Assert.Equal(200, cash.Status); Assert.Equal(150, cash.Body.GetProperty("appliedAmount").GetDecimal()); Assert.Equal(50, cash.Body.GetProperty("changeAmount").GetDecimal());
        Assert.Equal(approved.Body.GetRawText(), (await fixture.Call("GetBranchDraftPrice", commandRequestId: command.CommandRequestId, principal: LifecyclePrincipal())).Body.GetRawText());
        var history = await fixture.Call("GetCashHistoryEvents", routeValue: "DRAFT-CASH", principal: LifecyclePrincipal()); Assert.Equal(200, history.Status);
        Assert.Equal(2, history.Body.GetProperty("events").EnumerateArray().Count(e => e.GetProperty("session").GetProperty("action").GetString() == "OverrideItemPrice"));
    }

    [Fact]
    public async Task Draft_price_concurrent_approval_and_consumption_have_one_winner_and_replay_never_duplicates()
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await DraftPriceSetup(fixture);
        var other = command with { CommandRequestId = Guid.NewGuid().ToString("D"), NewUnitPrice = 25 };
        var results = await Task.WhenAll(fixture.Call("AuthorizeBranchDraftPrice", rawJson: DraftPriceJson(command), principal: LifecyclePrincipal()), fixture.Call("AuthorizeBranchDraftPrice", rawJson: DraftPriceJson(other), principal: LifecyclePrincipal()));
        Assert.Single(results, r => r.Status == 200); Assert.Single(results, r => r.Status == 409);
        var id = results.Single(r => r.Status == 200).Body.GetProperty("command").GetProperty("commandRequestId").GetString()!;
        var submits = await Task.WhenAll(fixture.Call("SubmitBranchOrder", DraftPriceSubmit("RACE-ONE", id), principal: LifecyclePrincipal()), fixture.Call("SubmitBranchOrder", DraftPriceSubmit("RACE-TWO", id), principal: LifecyclePrincipal()));
        Assert.Single(submits, r => r.Status == 200); Assert.Single(submits, r => r.Status == 409);
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM draft_price_authorizations;")); Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM draft_price_consumptions;")); Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM order_batches;"));
    }

    [Theory]
    [InlineData("options")]
    [InlineData("sold-out")]
    [InlineData("master")]
    [InlineData("overflow")]
    public async Task Draft_price_does_not_bypass_catalog_options_provenance_or_numeric_guards(string fault)
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await DraftPriceSetup(fixture);
        if (fault == "overflow") command = command with { NewUnitPrice = decimal.MaxValue };
        Assert.Equal(200, (await fixture.Call("AuthorizeBranchDraftPrice", rawJson: DraftPriceJson(command), principal: LifecyclePrincipal())).Status);
        var submit = DraftPriceSubmit("GUARDED-DRAFT", command.CommandRequestId);
        if (fault == "options") submit["lines"]![0]!["options"] = new JsonArray();
        if (fault == "sold-out") await fixture.Execute("INSERT INTO branch_sold_out_overrides VALUES('BRANCH-01','ITEM-1',1,'EMP-2','DEV-1','2026-12-07T00:00:00Z');");
        if (fault == "master") await fixture.Execute("UPDATE master_data_sellable_items SET resolved_price='101' WHERE master_data_version='OLD' AND sellable_item_id='ITEM-1';");
        var result = await fixture.Call("SubmitBranchOrder", submit, principal: LifecyclePrincipal());
        Assert.Equal(fault == "overflow" ? 503 : 409, result.Status);
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM order_batches;")); Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM draft_price_consumptions;"));
    }

    [Fact]
    public async Task Draft_price_options_are_revalidated_after_edit_and_charged_additionally_without_reapproval()
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await DraftPriceSetup(fixture);
        await fixture.Execute("UPDATE master_data_option_groups SET min_selections=0 WHERE master_data_version='OLD';");
        Assert.Equal(200, (await fixture.Call("AuthorizeBranchDraftPrice", rawJson: DraftPriceJson(command), principal: LifecyclePrincipal())).Status);
        var submit = DraftPriceSubmit("EDITED-OPTIONS", command.CommandRequestId, 2); submit["lines"]![0]!["options"] = new JsonArray();
        Assert.Equal(200, (await fixture.Call("SubmitBranchOrder", submit, principal: LifecyclePrincipal())).Status);
        Assert.Equal("20", await fixture.Scalar("SELECT unit_price FROM order_lines;")); Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM order_line_options;"));
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM draft_price_authorizations;"));
    }

    [Fact]
    public async Task Draft_price_aggregate_bill_overflow_rolls_back_multiple_approved_lines_and_consumptions()
    {
        await using var fixture = await Fixture.CreateAsync(); var command = (await DraftPriceSetup(fixture)) with { NewUnitPrice = decimal.MaxValue / 4 * 3 };
        Assert.Equal(200, (await fixture.Call("AuthorizeBranchDraftPrice", rawJson: DraftPriceJson(command), principal: LifecyclePrincipal())).Status);
        var other = command with { CommandRequestId = Guid.NewGuid().ToString("D"), DraftLineId = Guid.NewGuid().ToString("D"), ExpectedVersion = 2 };
        Assert.Equal(200, (await fixture.Call("AuthorizeBranchDraftPrice", rawJson: DraftPriceJson(other), principal: LifecyclePrincipal())).Status);
        var submit = DraftPriceSubmit("OVERFLOW-BILL", command.CommandRequestId, 1);
        var second = submit["lines"]![0]!.DeepClone(); second["priceAuthorizationId"] = other.CommandRequestId; ((JsonArray)submit["lines"]!).Add(second);
        Assert.Equal(503, (await fixture.Call("SubmitBranchOrder", submit, principal: LifecyclePrincipal())).Status);
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM order_batches;")); Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM draft_price_consumptions;"));
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM print_jobs;")); Assert.Equal("3", await fixture.Scalar("SELECT version FROM table_sessions;"));
    }

    [Fact]
    public async Task Draft_price_immutable_records_and_missing_permission_cache_fail_closed()
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await DraftPriceSetup(fixture);
        Assert.Equal(200, (await fixture.Call("AuthorizeBranchDraftPrice", rawJson: DraftPriceJson(command), principal: LifecyclePrincipal())).Status);
        await Assert.ThrowsAsync<Microsoft.Data.Sqlite.SqliteException>(() => fixture.Execute("UPDATE draft_price_authorizations SET receipt_sha256='bad';"));
        await Assert.ThrowsAsync<Microsoft.Data.Sqlite.SqliteException>(() => fixture.Execute("DELETE FROM draft_price_authorizations;"));
        Assert.Equal(200, (await fixture.Call("SubmitBranchOrder", DraftPriceSubmit("IMMUTABLE-CONSUMED", command.CommandRequestId), principal: LifecyclePrincipal())).Status);
        await Assert.ThrowsAsync<Microsoft.Data.Sqlite.SqliteException>(() => fixture.Execute("UPDATE draft_price_consumptions SET order_line_id='bad';"));
        await Assert.ThrowsAsync<Microsoft.Data.Sqlite.SqliteException>(() => fixture.Execute("DELETE FROM draft_price_consumptions;"));
        await using var missing = await Fixture.CreateAsync(includePermissionCache: false);
        Assert.Equal(200, (await missing.Call("OpenBranchTable", Open("MISSING-CACHE-OPEN", "SESSION-1", "A01"))).Status);
        Assert.Equal(403, (await missing.Call("AuthorizeBranchDraftPrice", rawJson: DraftPriceJson(command), principal: LifecyclePrincipal())).Status);
        Assert.Equal("0", await missing.Scalar("SELECT COUNT(*) FROM draft_price_authorizations;"));
    }
}

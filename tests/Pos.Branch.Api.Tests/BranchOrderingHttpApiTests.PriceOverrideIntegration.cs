using System.Text.Json;
using Pos.Application.Security;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Contracts.Ordering;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private sealed class PricePausedPins : IBranchEmployeePinValidator
    {
        public TaskCompletionSource Started { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Release { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public async Task<VerifiedBranchEmployee?> ValidateActiveAsync(string branchId, ReadOnlyMemory<char> pin, CancellationToken cancellationToken = default)
        { Started.SetResult(); await Release.Task.WaitAsync(cancellationToken); return new(branchId, "EMP-2"); }
    }
    [Fact]
    public async Task Price_override_rechecks_permission_after_awaiting_pin_verification()
    {
        var pins = new PricePausedPins(); await using var fixture = await Fixture.CreateAsync(pinValidator: pins); var command = await PriceSetup(fixture);
        var pending = fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(command), principal: LifecyclePrincipal()); await pins.Started.Task.WaitAsync(TimeSpan.FromSeconds(10)); await PricePermission(fixture, 3, false); pins.Release.SetResult(); Assert.Equal(403, (await pending).Status); Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM price_override_commands;"));
    }
    [Fact]
    public async Task Price_override_denies_missing_permission_cache_without_persisting_a_command()
    {
        await using var fixture = await Fixture.CreateAsync(includePermissionCache: false); var transfer = await TransferSetup(fixture);
        var command = new BranchPriceOverrideCommand(1, Guid.NewGuid().ToString("D"), "SESSION-1", 1, transfer.Items[0].OrderLineId, 20, null);
        Assert.Equal(403, (await fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(command), principal: LifecyclePrincipal())).Status); Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM price_override_commands;"));
    }
    [Fact]
    public async Task Price_override_recalculates_existing_discounts_and_cash_captures_latest_frozen_price_and_history()
    {
        await using var fixture = await Fixture.CreateAsync(); var command = (await PriceSetup(fixture)) with { NewUnitPrice = 20 };
        await fixture.Execute("UPDATE table_session_billing_policy SET bill_discount_kind='FixedAmount',bill_discount_requested_value='200' WHERE table_session_id='SESSION-1';");
        var low = await fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(command), principal: LifecyclePrincipal()); Assert.Equal(200, low.Status); Assert.Equal(90, low.Body.GetProperty("afterTotals").GetProperty("itemGrossAmount").GetDecimal()); Assert.Equal(89, low.Body.GetProperty("afterTotals").GetProperty("billDiscountAmount").GetDecimal()); Assert.Equal(0, low.Body.GetProperty("afterTotals").GetProperty("amountDue").GetDecimal());
        Assert.Equal(200, low.Body.GetProperty("afterBillDiscount").GetProperty("requestedAmount").GetDecimal()); Assert.Equal(89, low.Body.GetProperty("afterBillDiscount").GetProperty("appliedAmount").GetDecimal());
        using var priceEvidence = JsonDocument.Parse((await fixture.Scalar("SELECT evidence_json FROM price_override_commands LIMIT 1;"))!);
        Assert.Equal(200, priceEvidence.RootElement.GetProperty("AfterCalculation").GetProperty("BillDiscount").GetProperty("RequestedAmount").GetDecimal()); Assert.Equal(89, priceEvidence.RootElement.GetProperty("AfterCalculation").GetProperty("BillDiscount").GetProperty("AppliedAmount").GetDecimal());
        var raised = NextPrice(command, 120); var high = await fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(raised), principal: LifecyclePrincipal()); Assert.Equal(200, high.Status); Assert.Equal(189, high.Body.GetProperty("afterTotals").GetProperty("amountDue").GetDecimal());
        Assert.Equal("200", await fixture.Scalar("SELECT bill_discount_requested_value FROM table_session_billing_policy WHERE table_session_id='SESSION-1';")); Assert.Equal("1", await fixture.Scalar("SELECT discount_requested_value FROM order_lines LIMIT 1;"));
        Assert.Equal(200, (await fixture.Call("RequestBranchTablePayment", new { schemaVersion = 1, context = Context("PRICE-PAY", "SESSION-1"), expectedVersion = 3 })).Status);
        using var snapshot = JsonDocument.Parse((await fixture.Scalar("SELECT content_json FROM bill_preview_snapshots LIMIT 1;"))!);
        Assert.Equal(120, snapshot.RootElement.GetProperty("items")[0].GetProperty("unitPrice").GetDecimal()); Assert.Equal(200, snapshot.RootElement.GetProperty("billDiscount").GetProperty("requestedAmount").GetDecimal()); Assert.Equal(189, snapshot.RootElement.GetProperty("netTotal").GetDecimal());
        Assert.Equal(409, (await fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(NextPrice(raised, 1)), principal: LifecyclePrincipal())).Status);
        var store = new SqliteTableSessionCommandStore(fixture.Path); Assert.True(await store.OpenTestCashCycleAsync("BRANCH-01", "SHIFT-PRICE", "STORE-PRICE", new DateOnly(2026, 12, 7), 100m, default));
        var cash = await fixture.Call("CompleteBranchCashSale", new { schemaVersion = 1, context = Context("PRICE-CASH", "SESSION-1"), expectedVersion = 4, tenderedAmount = 200 }, principal: LifecyclePrincipal()); Assert.Equal(200, cash.Status); Assert.Equal(189, cash.Body.GetProperty("appliedAmount").GetDecimal()); Assert.Equal(11, cash.Body.GetProperty("changeAmount").GetDecimal());
        var history = await fixture.Call("GetCashHistoryEvents", routeValue: "PRICE-CASH", principal: LifecyclePrincipal()); Assert.Equal(200, history.Status); Assert.Equal(2, history.Body.GetProperty("events").EnumerateArray().Count(item => item.GetProperty("session").GetProperty("action").GetString() == "OverrideItemPrice"));
        Assert.Equal(low.Body.GetRawText(), (await fixture.Call("GetBranchPriceOverride", commandRequestId: command.CommandRequestId, principal: LifecyclePrincipal())).Body.GetRawText());
    }
    [Fact]
    public async Task Price_override_master_origin_survives_partial_transfer_replacement_and_return_without_merging_lines()
    {
        await using var fixture = await Fixture.CreateAsync(); var command = (await PriceSetup(fixture)) with { NewUnitPrice = 20 };
        var first = await fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(command), principal: LifecyclePrincipal()); Assert.Equal(200, first.Status);
        var move = new BranchTransferItemsRequest(1, Guid.NewGuid().ToString("D"), "SESSION-1", 2, "SESSION-2", 1, "Move overridden item", [new(command.OrderLineId, 1, 0)], null);
        move = await PreviewTransfer(fixture, move); Assert.Equal(200, (await fixture.Call("CommitTransferItems", move, principal: LifecyclePrincipal())).Status);
        var movedLine = (await fixture.Scalar("SELECT order_line_id FROM order_lines WHERE table_session_id='SESSION-2';"))!; Assert.Equal("100", await fixture.Scalar("SELECT master_unit_price FROM order_lines WHERE table_session_id='SESSION-2';"));
        var destination = command with { CommandRequestId = Guid.NewGuid().ToString("D"), TableSessionId = "SESSION-2", ExpectedVersion = 2, OrderLineId = movedLine, NewUnitPrice = 40 };
        var changed = await fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(destination), principal: LifecyclePrincipal()); Assert.Equal(200, changed.Status); Assert.Equal(100, changed.Body.GetProperty("masterUnitPrice").GetDecimal()); Assert.Equal(20, changed.Body.GetProperty("previousUnitPrice").GetDecimal());
        var back = new BranchTransferItemsRequest(1, Guid.NewGuid().ToString("D"), "SESSION-2", 3, "SESSION-1", 3, "Return item", [new(movedLine, 1, 0)], null); back = await PreviewTransfer(fixture, back); Assert.Equal(200, (await fixture.Call("CommitTransferItems", back, principal: LifecyclePrincipal())).Status);
        var returned = (await fixture.Scalar("SELECT order_line_id FROM order_lines WHERE table_session_id='SESSION-1' AND order_line_id LIKE 'transfer:%';"))!;
        var final = command with { CommandRequestId = Guid.NewGuid().ToString("D"), ExpectedVersion = 4, OrderLineId = returned, NewUnitPrice = 12 };
        var accepted = await fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(final), principal: LifecyclePrincipal()); Assert.Equal(200, accepted.Status); Assert.Equal(100, accepted.Body.GetProperty("masterUnitPrice").GetDecimal()); Assert.Equal(40, accepted.Body.GetProperty("previousUnitPrice").GetDecimal());
        Assert.Equal("100|100|100", await fixture.Scalar("SELECT group_concat(master_unit_price,'|') FROM order_lines;")); Assert.Equal(first.Body.GetRawText(), (await fixture.Call("GetBranchPriceOverride", commandRequestId: command.CommandRequestId, principal: LifecyclePrincipal())).Body.GetRawText()); Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM production_order_snapshots;"));
    }
    [Theory]
    [InlineData("DELETE FROM table_session_audit WHERE action='OverrideItemPrice';")]
    [InlineData("DELETE FROM command_receipts WHERE request_id NOT LIKE 'OPEN%' AND request_id NOT LIKE 'ORDER%';")]
    public async Task Price_override_requires_correlated_actor_audit_and_shared_receipt(string fault)
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await PriceSetup(fixture); Assert.Equal(200, (await fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(command), principal: LifecyclePrincipal())).Status); await fixture.Execute(fault);
        Assert.Equal(503, (await fixture.Call("GetBranchPriceOverride", commandRequestId: command.CommandRequestId, principal: LifecyclePrincipal())).Status); Assert.Equal(503, (await fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(command), principal: LifecyclePrincipal())).Status); Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM price_override_commands;"));
    }
    [Fact]
    public async Task Price_override_missing_master_origin_cannot_be_silently_reconstructed_or_transferred()
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await PriceSetup(fixture);
        await fixture.Execute("DROP TRIGGER order_line_master_price_immutable; UPDATE order_lines SET master_unit_price=NULL;");
        Assert.Equal(503, (await fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(command), principal: LifecyclePrincipal())).Status); Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM price_override_commands;"));
        var move = new BranchTransferItemsRequest(1, Guid.NewGuid().ToString("D"), "SESSION-1", 1, "SESSION-2", 1, "Corrupt origin", [new(command.OrderLineId, 1, 0)], null); move = await PreviewTransfer(fixture, move);
        Assert.Equal(503, (await fixture.Call("CommitTransferItems", move, principal: LifecyclePrincipal())).Status); Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_items_commands;")); Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM order_lines;"));
    }
    [Fact]
    public async Task Price_override_distinct_parallel_commands_have_one_winner_without_partial_writes()
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await PriceSetup(fixture);
        var results = await Task.WhenAll(new[] { command, command with { CommandRequestId = Guid.NewGuid().ToString("D"), NewUnitPrice = 25 } }.Select(value => fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(value), principal: LifecyclePrincipal())));
        Assert.Equal(new[] { 200, 409 }, results.Select(result => result.Status).Order().ToArray()); Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM price_override_commands;")); Assert.Equal("2", await fixture.Scalar("SELECT version FROM table_sessions WHERE table_session_id='SESSION-1';"));
    }
}

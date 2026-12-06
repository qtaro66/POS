using System.Security.Claims;
using System.Text.Json;
using Pos.Branch.Api.Security;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    [Fact]
    public async Task Transfer_item_details_follow_selection_order_and_reject_partial_evidence()
    {
        await using var fixture = await Fixture.CreateAsync(); var template = await TransferSetup(fixture);
        Assert.Equal(200, (await fixture.Call("SubmitBranchOrder", Submit("ORDER-DETAIL2"))).Status);
        var ids = (await fixture.Scalar("SELECT group_concat(order_line_id,'|') FROM (SELECT order_line_id FROM order_lines ORDER BY rowid);"))!.Split('|');
        Assert.True(ids.Length >= 3);
        var sourceVersion = long.Parse((await fixture.Scalar("SELECT version FROM table_sessions WHERE table_session_id='SESSION-1';"))!, System.Globalization.CultureInfo.InvariantCulture);
        var request = await PreviewTransfer(fixture, template with { SourceVersion = sourceVersion, Items = [new(ids[^1], 1, 0), new(ids[0], 1, 0)] });
        Assert.Equal(200, (await fixture.Call("CommitTransferItems", request, principal: CancelPaymentPrincipal())).Status);
        var details = await fixture.Call("GetTransferItemDetails", commandRequestId: request.CommandRequestId, principal: CancelPaymentPrincipal()); Assert.Equal(200, details.Status);
        Assert.Equal(request.Items.Select(item => item.OrderLineId), details.Body.GetProperty("lines").EnumerateArray().Select(line => line.GetProperty("allocation").GetProperty("sourceOrderLineId").GetString()));
        await fixture.Execute("DROP TRIGGER transfer_items_line_no_update; UPDATE transfer_items_lines SET original_snapshot_json='{}' WHERE rowid=(SELECT MAX(rowid) FROM transfer_items_lines);");
        var broken = await fixture.Call("GetTransferItemDetails", commandRequestId: request.CommandRequestId, principal: CancelPaymentPrincipal());
        Assert.Equal(503, broken.Status); Assert.False(broken.Body.TryGetProperty("lines", out _));
    }
    [Fact]
    public async Task Transfer_item_details_use_frozen_price_options_note_and_fulfillment_without_read_side_effects()
    {
        await using var fixture = await Fixture.CreateAsync(); var request = await HistoryMove(fixture, await TransferSetup(fixture), 1);
        var originalJson = (await fixture.Scalar("SELECT original_snapshot_json FROM transfer_items_lines LIMIT 1;"))!;
        using var original = JsonDocument.Parse(originalJson); var captured = original.RootElement;
        var audit = await fixture.Scalar("SELECT COUNT(*) FROM table_session_audit;");
        await fixture.Execute("UPDATE order_lines SET unit_price='999',display_name='Current changed name',comment='Current changed note',fulfillment_type='DineIn'; UPDATE order_line_options SET unit_price='888',display_name='Current changed option';");
        var details = await fixture.Call("GetTransferItemDetails", commandRequestId: request.CommandRequestId, principal: CancelPaymentPrincipal());
        Assert.Equal(200, details.Status); Assert.Equal("no-store", details.CacheControl);
        Assert.Equal("BRANCH-01", details.Body.GetProperty("branchId").GetString()); Assert.Equal("DEV-1", details.Body.GetProperty("deviceId").GetString()); Assert.Equal("EMP-1", details.Body.GetProperty("employeeId").GetString());
        var line = Assert.Single(details.Body.GetProperty("lines").EnumerateArray());
        Assert.Equal(captured.GetProperty("UnitPrice").GetDecimal(), line.GetProperty("unitPrice").GetDecimal());
        Assert.Equal(captured.GetProperty("Comment").GetString(), line.GetProperty("comment").GetString());
        Assert.Equal(captured.GetProperty("FulfillmentType").GetString(), line.GetProperty("fulfillmentType").GetString());
        Assert.Equal(captured.GetProperty("DisplayName").GetString(), line.GetProperty("allocation").GetProperty("displayName").GetString());
        var options = line.GetProperty("options").EnumerateArray().ToArray();
        var originals = captured.GetProperty("Options").EnumerateArray().ToArray();
        Assert.NotEmpty(options); Assert.Equal(originals.Length, options.Length);
        for (var index = 0; index < options.Length; index++)
        {
            Assert.Equal(originals[index].GetProperty("OptionId").GetString(), options[index].GetProperty("optionId").GetString());
            Assert.Equal(originals[index].GetProperty("DisplayName").GetString(), options[index].GetProperty("displayName").GetString());
            Assert.Equal(originals[index].GetProperty("UnitPrice").GetDecimal(), options[index].GetProperty("unitPrice").GetDecimal());
            Assert.Equal(originals[index].GetProperty("QuantityPerItem").GetInt32(), options[index].GetProperty("quantityPerItem").GetInt32());
        }
        Assert.Equal(details.Body.GetRawText(), (await fixture.Call("GetTransferItemDetails", commandRequestId: request.CommandRequestId, principal: CancelPaymentPrincipal())).Body.GetRawText());
        Assert.Equal(originalJson, await fixture.Scalar("SELECT original_snapshot_json FROM transfer_items_lines LIMIT 1;"));
        Assert.Equal(audit, await fixture.Scalar("SELECT COUNT(*) FROM table_session_audit;")); Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_attempts;"));
    }

    [Theory]
    [InlineData("None", false)]
    [InlineData("None", true)]
    [InlineData("FixedAmount", false)]
    [InlineData("FixedAmount", true)]
    [InlineData("Percentage", false)]
    [InlineData("Percentage", true)]
    public async Task Transfer_item_details_preserve_discount_kind_and_partial_or_whole_allocations(string kind, bool whole)
    {
        await using var fixture = await Fixture.CreateAsync(); var template = await TransferSetup(fixture);
        await fixture.Execute(kind == "None" ? "UPDATE order_lines SET discount_kind=NULL,discount_requested_value=NULL;" : $"UPDATE order_lines SET discount_kind='{kind}',discount_requested_value='{(kind == "Percentage" ? "18.5" : "1")}';");
        var request = await PreviewTransfer(fixture, template with { Items = [template.Items[0] with { Quantity = whole ? 3 : 1 }] });
        Assert.Equal(200, (await fixture.Call("CommitTransferItems", request, principal: CancelPaymentPrincipal())).Status);
        if (whole) Assert.Equal(200, (await fixture.Call("CloseBranchTable", CloseEmpty(version: 2, reason: "Transferred all"), principal: CancelPaymentPrincipal())).Status);
        var details = await fixture.Call("GetTransferItemDetails", commandRequestId: request.CommandRequestId, principal: CancelPaymentPrincipal()); Assert.Equal(200, details.Status);
        var line = Assert.Single(details.Body.GetProperty("lines").EnumerateArray());
        Assert.Equal(kind == "None" ? null : kind, line.GetProperty("discountKind").GetString());
        var allocation = line.GetProperty("allocation"); Assert.Equal(whole ? 0 : 2, allocation.GetProperty("remainingQuantity").GetInt32());
        if (kind == "None") Assert.Equal(JsonValueKind.Null, allocation.GetProperty("movedDiscountAllocation").ValueKind);
        else Assert.Equal(kind == "Percentage" ? 18.5m : whole ? 1m : .33m, allocation.GetProperty("movedDiscountAllocation").GetDecimal());
        if (whole) Assert.Equal(JsonValueKind.Null, allocation.GetProperty("remainingDiscountAllocation").ValueKind);
    }

    [Fact]
    public async Task Transfer_item_details_scope_precedes_corruption_and_enforces_complete_pc_identity_https_and_canonical_route()
    {
        await using var fixture = await Fixture.CreateAsync(); var request = await HistoryMove(fixture, await TransferSetup(fixture), 1);
        Assert.Equal(401, (await fixture.Call("GetTransferItemDetails", commandRequestId: request.CommandRequestId, principal: new ClaimsPrincipal())).Status);
        Assert.Equal(403, (await fixture.Call("GetTransferItemDetails", commandRequestId: request.CommandRequestId, principal: CancelPaymentPrincipal("Mobile"))).Status);
        Assert.Equal(400, (await fixture.Call("GetTransferItemDetails", commandRequestId: request.CommandRequestId, principal: CancelPaymentPrincipal(), https: false)).Status);
        Assert.Equal(400, (await fixture.Call("GetTransferItemDetails", commandRequestId: request.CommandRequestId, principal: CancelPaymentPrincipal(), query: "?extra=1")).Status);
        foreach (var invalid in new[] { "bad", "AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE" }) Assert.Equal(400, (await fixture.Call("GetTransferItemDetails", commandRequestId: invalid, principal: CancelPaymentPrincipal())).Status);
        Assert.Equal(404, (await fixture.Call("GetTransferItemDetails", commandRequestId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", principal: CancelPaymentPrincipal())).Status);
        await fixture.Execute("DROP TRIGGER transfer_items_line_no_update; UPDATE transfer_items_lines SET allocation_json='{}';");
        foreach (var principal in new[] { CancelPaymentPrincipal(branch: "BRANCH-02"), HistoryIdentity(BranchPosClaimTypes.EmployeeId, "OTHER"), HistoryIdentity(BranchPosClaimTypes.DeviceId, "OTHER") })
            Assert.Equal(404, (await fixture.Call("GetTransferItemDetails", commandRequestId: request.CommandRequestId, principal: principal)).Status);
        var broken = await fixture.Call("GetTransferItemDetails", commandRequestId: request.CommandRequestId, principal: CancelPaymentPrincipal());
        Assert.Equal(503, broken.Status); Assert.Equal("TransferDetailsUnavailable", broken.Body.GetProperty("errorCode").GetString()); Assert.False(broken.Body.TryGetProperty("lines", out _));
        Assert.Equal("{}", await fixture.Scalar("SELECT allocation_json FROM transfer_items_lines LIMIT 1;"));
    }

    [Fact]
    public async Task Transfer_item_details_repeated_moves_show_the_parent_fragment_allocation_at_each_move()
    {
        await using var fixture = await Fixture.CreateAsync(); var template = await TransferSetup(fixture);
        var first = await HistoryMove(fixture, template, 1); var second = await HistoryMove(fixture, template, 2);
        var firstDetails = await fixture.Call("GetTransferItemDetails", commandRequestId: first.CommandRequestId, principal: CancelPaymentPrincipal());
        var secondDetails = await fixture.Call("GetTransferItemDetails", commandRequestId: second.CommandRequestId, principal: CancelPaymentPrincipal());
        Assert.Equal(1m, firstDetails.Body.GetProperty("lines")[0].GetProperty("allocation").GetProperty("originalDiscountRequested").GetDecimal());
        Assert.Equal(.67m, secondDetails.Body.GetProperty("lines")[0].GetProperty("allocation").GetProperty("originalDiscountRequested").GetDecimal());
        Assert.Equal(.34m, secondDetails.Body.GetProperty("lines")[0].GetProperty("allocation").GetProperty("movedDiscountAllocation").GetDecimal());
    }
}

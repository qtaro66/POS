using Pos.Branch.Infrastructure.Sqlite;
using Pos.Contracts.Ordering;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private static async Task OpenThirdChainTable(Fixture fixture)
    {
        Assert.Equal(200, (await fixture.Call("OpenBranchTable", Open("OPEN-3", "SESSION-3", "A03"))).Status);
    }
    private static async Task<BranchTransferItemsRequest> PreviewOnward(Fixture fixture, string child, bool returning = false) =>
        await PreviewTransfer(fixture, new(1, Guid.NewGuid().ToString("D"), "SESSION-2", 2, returning ? "SESSION-1" : "SESSION-3", returning ? 2 : 1,
            "Guests move onward", [new(child, 1, 1)], null));

    [Theory]
    [InlineData("FixedAmount", false)]
    [InlineData("FixedAmount", true)]
    [InlineData("Percentage", false)]
    [InlineData("Percentage", true)]
    [InlineData("None", false)]
    [InlineData("None", true)]
    public async Task Transfer_chain_preserves_derived_identity_frozen_options_discount_and_original_production(string kind, bool returning)
    {
        await using var fixture = await Fixture.CreateAsync(); var template = await TransferSetup(fixture, includeThirdTable: true); await OpenThirdChainTable(fixture);
        await fixture.Execute(kind == "None" ? "UPDATE order_lines SET discount_kind=NULL,discount_requested_value=NULL;" : $"UPDATE order_lines SET discount_kind='{kind}',discount_requested_value='{(kind == "Percentage" ? "18.5" : "1")}';");
        var production = await fixture.Scalar("SELECT content_json FROM production_order_snapshots LIMIT 1;");
        var first = await HistoryMove(fixture, template, 1);
        var child = (await fixture.Scalar("SELECT destination_line_id FROM transfer_items_lines LIMIT 1;"))!;
        var originalPrice = await fixture.Scalar("SELECT unit_price FROM order_lines WHERE table_session_id='SESSION-1';");
        var originalMetadata = await fixture.Scalar("SELECT json_array(fulfillment_type,comment) FROM order_lines WHERE table_session_id='SESSION-1';");
        var options = await fixture.Scalar($"SELECT json_group_array(json_array(option_id,display_name,quantity_per_item,unit_price,option_group_id)) FROM order_line_options WHERE order_line_id='{child}';");
        await fixture.Execute("UPDATE master_data_sellable_items SET resolved_price='999';");
        var onward = await PreviewOnward(fixture, child, returning);
        var committed = await fixture.Call("CommitTransferItems", onward, principal: CancelPaymentPrincipal()); Assert.Equal(200, committed.Status);
        Assert.Equal("0", await fixture.Scalar("SELECT active_quantity FROM order_lines WHERE table_session_id='SESSION-2';"));
        Assert.Equal("Ordering", await fixture.Scalar("SELECT status FROM table_sessions WHERE table_session_id='SESSION-2';"));
        Assert.Equal("3", await fixture.Scalar("SELECT SUM(active_quantity) FROM order_lines;"));
        var final = (await fixture.Scalar($"SELECT destination_line_id FROM transfer_items_lines WHERE request_id='{onward.CommandRequestId}';"))!;
        Assert.NotEqual(child, final); Assert.NotEqual(template.Items[0].OrderLineId, final);
        Assert.Equal(originalPrice, await fixture.Scalar($"SELECT unit_price FROM order_lines WHERE order_line_id='{final}';"));
        Assert.Equal(originalMetadata, await fixture.Scalar($"SELECT json_array(fulfillment_type,comment) FROM order_lines WHERE order_line_id='{final}';"));
        Assert.Equal(options, await fixture.Scalar($"SELECT json_group_array(json_array(option_id,display_name,quantity_per_item,unit_price,option_group_id)) FROM order_line_options WHERE order_line_id='{final}';"));
        Assert.Equal(production, await fixture.Scalar("SELECT content_json FROM production_order_snapshots LIMIT 1;"));
        Assert.Equal("2", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_events;")); Assert.Equal("4", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_outbox;"));
        Assert.Equal("4", await fixture.Scalar("SELECT COUNT(*) FROM table_session_audit WHERE action='TransferItems';"));
        Assert.Equal("3", await fixture.Scalar("SELECT version FROM table_sessions WHERE table_session_id='SESSION-2';"));
        Assert.Equal(returning ? "3" : "2", await fixture.Scalar("SELECT version FROM table_sessions WHERE table_session_id='SESSION-1';"));
        Assert.Equal(returning ? "1" : "2", await fixture.Scalar("SELECT version FROM table_sessions WHERE table_session_id='SESSION-3';"));
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM order_batches;"));
        if (kind == "FixedAmount")
        {
            var requested = (await fixture.Scalar("SELECT group_concat(discount_requested_value,'|') FROM order_lines WHERE active_quantity>0;"))!;
            Assert.Equal(1m, requested.Split('|').Sum(value => decimal.Parse(value, System.Globalization.CultureInfo.InvariantCulture)));
        }
        if (returning) Assert.Equal("2", await fixture.Scalar("SELECT COUNT(*) FROM order_lines WHERE table_session_id='SESSION-1';"));
        Assert.Equal(200, (await fixture.Call("CloseBranchTable", new { schemaVersion = 1, context = Context("CLOSE-MIDDLE", "SESSION-2"), expectedVersion = 3, reason = "Moved onward" }, principal: CancelPaymentPrincipal())).Status);
        foreach (var request in new[] { first, onward })
        {
            Assert.Equal(200, (await fixture.Call("GetTransferItemDetails", commandRequestId: request.CommandRequestId, principal: CancelPaymentPrincipal())).Status);
            var job = (await fixture.Scalar($"SELECT o.print_job_id FROM transfer_notice_outbox o JOIN transfer_notice_events e USING(branch_id,transfer_event_id) WHERE e.request_id='{request.CommandRequestId}' LIMIT 1;"))!;
            Assert.NotNull(await new SqliteTransferNoticeContentSource(fixture.Path).ReadAsync("BRANCH-01", job));
        }
        var details = await fixture.Call("GetTransferItemDetails", commandRequestId: onward.CommandRequestId, principal: CancelPaymentPrincipal());
        var line = details.Body.GetProperty("lines")[0]; Assert.Equal(kind == "None" ? null : kind, line.GetProperty("discountKind").GetString());
        if (kind != "None") Assert.Equal(kind == "Percentage" ? 18.5m : .33m, line.GetProperty("allocation").GetProperty("originalDiscountRequested").GetDecimal());
        Assert.Equal(committed.Body.GetRawText(), (await fixture.Call("CommitTransferItems", onward, principal: CancelPaymentPrincipal())).Body.GetRawText());
        Assert.Equal("2", await fixture.Scalar("SELECT COUNT(*) FROM transfer_items_commands;"));
        var history = await fixture.Call("GetTransferItemsHistory", query: "?tableSessionId=SESSION-2", principal: CancelPaymentPrincipal());
        Assert.Equal(2, history.Body.GetProperty("totalCount").GetInt32()); Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_attempts;"));
    }

    [Fact]
    public async Task Transfer_chain_competing_onward_previews_have_one_winner_without_quantity_or_notice_duplication()
    {
        await using var fixture = await Fixture.CreateAsync(); var template = await TransferSetup(fixture, includeThirdTable: true); await OpenThirdChainTable(fixture);
        await HistoryMove(fixture, template, 1); var child = (await fixture.Scalar("SELECT destination_line_id FROM transfer_items_lines LIMIT 1;"))!;
        var onward = await PreviewOnward(fixture, child); var returning = await PreviewOnward(fixture, child, true);
        var results = await Task.WhenAll(fixture.Call("CommitTransferItems", onward, principal: CancelPaymentPrincipal()), fixture.Call("CommitTransferItems", returning, principal: CancelPaymentPrincipal()));
        Assert.Equal(1, results.Count(result => result.Status == 200)); Assert.Equal(1, results.Count(result => result.Status == 409));
        Assert.Equal("3", await fixture.Scalar("SELECT SUM(active_quantity) FROM order_lines;"));
        Assert.Equal("2", await fixture.Scalar("SELECT COUNT(*) FROM transfer_items_commands;")); Assert.Equal("2", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_events;"));
        Assert.Equal("4", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_outbox;"));
    }

    [Fact]
    public async Task Transfer_chain_failure_rolls_back_the_second_hop_without_changing_first_hop_evidence()
    {
        await using var fixture = await Fixture.CreateAsync(); var template = await TransferSetup(fixture, includeThirdTable: true); await OpenThirdChainTable(fixture);
        var first = await HistoryMove(fixture, template, 1); var child = (await fixture.Scalar("SELECT destination_line_id FROM transfer_items_lines LIMIT 1;"))!;
        var onward = await PreviewOnward(fixture, child);
        const string snapshot = "SELECT json_group_array(json_array(order_line_id,table_session_id,active_quantity,transferred_quantity,discount_requested_value)) FROM order_lines;";
        var before = await fixture.Scalar(snapshot); var audits = await fixture.Scalar("SELECT COUNT(*) FROM table_session_audit;");
        const string sessions = "SELECT json_group_array(json_array(table_session_id,status,version)) FROM table_sessions;";
        var beforeSessions = await fixture.Scalar(sessions); var cloud = await fixture.Scalar("SELECT COUNT(*) FROM cloud_sync_outbox;");
        await fixture.Execute($"CREATE TRIGGER synthetic_onward_fault BEFORE INSERT ON transfer_items_lines WHEN NEW.request_id='{onward.CommandRequestId}' BEGIN SELECT RAISE(ABORT,'Synthetic onward fault'); END;");
        Assert.Equal(503, (await fixture.Call("CommitTransferItems", onward, principal: CancelPaymentPrincipal())).Status);
        Assert.Equal(before, await fixture.Scalar(snapshot)); Assert.Equal(audits, await fixture.Scalar("SELECT COUNT(*) FROM table_session_audit;"));
        Assert.Equal(beforeSessions, await fixture.Scalar(sessions)); Assert.Equal(cloud, await fixture.Scalar("SELECT COUNT(*) FROM cloud_sync_outbox;"));
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM transfer_items_commands;")); Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_events;"));
        Assert.Equal("2", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_outbox;"));
        Assert.Equal(200, (await fixture.Call("GetTransferItemDetails", commandRequestId: first.CommandRequestId, principal: CancelPaymentPrincipal())).Status);
    }
}

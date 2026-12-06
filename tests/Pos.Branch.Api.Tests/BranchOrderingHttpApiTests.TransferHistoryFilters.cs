using Pos.Contracts.Ordering;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    [Fact]
    public async Task Transfer_history_filters_match_either_session_and_exact_command_with_intersection_and_no_writes()
    {
        await using var fixture = await Fixture.CreateAsync(); var template = await TransferSetup(fixture);
        var first = await HistoryMove(fixture, template, 1); var second = await HistoryMove(fixture, template, 2);
        var before = await fixture.Scalar("SELECT COUNT(*) FROM table_session_audit;");
        foreach (var session in new[] { "SESSION-1", "SESSION-2" })
        {
            var page = await fixture.Call("GetTransferItemsHistory", query: "?tableSessionId=" + session, principal: CancelPaymentPrincipal());
            Assert.Equal(200, page.Status); Assert.Equal(2, page.Body.GetProperty("totalCount").GetInt32());
            var exact = await fixture.Call("GetTransferItemsHistory", query: "?tableSessionId=" + session + "&commandRequestId=" + first.CommandRequestId, principal: CancelPaymentPrincipal());
            Assert.Equal(200, exact.Status); Assert.Equal(1, exact.Body.GetProperty("totalCount").GetInt32());
            Assert.Equal(first.CommandRequestId, Assert.Single(exact.Body.GetProperty("items").EnumerateArray()).GetProperty("request").GetProperty("commandRequestId").GetString());
            Assert.Equal(System.Text.Json.JsonValueKind.Null, exact.Body.GetProperty("nextCursor").ValueKind);
        }
        foreach (var criteria in new[] { "tableSessionId=OTHER", "tableSessionId=SESSION-1%27%20OR%201%3D1--", "tableSessionId=OTHER&commandRequestId=" + second.CommandRequestId, "commandRequestId=aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee" })
        {
            var empty = await fixture.Call("GetTransferItemsHistory", query: "?" + criteria, principal: CancelPaymentPrincipal());
            Assert.Equal(200, empty.Status); Assert.Equal(0, empty.Body.GetProperty("totalCount").GetInt32()); Assert.Empty(empty.Body.GetProperty("items").EnumerateArray());
        }
        Assert.Equal(before, await fixture.Scalar("SELECT COUNT(*) FROM table_session_audit;"));
        Assert.Equal("2", await fixture.Scalar("SELECT COUNT(*) FROM transfer_items_commands;"));
    }

    [Fact]
    public async Task Transfer_history_filtered_cursors_bind_exact_criteria_even_when_membership_is_identical()
    {
        await using var fixture = await Fixture.CreateAsync(); var template = await TransferSetup(fixture, 4);
        for (var version = 1; version <= 3; version++) await HistoryMove(fixture, template, version);
        var first = await fixture.Call("GetTransferItemsHistory", query: "?limit=1&tableSessionId=SESSION-1", principal: CancelPaymentPrincipal());
        var cursor = first.Body.GetProperty("nextCursor").GetString()!;
        await HistoryMove(fixture, template, 4);
        var next = await fixture.Call("GetTransferItemsHistory", query: "?limit=1&tableSessionId=SESSION-1&cursor=" + cursor, principal: CancelPaymentPrincipal());
        Assert.Equal(200, next.Status); Assert.Equal(3, next.Body.GetProperty("totalCount").GetInt32());
        foreach (var changed in new[] { "", "&tableSessionId=SESSION-2", "&tableSessionId=OTHER", "&tableSessionId=SESSION-1&commandRequestId=" + template.CommandRequestId })
            Assert.Equal(400, (await fixture.Call("GetTransferItemsHistory", query: "?limit=1&cursor=" + cursor + changed, principal: CancelPaymentPrincipal())).Status);
        var unfiltered = await fixture.Call("GetTransferItemsHistory", query: "?limit=1", principal: CancelPaymentPrincipal());
        var originalCursor = unfiltered.Body.GetProperty("nextCursor").GetString()!;
        Assert.Equal(200, (await fixture.Call("GetTransferItemsHistory", query: "?limit=1&cursor=" + originalCursor, principal: CancelPaymentPrincipal())).Status);
        Assert.Equal(400, (await fixture.Call("GetTransferItemsHistory", query: "?limit=1&tableSessionId=SESSION-1&cursor=" + originalCursor, principal: CancelPaymentPrincipal())).Status);
    }

    [Theory]
    [InlineData("?tableSessionId=")]
    [InlineData("?tableSessionId=%20SESSION-1")]
    [InlineData("?tableSessionId=SESSION%0A1")]
    [InlineData("?tableSessionId=A&tableSessionId=B")]
    [InlineData("?commandRequestId=")]
    [InlineData("?commandRequestId=not-a-uuid")]
    [InlineData("?commandRequestId=AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE")]
    [InlineData("?commandRequestId=x&commandRequestId=y")]
    public async Task Transfer_history_filters_reject_noncanonical_or_duplicate_criteria(string query)
    {
        await using var fixture = await Fixture.CreateAsync();
        Assert.Equal(400, (await fixture.Call("GetTransferItemsHistory", query: query, principal: CancelPaymentPrincipal())).Status);
    }

    [Fact]
    public async Task Transfer_history_filters_retain_closed_sessions_and_fail_closed_on_selected_corruption()
    {
        await using var fixture = await Fixture.CreateAsync(); var template = await TransferSetup(fixture, 1);
        var request = await HistoryMove(fixture, template, 1);
        Assert.Equal(200, (await fixture.Call("CloseBranchTable", new { schemaVersion = 1, context = Context("CLOSE-FILTER", "SESSION-1"), expectedVersion = 2, reason = "Transferred" }, principal: CancelPaymentPrincipal())).Status);
        var query = "?tableSessionId=SESSION-1&commandRequestId=" + request.CommandRequestId;
        Assert.Equal(1, (await fixture.Call("GetTransferItemsHistory", query: query, principal: CancelPaymentPrincipal())).Body.GetProperty("totalCount").GetInt32());
        await fixture.Execute("DROP TRIGGER transfer_items_line_no_update; UPDATE transfer_items_lines SET allocation_json='{}';");
        Assert.Equal(503, (await fixture.Call("GetTransferItemsHistory", query: query, principal: CancelPaymentPrincipal())).Status);
        Assert.Equal(0, (await fixture.Call("GetTransferItemsHistory", query: query, principal: CancelPaymentPrincipal(branch: "BRANCH-02"))).Body.GetProperty("totalCount").GetInt32());
        Assert.Equal("{}", await fixture.Scalar("SELECT allocation_json FROM transfer_items_lines LIMIT 1;"));
    }
}

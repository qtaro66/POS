using System.Security.Claims;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Pos.Branch.Api.Security;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Contracts.Ordering;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private static async Task<BranchTransferItemsRequest> HistoryMove(Fixture fixture, BranchTransferItemsRequest template, int version)
    {
        var request = await PreviewTransfer(fixture, template with { CommandRequestId = Guid.NewGuid().ToString("D"), SourceVersion = version, DestinationVersion = version, PreviewToken = null });
        Assert.Equal(200, (await fixture.Call("CommitTransferItems", request, principal: CancelPaymentPrincipal())).Status);
        return request;
    }
    private static ClaimsPrincipal HistoryIdentity(string claim, string value)
    {
        var principal = CancelPaymentPrincipal(); var identity = (ClaimsIdentity)principal.Identity!;
        identity.RemoveClaim(identity.FindFirst(claim)!); identity.AddClaim(new Claim(claim, value)); return principal;
    }
    private static string MutateHistoryCursor(string cursor, Action<JsonObject> mutate)
    {
        var encoded = cursor.Replace('-', '+').Replace('_', '/'); encoded = encoded.PadRight(encoded.Length + (4 - encoded.Length % 4) % 4, '=');
        var json = JsonNode.Parse(Encoding.UTF8.GetString(Convert.FromBase64String(encoded)))!.AsObject(); mutate(json);
        return Convert.ToBase64String(Encoding.UTF8.GetBytes(json.ToJsonString(new JsonSerializerOptions { WriteIndented = false }))).TrimEnd('=').Replace('+', '-').Replace('/', '_');
    }

    [Fact]
    public async Task Transfer_history_is_read_only_complete_and_survives_source_closure_and_reinitialization()
    {
        await using var fixture = await Fixture.CreateAsync(); var template = await TransferSetup(fixture, 1);
        var request = await HistoryMove(fixture, template, 1);
        Assert.Equal(200, (await fixture.Call("CloseBranchTable", new { schemaVersion = 1, context = Context("CLOSE-HISTORY", "SESSION-1"), expectedVersion = 2, reason = "Transferred all items" }, principal: CancelPaymentPrincipal())).Status);
        var before = await fixture.Scalar("SELECT json_group_array(json_array(request_id,request_json,receipt_json,evidence_json)) FROM transfer_items_commands;");
        var audit = await fixture.Scalar("SELECT COUNT(*) FROM table_session_audit;");
        await new SqliteTableSessionCommandStore(fixture.Path).InitializeAsync();
        var result = await fixture.Call("GetTransferItemsHistory", principal: CancelPaymentPrincipal());
        Assert.Equal(200, result.Status); Assert.Equal("no-store", result.CacheControl); Assert.Equal(1, result.Body.GetProperty("totalCount").GetInt32());
        var item = Assert.Single(result.Body.GetProperty("items").EnumerateArray());
        Assert.Equal(request.CommandRequestId, item.GetProperty("request").GetProperty("commandRequestId").GetString());
        Assert.Equal(request.Reason, item.GetProperty("request").GetProperty("reason").GetString());
        Assert.Equal("SESSION-2", item.GetProperty("receipt").GetProperty("preview").GetProperty("destinationSessionId").GetString());
        Assert.Equal(1, item.GetProperty("receipt").GetProperty("preview").GetProperty("lines")[0].GetProperty("movedQuantity").GetInt32());
        Assert.Equal(before, await fixture.Scalar("SELECT json_group_array(json_array(request_id,request_json,receipt_json,evidence_json)) FROM transfer_items_commands;"));
        Assert.Equal(audit, await fixture.Scalar("SELECT COUNT(*) FROM table_session_audit;"));
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_attempts;"));
    }

    [Fact]
    public async Task Transfer_history_paging_freezes_membership_and_refresh_includes_later_commands()
    {
        await using var fixture = await Fixture.CreateAsync(); var template = await TransferSetup(fixture, 4);
        for (var version = 1; version <= 3; version++) await HistoryMove(fixture, template, version);
        var first = await fixture.Call("GetTransferItemsHistory", query: "?limit=1", principal: CancelPaymentPrincipal());
        Assert.Equal(200, first.Status); Assert.Equal(3, first.Body.GetProperty("totalCount").GetInt32());
        var cursor = first.Body.GetProperty("nextCursor").GetString()!; var ids = new HashSet<string> { first.Body.GetProperty("items")[0].GetProperty("request").GetProperty("commandRequestId").GetString()! };
        await HistoryMove(fixture, template, 4);
        while (cursor is not null)
        {
            var next = await fixture.Call("GetTransferItemsHistory", query: "?limit=1&cursor=" + cursor, principal: CancelPaymentPrincipal());
            Assert.Equal(200, next.Status); Assert.Equal(3, next.Body.GetProperty("totalCount").GetInt32());
            Assert.Equal(first.Body.GetProperty("highWatermark").GetInt64(), next.Body.GetProperty("highWatermark").GetInt64());
            Assert.True(ids.Add(Assert.Single(next.Body.GetProperty("items").EnumerateArray()).GetProperty("request").GetProperty("commandRequestId").GetString()!));
            cursor = next.Body.GetProperty("nextCursor").GetString();
        }
        Assert.Equal(3, ids.Count);
        var refreshed = await fixture.Call("GetTransferItemsHistory", principal: CancelPaymentPrincipal());
        Assert.Equal(4, refreshed.Body.GetProperty("totalCount").GetInt32());
        var sequences = refreshed.Body.GetProperty("items").EnumerateArray().Select(item => item.GetProperty("sequence").GetInt64()).ToArray();
        Assert.Equal(sequences.OrderDescending(), sequences);
    }

    [Fact]
    public async Task Transfer_history_is_owner_device_branch_scoped_before_reading_corruption_and_cursors_cannot_cross_scope()
    {
        await using var fixture = await Fixture.CreateAsync(); var template = await TransferSetup(fixture);
        await HistoryMove(fixture, template, 1); await HistoryMove(fixture, template, 2);
        var first = await fixture.Call("GetTransferItemsHistory", query: "?limit=1", principal: CancelPaymentPrincipal());
        var cursor = first.Body.GetProperty("nextCursor").GetString()!;
        await fixture.Execute("DROP TRIGGER transfer_items_command_no_update; UPDATE transfer_items_commands SET receipt_json='{}';");
        foreach (var principal in new[] { CancelPaymentPrincipal(branch: "BRANCH-02"), HistoryIdentity(BranchPosClaimTypes.DeviceId, "OTHER-DEVICE"), HistoryIdentity(BranchPosClaimTypes.EmployeeId, "OTHER-EMPLOYEE") })
        {
            var empty = await fixture.Call("GetTransferItemsHistory", principal: principal);
            Assert.Equal(200, empty.Status); Assert.Equal(0, empty.Body.GetProperty("totalCount").GetInt32()); Assert.Empty(empty.Body.GetProperty("items").EnumerateArray());
            Assert.Equal(400, (await fixture.Call("GetTransferItemsHistory", query: "?limit=1&cursor=" + cursor, principal: principal)).Status);
        }
        Assert.Equal(503, (await fixture.Call("GetTransferItemsHistory", principal: CancelPaymentPrincipal())).Status);
        Assert.Equal("{}", await fixture.Scalar("SELECT receipt_json FROM transfer_items_commands LIMIT 1;"));
    }

    [Theory]
    [InlineData("?limit=0")]
    [InlineData("?limit=21")]
    [InlineData("?limit=01")]
    [InlineData("?limit=-1")]
    [InlineData("?limit=1&limit=2")]
    [InlineData("?cursor=")]
    [InlineData("?cursor=bad+")]
    [InlineData("?branchId=OTHER")]
    public async Task Transfer_history_rejects_noncanonical_queries(string query)
    {
        await using var fixture = await Fixture.CreateAsync();
        Assert.Equal(400, (await fixture.Call("GetTransferItemsHistory", query: query, principal: CancelPaymentPrincipal())).Status);
    }

    [Fact]
    public async Task Transfer_history_rejects_incomplete_identity_mobile_http_and_cursor_tampering()
    {
        await using var fixture = await Fixture.CreateAsync(); var template = await TransferSetup(fixture);
        await HistoryMove(fixture, template, 1); await HistoryMove(fixture, template, 2);
        Assert.Equal(401, (await fixture.Call("GetTransferItemsHistory", principal: new ClaimsPrincipal())).Status);
        Assert.Equal(403, (await fixture.Call("GetTransferItemsHistory", principal: CancelPaymentPrincipal("Mobile"))).Status);
        Assert.Equal(400, (await fixture.Call("GetTransferItemsHistory", principal: CancelPaymentPrincipal(), https: false)).Status);
        var first = await fixture.Call("GetTransferItemsHistory", query: "?limit=1", principal: CancelPaymentPrincipal());
        var cursor = first.Body.GetProperty("nextCursor").GetString()!;
        Assert.Equal(400, (await fixture.Call("GetTransferItemsHistory", query: "?limit=2&cursor=" + cursor, principal: CancelPaymentPrincipal())).Status);
        foreach (var modified in new[] { MutateHistoryCursor(cursor, json => json["High"] = 999), MutateHistoryCursor(cursor, json => json["Before"] = 999), MutateHistoryCursor(cursor, json => json["Version"] = 2), MutateHistoryCursor(cursor, json => json["Unexpected"] = true) })
            Assert.Equal(400, (await fixture.Call("GetTransferItemsHistory", query: "?limit=1&cursor=" + modified, principal: CancelPaymentPrincipal())).Status);
        await fixture.Execute("CREATE TABLE synthetic_history_cookie_test(value INTEGER);");
        Assert.Equal(400, (await fixture.Call("GetTransferItemsHistory", query: "?limit=1&cursor=" + cursor, principal: CancelPaymentPrincipal())).Status);
    }

    [Fact]
    public async Task Transfer_history_rejects_corrupt_lineage_without_returning_a_partial_page_or_repairing_it()
    {
        await using var fixture = await Fixture.CreateAsync(); var template = await TransferSetup(fixture);
        await HistoryMove(fixture, template, 1); await HistoryMove(fixture, template, 2);
        await fixture.Execute("DROP TRIGGER transfer_items_line_no_update; UPDATE transfer_items_lines SET allocation_json='{}' WHERE rowid=1;");
        var page = await fixture.Call("GetTransferItemsHistory", principal: CancelPaymentPrincipal());
        Assert.Equal(503, page.Status); Assert.Equal("TransferHistoryUnavailable", page.Body.GetProperty("errorCode").GetString());
        Assert.False(page.Body.TryGetProperty("items", out _)); Assert.Equal("{}", await fixture.Scalar("SELECT allocation_json FROM transfer_items_lines WHERE rowid=1;"));
    }
}

using System.Security.Claims;
using System.Text.Json;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    [Fact]
    public async Task Transfer_notice_selection_detail_uses_captured_line_station_not_current_master_routing()
    {
        await using var fixture = await Fixture.CreateAsync();
        await fixture.Call("OpenBranchTable", Open("OPEN-1", "SESSION-1", "A01"));
        await fixture.Call("SubmitBranchOrder", Submit("ORDER-1"));
        await fixture.Execute("UPDATE master_data_sellable_items SET production_station_id='CHANGED';");
        var before = await fixture.Scalar("SELECT COUNT(*) FROM command_receipts;");
        var detail = await fixture.Call("GetBranchOrderingSessionDetail", routeValue: "SESSION-1");
        Assert.Equal(200, detail.Status);
        var lines = detail.Body.GetProperty("batches")[0].GetProperty("lines").EnumerateArray().ToArray();
        Assert.All(lines, line => Assert.Equal("KITCHEN-1", line.GetProperty("productionStationId").GetString()));
        await fixture.Execute("UPDATE order_lines SET production_station_id=NULL WHERE line_sequence=1;");
        var noStation = await fixture.Call("GetBranchOrderingSessionDetail", routeValue: "SESSION-1");
        Assert.Equal(JsonValueKind.Null, noStation.Body.GetProperty("batches")[0].GetProperty("lines")[0].GetProperty("productionStationId").ValueKind);
        Assert.Equal(before, await fixture.Scalar("SELECT COUNT(*) FROM command_receipts;"));
    }

    private static object NoticeMove(object? choices, string id = "MOVE-1") => new
    { schemaVersion = 1, context = Context(id, "SESSION-1"), expectedVersion = 1, destinationTableId = "A02", reason = "Guest moved", notificationSelections = choices };

    [Fact]
    public async Task Transfer_notices_http_returns_branch_scoped_pending_jobs_without_claiming_dispatch_and_reads_do_not_write()
    {
        await using var fixture = await Fixture.CreateAsync(); await ChangeRegistry(fixture);
        await fixture.Call("OpenBranchTable", Open("OPEN-1", "SESSION-1", "A01"));
        await fixture.Call("SubmitBranchOrder", Submit("ORDER-1"));
        Assert.Equal(200, (await fixture.Call("ChangeBranchTable", Change(), principal: CancelPaymentPrincipal())).Status);
        var before = await fixture.Scalar("SELECT COUNT(*) FROM command_receipts;");
        var status = await fixture.Call("GetBranchTableChangeNotices", routeValue: "MOVE-1", principal: CancelPaymentPrincipal());
        Assert.Equal(200, status.Status); Assert.Equal("no-store", status.CacheControl);
        Assert.False(status.Body.GetProperty("dispatchEnabled").GetBoolean());
        Assert.Equal("TRF-000001", status.Body.GetProperty("transferEventId").GetString());
        Assert.Equal("A01", status.Body.GetProperty("sourceTableId").GetString()); Assert.Equal("A02", status.Body.GetProperty("destinationTableId").GetString());
        var jobs = status.Body.GetProperty("jobs").EnumerateArray().ToArray(); Assert.Equal(2, jobs.Length);
        Assert.Equal(JsonValueKind.Null, jobs[0].GetProperty("targetStationId").ValueKind);
        Assert.All(jobs, job => Assert.Equal("PrintQueued", job.GetProperty("status").GetString()));
        Assert.Equal(2, jobs.Select(job => job.GetProperty("printJobId").GetString()).Distinct().Count());
        Assert.DoesNotContain("employeeId", status.Body.GetRawText()); Assert.DoesNotContain("eventJson", status.Body.GetRawText());
        Assert.Equal(status.Body.GetRawText(), (await fixture.Call("GetBranchTableChangeNotices", routeValue: "MOVE-1", principal: CancelPaymentPrincipal())).Body.GetRawText());
        Assert.Equal(before, await fixture.Scalar("SELECT COUNT(*) FROM command_receipts;"));
        await fixture.Execute("UPDATE transfer_notice_outbox SET status='Failed';");
        var failed = await fixture.Call("GetBranchTableChangeNotices", routeValue: "MOVE-1", principal: CancelPaymentPrincipal());
        Assert.All(failed.Body.GetProperty("jobs").EnumerateArray(), job => Assert.Equal("Failed", job.GetProperty("status").GetString()));
        Assert.Equal("A02", await fixture.Scalar("SELECT table_id FROM table_sessions;"));
    }

    [Fact]
    public async Task Transfer_notices_http_binds_explicit_selection_and_keeps_old_production_documents()
    {
        await using var fixture = await Fixture.CreateAsync(); await ChangeRegistry(fixture);
        await fixture.Call("OpenBranchTable", Open("OPEN-1", "SESSION-1", "A01"));
        await fixture.Call("SubmitBranchOrder", Submit("ORDER-1"));
        var original = await fixture.Scalar("SELECT content_json FROM production_order_snapshots LIMIT 1;");
        var line = await fixture.Scalar("SELECT order_line_id FROM order_lines ORDER BY line_sequence LIMIT 1;");
        var request = NoticeMove(new[] { new { orderLineId = line, quantity = 1 } });
        var accepted = await fixture.Call("ChangeBranchTable", request, principal: CancelPaymentPrincipal());
        Assert.Equal(200, accepted.Status);
        Assert.Equal(accepted.Body.GetRawText(), (await fixture.Call("ChangeBranchTable", request, principal: CancelPaymentPrincipal())).Body.GetRawText());
        var cashier = Pos.Printing.Abstractions.TransferNoticeDocuments.Parse((await fixture.Scalar("SELECT content_json FROM transfer_notice_outbox WHERE target_station_id IS NULL;"))!);
        Assert.Equal(1, cashier.Lines.Sum(item => item.NotifyQuantity));
        Assert.Equal(original, await fixture.Scalar("SELECT content_json FROM production_order_snapshots LIMIT 1;"));
        var conflict = await fixture.Call("ChangeBranchTable", NoticeMove(Array.Empty<object>()), principal: CancelPaymentPrincipal());
        Assert.Equal(409, conflict.Status); Assert.Equal("RequestIdConflict", conflict.Body.GetProperty("errorCode").GetString());
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_events;"));
    }

    [Theory]
    [InlineData("[{\"orderLineId\":\"LINE\",\"quantity\":-1}]")]
    [InlineData("[{\"orderLineId\":\"LINE\"}]")]
    [InlineData("[{\"orderLineId\":\" \" ,\"quantity\":0}]")]
    [InlineData("[null]")]
    [InlineData("[{\"orderLineId\":\"LINE\",\"quantity\":0},{\"orderLineId\":\"LINE\",\"quantity\":0}]")]
    [InlineData("[{\"orderLineId\":\"LINE\",\"quantity\":0,\"extra\":true}]")]
    public async Task Transfer_notices_http_rejects_invalid_selection_contract_without_binding(string choices)
    {
        await using var fixture = await Fixture.CreateAsync();
        var node = JsonSerializer.SerializeToNode(NoticeMove(null))!;
        node["notificationSelections"] = System.Text.Json.Nodes.JsonNode.Parse(choices);
        Assert.Equal(400, (await fixture.Call("ChangeBranchTable", node, principal: CancelPaymentPrincipal())).Status);
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM change_table_requests;"));
    }

    [Fact]
    public async Task Transfer_notices_http_rejects_foreign_line_selection_durably_and_empty_selection_deselects_all()
    {
        await using var fixture = await Fixture.CreateAsync(); await ChangeRegistry(fixture);
        await fixture.Call("OpenBranchTable", Open("OPEN-1", "SESSION-1", "A01"));
        await fixture.Call("SubmitBranchOrder", Submit("ORDER-1"));
        var bad = NoticeMove(new[] { new { orderLineId = "OTHER-SESSION-LINE", quantity = 1 } });
        var rejected = await fixture.Call("ChangeBranchTable", bad, principal: CancelPaymentPrincipal());
        Assert.Equal(409, rejected.Status); Assert.Equal("InvalidTransferNotificationSelection", rejected.Body.GetProperty("result").GetProperty("errorCode").GetString());
        Assert.Equal(rejected.Body.GetRawText(), (await fixture.Call("ChangeBranchTable", bad, principal: CancelPaymentPrincipal())).Body.GetRawText());
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_events;"));
        Assert.Equal(200, (await fixture.Call("ChangeBranchTable", NoticeMove(Array.Empty<object>(), "MOVE-2"), principal: CancelPaymentPrincipal())).Status);
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_outbox;"));
    }

    [Fact]
    public async Task Transfer_notice_status_enforces_pc_pos_identity_https_branch_isolation_and_no_query_filters()
    {
        await using var fixture = await Fixture.CreateAsync(); await ChangeRegistry(fixture);
        await fixture.Call("OpenBranchTable", Open("OPEN-1", "SESSION-1", "A01"));
        await fixture.Call("ChangeBranchTable", Change(), principal: CancelPaymentPrincipal());
        Assert.Equal(401, (await fixture.Call("GetBranchTableChangeNotices", routeValue: "MOVE-1", principal: new ClaimsPrincipal())).Status);
        Assert.Equal(403, (await fixture.Call("GetBranchTableChangeNotices", routeValue: "MOVE-1", principal: CancelPaymentPrincipal("Mobile"))).Status);
        Assert.Equal(403, (await fixture.Call("GetBranchTableChangeNotices", routeValue: "MOVE-1", principal: CancelPaymentPrincipal("Unknown"))).Status);
        Assert.Equal(404, (await fixture.Call("GetBranchTableChangeNotices", routeValue: "MOVE-1", principal: CancelPaymentPrincipal(branch: "BRANCH-02"))).Status);
        Assert.Equal(404, (await fixture.Call("GetBranchTableChangeNotices", routeValue: "MISSING", principal: CancelPaymentPrincipal())).Status);
        Assert.Equal(400, (await fixture.Call("GetBranchTableChangeNotices", routeValue: "MOVE-1", principal: CancelPaymentPrincipal(), https: false)).Status);
        Assert.Equal(400, (await fixture.Call("GetBranchTableChangeNotices", routeValue: "MOVE-1", principal: CancelPaymentPrincipal(), query: "?unknown=true")).Status);
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_events;"));
    }

    [Fact]
    public async Task Transfer_notice_legacy_replay_after_migration_does_not_backfill_a_historical_move()
    {
        await using var fixture = await Fixture.CreateAsync(); await ChangeRegistry(fixture);
        await fixture.Call("OpenBranchTable", Open("OPEN-1", "SESSION-1", "A01"));
        var accepted = await fixture.Call("ChangeBranchTable", Change(), principal: CancelPaymentPrincipal());
        Assert.DoesNotContain("NotificationSelections", (await fixture.Scalar("SELECT request_json FROM change_table_requests;"))!);
        await fixture.Execute("DROP TABLE transfer_notice_outbox; DROP TABLE transfer_notice_events; DROP TABLE transfer_notice_sequences; PRAGMA user_version=41;");
        await new SqliteTableSessionCommandStore(fixture.Path).InitializeAsync();
        Assert.Equal(accepted.Body.GetRawText(), (await fixture.Call("ChangeBranchTable", Change(), principal: CancelPaymentPrincipal())).Body.GetRawText());
        Assert.Equal(404, (await fixture.Call("GetBranchTableChangeNotices", routeValue: "MOVE-1", principal: CancelPaymentPrincipal())).Status);
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_events;"));
    }
}

using System.Security.Claims;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private static object Change(string id = "MOVE-1", string destination = "A02", long version = 1, string? reason = "Guest moved", int schema = 1) =>
        new { schemaVersion = schema, context = Context(id, "SESSION-1"), expectedVersion = version, destinationTableId = destination, reason };

    private static Task ChangeRegistry(Fixture fixture) => new SqliteTableRegistryStore(fixture.Path).ApplyAsync(
        new(1, "BRANCH-01", "OLD", [new("A01", "Source", null, 0), new("A02", "Destination", null, 1)]), default);

    [Fact]
    public async Task Change_table_http_keeps_session_items_and_audits_old_and_new_table()
    {
        await using var fixture = await Fixture.CreateAsync(); await ChangeRegistry(fixture);
        Assert.Equal(200, (await fixture.Call("OpenBranchTable", Open("OPEN-1", "SESSION-1", "A01"))).Status);
        Assert.Equal(200, (await fixture.Call("SubmitBranchOrder", Submit("ORDER-1"))).Status);
        var moved = await fixture.Call("ChangeBranchTable", Change(), principal: CancelPaymentPrincipal());
        Assert.Equal(200, moved.Status); Assert.Equal("no-store", moved.CacheControl);
        Assert.Equal("SESSION-1", moved.Body.GetProperty("result").GetProperty("tableSessionId").GetString());
        Assert.Equal("Ordering", moved.Body.GetProperty("result").GetProperty("tableSessionStatus").GetString());
        Assert.Equal(2, moved.Body.GetProperty("result").GetProperty("tableVersion").GetInt64());
        Assert.Equal("A02", await fixture.Scalar("SELECT table_id FROM table_sessions;"));
        Assert.Equal("2", await fixture.Scalar("SELECT COUNT(*) FROM order_lines;"));
        Assert.Equal("A01:A02:EMP-1:DEV-1:Guest moved", await fixture.Scalar("SELECT previous_table_id||':'||current_table_id||':'||employee_id||':'||device_id||':'||reason FROM table_session_audit WHERE action='ChangeTable';"));
        Assert.Equal(moved.Body.GetRawText(), (await fixture.Call("ChangeBranchTable", Change(), principal: CancelPaymentPrincipal())).Body.GetRawText());
        var conflicting = await fixture.Call("ChangeBranchTable", Change(destination: "A01"), principal: CancelPaymentPrincipal());
        Assert.Equal(409, conflicting.Status); Assert.Equal("RequestIdConflict", conflicting.Body.GetProperty("errorCode").GetString());
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM cloud_sync_outbox WHERE action='ChangeTable';"));
    }

    [Theory]
    [InlineData("")]
    [InlineData(" ")]
    [InlineData(" reason ")]
    [InlineData("line\nbreak")]
    public async Task Change_table_http_rejects_invalid_reason_before_binding(string reason)
    {
        await using var fixture = await Fixture.CreateAsync();
        Assert.Equal(400, (await fixture.Call("ChangeBranchTable", Change(reason: reason), principal: CancelPaymentPrincipal())).Status);
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM change_table_requests;"));
    }

    [Fact]
    public async Task Change_table_http_enforces_identity_role_https_and_contract_limits()
    {
        await using var fixture = await Fixture.CreateAsync();
        Assert.Equal(401, (await fixture.Call("ChangeBranchTable", Change(), principal: new ClaimsPrincipal())).Status);
        Assert.Equal(403, (await fixture.Call("ChangeBranchTable", Change(), principal: CancelPaymentPrincipal("Mobile"))).Status);
        Assert.Equal(403, (await fixture.Call("ChangeBranchTable", Change(), principal: CancelPaymentPrincipal("Unknown"))).Status);
        Assert.Equal(400, (await fixture.Call("ChangeBranchTable", Change(), principal: CancelPaymentPrincipal(branch: "OTHER"))).Status);
        Assert.Equal(400, (await fixture.Call("ChangeBranchTable", Change(), principal: CancelPaymentPrincipal(), https: false)).Status);
        foreach (var request in new[] { Change(version: 0), Change(schema: 2), Change(destination: " "), Change(reason: new string('x', 501)) })
        {
            Assert.Equal(400, (await fixture.Call("ChangeBranchTable", request, principal: CancelPaymentPrincipal())).Status);
        }
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM change_table_requests;"));
    }

    [Theory]
    [InlineData("A01", "DestinationTableMustDiffer")]
    [InlineData("UNKNOWN", "TableNotRegistered")]
    [InlineData("A02", "DestinationTableMustBeAvailable")]
    public async Task Change_table_http_rejects_invalid_or_occupied_destination(string destination, string error)
    {
        await using var fixture = await Fixture.CreateAsync(); await ChangeRegistry(fixture);
        await fixture.Call("OpenBranchTable", Open("OPEN-1", "SESSION-1", "A01"));
        await fixture.Call("OpenBranchTable", Open("OPEN-2", "SESSION-2", "A02"));
        var result = await fixture.Call("ChangeBranchTable", Change(destination: destination), principal: CancelPaymentPrincipal());
        Assert.Equal(409, result.Status); Assert.Equal(error, result.Body.GetProperty("result").GetProperty("errorCode").GetString());
        Assert.Equal(result.Body.GetRawText(), (await fixture.Call("ChangeBranchTable", Change(destination: destination), principal: CancelPaymentPrincipal())).Body.GetRawText());
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM table_session_audit WHERE action='ChangeTable';"));
    }
}

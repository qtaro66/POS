using System.Security.Claims;
using System.Text.Json;
using Pos.Branch.Api.Security;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private const string DrawerAuditRequestDelivery = "GetManualDrawerAuditRequestDelivery";
    private static Task<(int Status, JsonElement Body, string CacheControl)> ReadDrawerAuditRequest(Fixture fixture, string request,
        ClaimsPrincipal? principal = null, string? query = null) => fixture.Call(DrawerAuditRequestDelivery,
            commandRequestId: request, principal: principal ?? LifecyclePrincipal(), query: query);

    [Fact]
    public async Task Drawer_audit_request_delivery_returns_original_receipt_and_safe_scoped_readonly_pending_metadata()
    {
        var pins = new ReprintPins();
        await using var fixture = await Fixture.CreateAsync(pinValidator: pins, enableManualDrawerQueue: true);
        await ConfigureDrawer(fixture); var request = DrawerRequest(); var accepted = await DrawerQueue(fixture, request);
        Assert.Equal(200, accepted.Status); fixture.ConfigureManualDrawerQueue("false");
        var before = await PrintHistoryFingerprint(fixture); var counts = await DrawerCounts(fixture);
        var detail = await ReadDrawerAuditRequest(fixture, request.CommandRequestId.ToUpperInvariant());
        Assert.Equal(200, detail.Status); Assert.Equal("no-store", detail.CacheControl);
        Assert.Equal(1, detail.Body.GetProperty("schemaVersion").GetInt32()); Assert.Equal("BRANCH-01", detail.Body.GetProperty("branchId").GetString());
        Assert.Equal(accepted.Body.GetRawText(), detail.Body.GetProperty("receipt").GetRawText());
        Assert.Equal("Pending", detail.Body.GetProperty("eventStatus").GetString()); Assert.Equal(0, detail.Body.GetProperty("eventAttemptCount").GetInt32());
        var item = Assert.Single(detail.Body.GetProperty("items").EnumerateArray());
        Assert.Equal(accepted.Body.GetProperty("drawerEventId").GetString() + ":Pending", item.GetProperty("auditId").GetString());
        Assert.Equal("Pending", item.GetProperty("eventStatus").GetString()); Assert.Equal("Pending", item.GetProperty("deliveryStatus").GetString());
        Assert.Equal(0, item.GetProperty("publicationAttemptCount").GetInt32());
        Assert.Equal(JsonValueKind.Null, item.GetProperty("lastFailure").ValueKind); Assert.Equal(JsonValueKind.Null, item.GetProperty("acknowledgedAt").ValueKind);
        Assert.Equal(accepted.Body.GetProperty("queuedAt").GetDateTimeOffset(), item.GetProperty("occurredAt").GetDateTimeOffset());
        foreach (var field in new[] { "pin", "profile", "leaseId", "leaseOwner", "leaseExpiresAt", "payloadJson", "contentJson", "host", "pulse", "workerId", "deviceCredential" })
        { Assert.DoesNotContain("\"" + field + "\"", detail.Body.GetRawText(), StringComparison.OrdinalIgnoreCase); }
        Assert.Equal(1, pins.Calls); Assert.Equal(before, await PrintHistoryFingerprint(fixture)); Assert.Equal(counts, await DrawerCounts(fixture));
    }
    [Theory]
    [InlineData("branch")]
    [InlineData("employee")]
    [InlineData("device")]
    public async Task Drawer_audit_request_delivery_hides_foreign_owner_as_not_found(string scope)
    {
        await using var fixture = await Fixture.CreateAsync(enableManualDrawerQueue: true);
        await ConfigureDrawer(fixture); var request = DrawerRequest(); Assert.Equal(200, (await DrawerQueue(fixture, request)).Status);
        var principal = LifecyclePrincipal(); var identity = (ClaimsIdentity)principal.Identity!;
        var claim = scope switch { "branch" => BranchPosClaimTypes.BranchId, "employee" => BranchPosClaimTypes.EmployeeId, _ => BranchPosClaimTypes.DeviceId };
        identity.RemoveClaim(identity.FindFirst(claim)!); identity.AddClaim(new(claim, "OTHER"));
        var hidden = await ReadDrawerAuditRequest(fixture, request.CommandRequestId, principal);
        Assert.Equal(404, hidden.Status); Assert.Equal("ManualDrawerAuditRequestNotFound", hidden.Body.GetProperty("error").GetString());
        Assert.Equal("no-store", hidden.CacheControl);
        var missing = await ReadDrawerAuditRequest(fixture, Guid.NewGuid().ToString("D"));
        Assert.Equal(404, missing.Status);
    }
    [Theory]
    [InlineData("Mobile")]
    [InlineData("Kitchen")]
    [InlineData("Stock")]
    public async Task Drawer_audit_request_delivery_requires_complete_pc_identity(string role)
    {
        await using var fixture = await Fixture.CreateAsync();
        var result = await ReadDrawerAuditRequest(fixture, Guid.NewGuid().ToString("D"), LifecyclePrincipal(role));
        Assert.Equal(403, result.Status); Assert.Equal("no-store", result.CacheControl);
        var incomplete = LifecyclePrincipal(); var identity = (ClaimsIdentity)incomplete.Identity!;
        identity.RemoveClaim(identity.FindFirst(BranchPosClaimTypes.DeviceId)!);
        Assert.Equal(403, (await ReadDrawerAuditRequest(fixture, Guid.NewGuid().ToString("D"), incomplete)).Status);
    }
    [Fact]
    public async Task Drawer_audit_request_delivery_rejects_query_body_and_invalid_uuid_without_pin_or_mutation()
    {
        var pins = new ReprintPins(); await using var fixture = await Fixture.CreateAsync(pinValidator: pins);
        foreach (var request in new[] { "bad", "00000000000040008000000000000001", "{00000000-0000-4000-8000-000000000001}", " 00000000-0000-4000-8000-000000000001 " })
        { var invalid = await ReadDrawerAuditRequest(fixture, request); Assert.Equal(400, invalid.Status); Assert.Equal("InvalidManualDrawerAuditRequestQuery", invalid.Body.GetProperty("error").GetString()); }
        var uuid = Guid.NewGuid().ToString("D");
        Assert.Equal(400, (await ReadDrawerAuditRequest(fixture, uuid, query: "?retry=true")).Status);
        foreach (var unknown in new[] { false, true })
        {
            var invalid = await fixture.Call(DrawerAuditRequestDelivery, commandRequestId: uuid, body: new { retry = true },
                unknownLength: unknown, principal: LifecyclePrincipal());
            Assert.Equal(400, invalid.Status); Assert.Equal("no-store", invalid.CacheControl);
        }
        Assert.Equal(0, pins.Calls); Assert.Equal("0:0:0:0", await DrawerCounts(fixture));
    }
    [Fact]
    public async Task Drawer_audit_request_delivery_distinguishes_physical_unknown_from_successful_audit_publication()
    {
        var pins = new ReprintPins(); await using var fixture = await Fixture.CreateAsync(pinValidator: pins, enableManualDrawerQueue: true);
        await ConfigureDrawer(fixture); var request = DrawerRequest(); Assert.Equal(200, (await DrawerQueue(fixture, request)).Status);
        var store = new SqliteTableSessionCommandStore(fixture.Path); var now = DateTimeOffset.UtcNow;
        var physical = (await store.ClaimManualDrawerAsync("BRANCH-01", "fake-worker", now, TimeSpan.FromMinutes(1)))!;
        Assert.True(await store.BeginManualDrawerDispatchAsync(physical, now)); Assert.True(await store.CompleteManualDrawerAsync(physical, "Unknown", now));
        var before = await PrintHistoryFingerprint(fixture);
        for (var index = 0; index < 3; index++)
        {
            var audit = (await store.ClaimManualDrawerAuditAsync("BRANCH-01", "publisher", now, TimeSpan.FromMinutes(1)))!;
            Assert.True(await store.ConfirmManualDrawerAuditAsync(audit, now));
        }
        var detail = await ReadDrawerAuditRequest(fixture, request.CommandRequestId);
        Assert.Equal(200, detail.Status); Assert.Equal("Unknown", detail.Body.GetProperty("eventStatus").GetString());
        Assert.Equal(1, detail.Body.GetProperty("eventAttemptCount").GetInt32());
        var items = detail.Body.GetProperty("items").EnumerateArray().ToArray();
        Assert.Equal(new[] { "Pending", "Dispatching", "Unknown" }, items.Select(item => item.GetProperty("eventStatus").GetString()));
        Assert.All(items, item => { Assert.Equal("Delivered", item.GetProperty("deliveryStatus").GetString()); Assert.Equal(1, item.GetProperty("publicationAttemptCount").GetInt32()); Assert.NotEqual(JsonValueKind.Null, item.GetProperty("acknowledgedAt").ValueKind); });
        Assert.Equal(1, pins.Calls); Assert.Equal(before, await PrintHistoryFingerprint(fixture));
        Assert.Equal("3", await fixture.Scalar("SELECT count(*) FROM manual_drawer_audit;"));
        Assert.Equal("Unknown:1", await fixture.Scalar("SELECT status||':'||attempt_count FROM manual_drawer_events;"));
    }
    [Theory]
    [InlineData("TransportUnavailable")]
    [InlineData("CentralRejected")]
    [InlineData("AcknowledgmentUnavailable")]
    public async Task Drawer_audit_request_delivery_projects_lease_retry_and_ack_metadata_without_dispatching(string failure)
    {
        await using var fixture = await Fixture.CreateAsync(enableManualDrawerQueue: true);
        await ConfigureDrawer(fixture); var request = DrawerRequest(); Assert.Equal(200, (await DrawerQueue(fixture, request)).Status);
        var store = new SqliteTableSessionCommandStore(fixture.Path); var now = DateTimeOffset.UtcNow;
        var lease = (await store.ClaimManualDrawerAuditAsync("BRANCH-01", "publisher", now, TimeSpan.FromMinutes(1)))!;
        var leased = await ReadDrawerAuditRequest(fixture, request.CommandRequestId);
        Assert.Equal("Leased", leased.Body.GetProperty("items")[0].GetProperty("deliveryStatus").GetString());
        Assert.True(await store.RetryManualDrawerAuditAsync(lease, now, TimeSpan.FromSeconds(1), Enum.Parse<ManualDrawerAuditDeliveryFailure>(failure)));
        var retry = await ReadDrawerAuditRequest(fixture, request.CommandRequestId); var item = retry.Body.GetProperty("items")[0];
        Assert.Equal("Pending", item.GetProperty("deliveryStatus").GetString()); Assert.Equal(failure, item.GetProperty("lastFailure").GetString());
        Assert.Equal(1, item.GetProperty("publicationAttemptCount").GetInt32()); Assert.Equal(now.AddSeconds(1), item.GetProperty("availableAt").GetDateTimeOffset());
        var again = (await store.ClaimManualDrawerAuditAsync("BRANCH-01", "publisher-restarted", now.AddSeconds(2), TimeSpan.FromMinutes(1)))!;
        Assert.True(await store.ConfirmManualDrawerAuditAsync(again, now.AddSeconds(2)));
        var ack = (await ReadDrawerAuditRequest(fixture, request.CommandRequestId)).Body.GetProperty("items")[0];
        Assert.Equal("Delivered", ack.GetProperty("deliveryStatus").GetString()); Assert.Equal(2, ack.GetProperty("publicationAttemptCount").GetInt32());
        Assert.Equal(JsonValueKind.Null, ack.GetProperty("lastFailure").ValueKind); Assert.Equal(now.AddSeconds(2), ack.GetProperty("acknowledgedAt").GetDateTimeOffset());
        Assert.Equal("Pending:0", await fixture.Scalar("SELECT status||':'||attempt_count FROM manual_drawer_events;"));
    }
    [Theory]
    [InlineData("audit")]
    [InlineData("metadata")]
    public async Task Drawer_audit_request_delivery_fails_closed_on_corruption_without_repair(string fault)
    {
        await using var fixture = await Fixture.CreateAsync(enableManualDrawerQueue: true);
        await ConfigureDrawer(fixture); var request = DrawerRequest(); Assert.Equal(200, (await DrawerQueue(fixture, request)).Status);
        await fixture.Execute(fault == "audit"
            ? "DROP TRIGGER manual_drawer_audit_no_update; UPDATE manual_drawer_audit SET content_sha256=printf('%064d',0);"
            : "PRAGMA ignore_check_constraints=ON; UPDATE manual_drawer_delivery SET attempt_count=-1;");
        var counts = await DrawerCounts(fixture); var result = await ReadDrawerAuditRequest(fixture, request.CommandRequestId);
        Assert.Equal(503, result.Status); Assert.Equal("no-store", result.CacheControl); Assert.Equal(JsonValueKind.Undefined, result.Body.ValueKind);
        Assert.Equal(counts, await DrawerCounts(fixture));
        Assert.Equal(fault == "audit" ? new string('0', 64) : "-1", await fixture.Scalar(fault == "audit"
            ? "SELECT content_sha256 FROM manual_drawer_audit;" : "SELECT attempt_count FROM manual_drawer_delivery;"));
    }
}

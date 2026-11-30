using System.Security.Claims;
using System.Text;
using System.Text.Json;
using Pos.Branch.Api.Ordering;
using Pos.Branch.Api.Security;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private const string QueueDrawer = "QueueManualDrawerRequest";
    private const string DrawerStatus = "GetManualDrawerRequestStatus";
    private static ManualDrawerQueueEndpoints.Request DrawerRequest(string pin = "111111") =>
        new(1, Guid.NewGuid().ToString("D"), "drawer-store", "drawer-shift", pin);
    private static async Task ConfigureDrawer(Fixture fixture, int permissionRevision = 2)
    {
        var now = DateTimeOffset.UtcNow;
        await new SqliteTableSessionCommandStore(fixture.Path).ExecuteStoreLifecycleAsync("BRANCH-01",
            new("drawer-open-store", "drawer-store", "drawer-shift", StoreLifecycleAction.OpenStore, 0,
                new("EMP-1", "DEV-1", now, DateOnly.FromDateTime(now.UtcDateTime))));
        await fixture.Execute("""
            INSERT INTO printer_profiles(printer_id,branch_id,display_name,production_station_id,host,port,protocol,
                compatibility_profile_id,manufacturer,model,paper_width_millimeters,dpi,printable_width_dots,
                render_mode,thai_encoding_mode,status_mode,supports_cash_drawer,drawer_pulse_command_hex,
                connect_timeout_ms,send_timeout_ms,maximum_automatic_retries_before_send,automatic_retry_backoff_ms,is_active,updated_at)
            VALUES('drawer-printer','BRANCH-01','Cashier','Cashier','PRIVATE.invalid',9100,'RawTcpEscPos','configured','Test','Fixture',
                80,203,576,'BitmapRaster','UnicodeRaster','Unsupported',1,'1B700019FA',2000,10000,3,1000,1,'2026-11-30T03:00:00Z');
            """);
        await AllowManualDrawer(fixture, revision: permissionRevision);
    }
    private static async Task AllowManualDrawer(Fixture fixture, bool allowed = true, int revision = 2)
    {
        using var content = new MemoryStream(Encoding.UTF8.GetBytes($$"""
            {"schemaVersion":1,"branchId":"BRANCH-01","revision":{{revision}},"employees":[
            {"employeeId":"EMP-2","active":true,"setSoldOut":false,"openStore":true,"manualDrawerOpen":{{allowed.ToString().ToLowerInvariant()}}}]}
            """));
        Assert.True(await fixture.Permissions.ApplyAsync(content, default));
    }
    private static Task<(int Status, JsonElement Body, string CacheControl)> DrawerQueue(Fixture fixture,
        ManualDrawerQueueEndpoints.Request request, ClaimsPrincipal? principal = null, string? query = null) =>
        fixture.Call(QueueDrawer, request, principal: principal ?? LifecyclePrincipal(), query: query);
    private static Task<string?> DrawerCounts(Fixture fixture) => fixture.Scalar("""
        SELECT (SELECT count(*) FROM manual_drawer_requests)||':'||(SELECT count(*) FROM manual_drawer_events)||':'||
            (SELECT count(*) FROM manual_drawer_audit)||':'||(SELECT count(*) FROM manual_drawer_sync_outbox);
        """);

    [Fact]
    public async Task Drawer_queue_without_optional_permission_cache_composes_and_denies_without_pin_check()
    {
        var pins = new ReprintPins();
        await using var fixture = await Fixture.CreateAsync(pinValidator: pins, enableManualDrawerQueue: true, includePermissionCache: false);
        var result = await DrawerQueue(fixture, DrawerRequest());
        Assert.Equal(403, result.Status); Assert.Equal("no-store", result.CacheControl);
        Assert.Equal(0, pins.Calls); Assert.Equal("0:0:0:0", await DrawerCounts(fixture));
    }

    [Fact]
    public async Task Drawer_queue_is_opt_in_and_disabled_or_invalid_flag_does_not_check_pin_or_write()
    {
        var pins = new ReprintPins(); await using var fixture = await Fixture.CreateAsync(pinValidator: pins);
        await ConfigureDrawer(fixture);
        foreach (var value in new string?[] { "false", null, "invalid" })
        {
            fixture.ConfigureManualDrawerQueue(value);
            var result = await DrawerQueue(fixture, DrawerRequest());
            Assert.Equal(503, result.Status); Assert.Equal("no-store", result.CacheControl);
            Assert.Equal("ManualDrawerCommandUnavailable", result.Body.GetProperty("error").GetString());
        }
        Assert.Equal(0, pins.Calls); Assert.Equal("0:0:0:0", await DrawerCounts(fixture));
    }

    [Fact]
    public async Task Drawer_queue_replays_one_pending_event_with_fresh_pin_and_preserves_requester_and_original_business()
    {
        var pins = new ReprintPins(); await using var fixture = await Fixture.CreateAsync(pinValidator: pins, enableManualDrawerQueue: true);
        await ConfigureDrawer(fixture); var before = await PrintHistoryFingerprint(fixture);
        var request = DrawerRequest(); var first = await DrawerQueue(fixture, request);
        Assert.Equal(200, first.Status); Assert.Equal("no-store", first.CacheControl);
        Assert.Equal("drawer-store", first.Body.GetProperty("storeSessionId").GetString());
        Assert.Equal("drawer-shift", first.Body.GetProperty("shiftId").GetString());
        Assert.Equal(request.CommandRequestId, first.Body.GetProperty("requestId").GetString());
        var replay = await DrawerQueue(fixture, request with { CommandRequestId = request.CommandRequestId.ToUpperInvariant() });
        Assert.Equal(200, replay.Status); Assert.Equal(first.Body.GetRawText(), replay.Body.GetRawText()); Assert.Equal(2, pins.Calls);
        Assert.Equal("1:1:1:1", await DrawerCounts(fixture));
        Assert.Equal("EMP-1:EMP-2:DEV-1", await fixture.Scalar("SELECT requester_employee_id||':'||approver_employee_id||':'||device_id FROM manual_drawer_requests;"));
        Assert.Equal(before, await PrintHistoryFingerprint(fixture));
        Assert.Equal(nameof(ManualDrawerQueueEndpoints.Request), request.ToString());
        var status = await fixture.Call(DrawerStatus, routeValue: request.CommandRequestId.ToUpperInvariant(), principal: LifecyclePrincipal());
        Assert.Equal(200, status.Status); Assert.Equal("no-store", status.CacheControl);
        Assert.Equal("Pending", status.Body.GetProperty("status").GetString()); Assert.Equal(0, status.Body.GetProperty("attemptCount").GetInt32());
        Assert.Equal(2, pins.Calls); Assert.Equal(first.Body.GetRawText(), status.Body.GetProperty("receipt").GetRawText());
        foreach (var field in new[] { "pin", "reason", "host", "port", "pulse", "printer", "leaseToken", "workerId", "credential", "employeeSessionToken" })
        { Assert.DoesNotContain("\"" + field + "\"", status.Body.GetRawText(), StringComparison.OrdinalIgnoreCase); }
        fixture.ConfigureManualDrawerQueue("false");
        Assert.Equal(200, (await fixture.Call(DrawerStatus, routeValue: request.CommandRequestId, principal: LifecyclePrincipal())).Status);
        Assert.Equal(2, pins.Calls);
        await AllowManualDrawer(fixture, false, 3); fixture.ConfigureManualDrawerQueue("true");
        Assert.Equal(403, (await DrawerQueue(fixture, request)).Status); Assert.Equal(3, pins.Calls);
        Assert.Equal("1:1:1:1", await DrawerCounts(fixture));
        var readiness = await fixture.Call(ManualDrawerReadinessEndpoint, principal: LifecyclePrincipal());
        Assert.False(readiness.Body.GetProperty("commandAvailable").GetBoolean());
    }

    [Theory]
    [InlineData("999999", 401)]
    [InlineData("222222", 403)]
    [InlineData("", 400)]
    public async Task Drawer_queue_requires_fresh_active_authorized_pin_before_creating_event(string pin, int expected)
    {
        await using var fixture = await Fixture.CreateAsync(enableManualDrawerQueue: true); await ConfigureDrawer(fixture);
        Assert.Equal(expected, (await DrawerQueue(fixture, DrawerRequest(pin))).Status);
        Assert.Equal("0:0:0:0", await DrawerCounts(fixture));
    }

    [Fact]
    public async Task Drawer_queue_concurrent_same_command_commits_one_event_and_each_call_checks_pin()
    {
        var pins = new ReprintPins(); await using var fixture = await Fixture.CreateAsync(pinValidator: pins, enableManualDrawerQueue: true);
        await ConfigureDrawer(fixture); var request = DrawerRequest();
        var results = await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => DrawerQueue(fixture, request)));
        Assert.All(results, result => { Assert.Equal(200, result.Status); Assert.Equal(results[0].Body.GetRawText(), result.Body.GetRawText()); });
        Assert.Equal(4, pins.Calls); Assert.Equal("1:1:1:1", await DrawerCounts(fixture));
    }

    [Fact]
    public async Task Drawer_queue_replay_after_shift_close_recovers_original_but_new_request_is_rejected()
    {
        var pins = new ReprintPins(); await using var fixture = await Fixture.CreateAsync(pinValidator: pins, enableManualDrawerQueue: true);
        await ConfigureDrawer(fixture); var request = DrawerRequest(); var first = await DrawerQueue(fixture, request);
        Assert.Equal(200, first.Status);
        var now = DateTimeOffset.UtcNow;
        await new SqliteTableSessionCommandStore(fixture.Path).ExecuteStoreLifecycleAsync("BRANCH-01",
            new("drawer-close-shift", "drawer-store", "drawer-shift", StoreLifecycleAction.CloseShift, null,
                new("EMP-1", "DEV-1", now, DateOnly.FromDateTime(now.UtcDateTime))));
        var replay = await DrawerQueue(fixture, request);
        Assert.Equal(200, replay.Status); Assert.Equal(first.Body.GetRawText(), replay.Body.GetRawText());
        var refused = await DrawerQueue(fixture, DrawerRequest()); Assert.Equal(409, refused.Status);
        Assert.Equal("ManualDrawerNotReady", refused.Body.GetProperty("error").GetString());
        Assert.Equal(3, pins.Calls); Assert.Equal("1:1:1:1", await DrawerCounts(fixture));
    }

    [Fact]
    public async Task Drawer_queue_corrupt_ledger_is_unavailable_without_repair_or_private_error_details()
    {
        await using var fixture = await Fixture.CreateAsync(enableManualDrawerQueue: true); await ConfigureDrawer(fixture);
        var request = DrawerRequest(); Assert.Equal(200, (await DrawerQueue(fixture, request)).Status);
        await fixture.Execute("DROP TRIGGER manual_drawer_requests_no_update; UPDATE manual_drawer_requests SET receipt_json=json_set(receipt_json,'$.DrawerEventId','CORRUPT');");
        var status = await fixture.Call(DrawerStatus, routeValue: request.CommandRequestId, principal: LifecyclePrincipal());
        Assert.Equal(503, status.Status); Assert.Equal("no-store", status.CacheControl); Assert.Equal(JsonValueKind.Undefined, status.Body.ValueKind);
        var replay = await DrawerQueue(fixture, request); Assert.Equal(503, replay.Status); Assert.Equal(JsonValueKind.Undefined, replay.Body.ValueKind);
        Assert.Equal("1:1:1:1", await DrawerCounts(fixture));
    }

    [Fact]
    public async Task Drawer_queue_and_recovery_require_pc_role_and_status_is_branch_employee_and_device_scoped()
    {
        var pins = new ReprintPins(); await using var fixture = await Fixture.CreateAsync(pinValidator: pins, enableManualDrawerQueue: true);
        await ConfigureDrawer(fixture); var request = DrawerRequest();
        foreach (var role in new[] { "Mobile", "Kitchen", "Stock" })
        {
            Assert.Equal(403, (await DrawerQueue(fixture, request, LifecyclePrincipal(role))).Status);
            Assert.Equal(403, (await fixture.Call(DrawerStatus, routeValue: request.CommandRequestId, principal: LifecyclePrincipal(role))).Status);
        }
        Assert.Equal(0, pins.Calls); Assert.Equal(200, (await DrawerQueue(fixture, request)).Status);
        foreach (var type in new[] { BranchPosClaimTypes.EmployeeId, BranchPosClaimTypes.DeviceId, BranchPosClaimTypes.BranchId })
        {
            var principal = LifecyclePrincipal(); var identity = (ClaimsIdentity)principal.Identity!;
            identity.RemoveClaim(identity.Claims.Single(claim => claim.Type == type)); identity.AddClaim(new(type, "OTHER"));
            var foreign = await fixture.Call(DrawerStatus, routeValue: request.CommandRequestId, principal: principal);
            Assert.Equal(404, foreign.Status); Assert.Equal("no-store", foreign.CacheControl);
            Assert.Equal("ManualDrawerRequestNotFound", foreign.Body.GetProperty("error").GetString());
        }
        Assert.Equal(1, pins.Calls); Assert.Equal("1:1:1:1", await DrawerCounts(fixture));
    }

    [Fact]
    public async Task Drawer_queue_rejects_stale_context_and_unready_configuration_without_business_writes()
    {
        await using var fixture = await Fixture.CreateAsync(enableManualDrawerQueue: true);
        await AllowManualDrawer(fixture); var request = DrawerRequest();
        Assert.Equal(409, (await DrawerQueue(fixture, request)).Status);
        await ConfigureDrawer(fixture, permissionRevision: 3);
        Assert.Equal(409, (await DrawerQueue(fixture, request with { ShiftId = "stale-shift" })).Status);
        await fixture.Execute("UPDATE printer_profiles SET is_active=0 WHERE printer_id='drawer-printer';");
        var unready = await DrawerQueue(fixture, request);
        Assert.Equal(409, unready.Status); Assert.Equal("ManualDrawerNotReady", unready.Body.GetProperty("error").GetString());
        Assert.Equal("0:0:0:0", await DrawerCounts(fixture));
    }

    [Theory]
    [InlineData("duplicate")]
    [InlineData("alias")]
    [InlineData("reason")]
    [InlineData("actor")]
    [InlineData("printer")]
    [InlineData("missing")]
    [InlineData("type")]
    public async Task Drawer_queue_rejects_ambiguous_json_and_overrides_without_pin_or_writes(string fault)
    {
        var pins = new ReprintPins(); await using var fixture = await Fixture.CreateAsync(pinValidator: pins, enableManualDrawerQueue: true);
        await ConfigureDrawer(fixture); var json = JsonSerializer.Serialize(DrawerRequest());
        json = fault switch
        {
            "duplicate" => json.Replace("\"schemaVersion\":1", "\"schemaVersion\":1,\"schemaVersion\":1", StringComparison.Ordinal),
            "alias" => json.Replace("\"schemaVersion\":1", "\"schemaVersion\":1,\"SchemaVersion\":1", StringComparison.Ordinal),
            "reason" => json.Replace("{", "{\"reason\":\"not required\",", StringComparison.Ordinal),
            "actor" => json.Replace("{", "{\"approverEmployeeId\":\"OTHER\",", StringComparison.Ordinal),
            "printer" => json.Replace("{", "{\"printerId\":\"OTHER\",", StringComparison.Ordinal),
            "missing" => json.Replace("\"schemaVersion\":1,", "", StringComparison.Ordinal),
            _ => json.Replace("\"schemaVersion\":1", "\"schemaVersion\":\"1\"", StringComparison.Ordinal)
        };
        var invalid = await fixture.Call(QueueDrawer, rawJson: json, principal: LifecyclePrincipal());
        Assert.Equal(400, invalid.Status); Assert.Equal("no-store", invalid.CacheControl);
        Assert.Equal(0, pins.Calls); Assert.Equal("0:0:0:0", await DrawerCounts(fixture));
    }

    [Fact]
    public async Task Drawer_queue_validates_inputs_conflicting_replays_and_no_query_or_get_body()
    {
        await using var fixture = await Fixture.CreateAsync(enableManualDrawerQueue: true); await ConfigureDrawer(fixture);
        var request = DrawerRequest();
        foreach (var invalid in new[] { request with { SchemaVersion = 2 }, request with { CommandRequestId = "bad" },
            request with { StoreSessionId = "bad\u0085store" }, request with { ShiftId = new string('x', 257) }, request with { Pin = new string('1', 129) } })
        { Assert.Equal(400, (await DrawerQueue(fixture, invalid)).Status); }
        Assert.Equal(400, (await DrawerQueue(fixture, request, query: "?branchId=OTHER")).Status);
        Assert.Equal(200, (await DrawerQueue(fixture, request)).Status);
        var conflict = await DrawerQueue(fixture, request with { ShiftId = "different" });
        Assert.Equal(409, conflict.Status); Assert.Equal("ManualDrawerConflict", conflict.Body.GetProperty("error").GetString());
        Assert.Equal(400, (await fixture.Call(DrawerStatus, routeValue: "bad", principal: LifecyclePrincipal())).Status);
        Assert.Equal(400, (await fixture.Call(DrawerStatus, routeValue: request.CommandRequestId, query: "?pin=ignored", principal: LifecyclePrincipal())).Status);
        foreach (var unknown in new[] { false, true })
        { Assert.Equal(400, (await fixture.Call(DrawerStatus, body: new { pin = "not-used" }, routeValue: request.CommandRequestId, unknownLength: unknown, principal: LifecyclePrincipal())).Status); }
        Assert.Equal("1:1:1:1", await DrawerCounts(fixture));
    }

    [Theory]
    [InlineData("version-zero")]
    [InlineData("version-two")]
    [InlineData("uuid")]
    [InlineData("query")]
    [InlineData("null")]
    public async Task Drawer_queue_contract_filter_rejects_without_authorizing_or_writing(string fault)
    {
        var pins = new ReprintPins();
        await using var fixture = await Fixture.CreateAsync(pinValidator: pins, enableManualDrawerQueue: true);
        await ConfigureDrawer(fixture);
        var request = DrawerRequest("999999");
        request = fault switch
        {
            "version-zero" => request with { SchemaVersion = 0 },
            "version-two" => request with { SchemaVersion = 2 },
            "uuid" => request with { CommandRequestId = "bad" },
            _ => request
        };
        var result = await fixture.Call(QueueDrawer, rawJson: fault == "null" ? "null" : JsonSerializer.Serialize(request),
            query: fault == "query" ? "?skipAuthorization=true" : null, principal: LifecyclePrincipal());
        Assert.Equal(400, result.Status); Assert.Equal("no-store", result.CacheControl);
        Assert.Equal(0, pins.Calls); Assert.Equal("0:0:0:0", await DrawerCounts(fixture));
        // A valid contract must still reach fresh PIN verification and fail closed.
        Assert.Equal(401, (await DrawerQueue(fixture, DrawerRequest("999999"))).Status);
        Assert.Equal(1, pins.Calls); Assert.Equal("0:0:0:0", await DrawerCounts(fixture));
        fixture.ConfigureManualDrawerQueue("false");
        var disabled = await DrawerQueue(fixture, request);
        Assert.Equal(503, disabled.Status); Assert.Equal(1, pins.Calls);
    }
}

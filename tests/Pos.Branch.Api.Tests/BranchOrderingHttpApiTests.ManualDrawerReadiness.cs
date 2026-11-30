using System.Security.Claims;
using Pos.Branch.Api.Security;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private const string ManualDrawerReadinessEndpoint = "GetManualDrawerReadiness";

    [Fact]
    public async Task Manual_drawer_readiness_is_pc_branch_scoped_no_store_and_never_a_command_or_pin_check()
    {
        var pins = new ReprintPins(); await using var fixture = await Fixture.CreateAsync(pinValidator: pins);
        var before = await fixture.Scalar("SELECT count(*) FROM store_lifecycle_commands;");
        var response = await fixture.Call(ManualDrawerReadinessEndpoint, principal: LifecyclePrincipal());
        Assert.Equal(200, response.Status); Assert.Equal("no-store", response.CacheControl);
        Assert.Equal("BRANCH-01", response.Body.GetProperty("branchId").GetString());
        Assert.False(response.Body.GetProperty("commandAvailable").GetBoolean()); Assert.False(response.Body.GetProperty("configurationReady").GetBoolean());
        Assert.Equal("Unknown", response.Body.GetProperty("hardwareStatus").GetString());
        Assert.Equal("CommandNotImplemented", response.Body.GetProperty("availabilityReason").GetString()); Assert.Equal(0, pins.Calls);
        Assert.Equal(before, await fixture.Scalar("SELECT count(*) FROM store_lifecycle_commands;"));
        foreach (var field in new[] { "host", "port", "pin", "drawerPulseCommandHex", "credential", "token", "drawerEventId" })
        { Assert.DoesNotContain("\"" + field + "\"", response.Body.GetRawText(), StringComparison.OrdinalIgnoreCase); }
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
        var snapshot = await PrintHistoryFingerprint(fixture);
        var configured = await fixture.Call(ManualDrawerReadinessEndpoint, principal: LifecyclePrincipal());
        Assert.Equal(200, configured.Status); Assert.True(configured.Body.GetProperty("configurationReady").GetBoolean());
        Assert.False(configured.Body.GetProperty("commandAvailable").GetBoolean()); Assert.Equal("Unknown", configured.Body.GetProperty("hardwareStatus").GetString());
        Assert.Equal("drawer-store", configured.Body.GetProperty("storeSessionId").GetString());
        Assert.Equal("drawer-shift", configured.Body.GetProperty("shiftId").GetString());
        Assert.Equal(0, configured.Body.GetProperty("blockers").GetArrayLength()); Assert.Equal(0, pins.Calls);
        Assert.DoesNotContain("PRIVATE", configured.Body.GetRawText()); Assert.DoesNotContain("1B700019FA", configured.Body.GetRawText());
        Assert.Equal(snapshot, await PrintHistoryFingerprint(fixture));
        var foreign = await fixture.Call(ManualDrawerReadinessEndpoint, principal: LifecyclePrincipal(branch: "OTHER"));
        Assert.Equal(200, foreign.Status); Assert.Equal("OTHER", foreign.Body.GetProperty("branchId").GetString());
        Assert.Equal(3, foreign.Body.GetProperty("blockers").GetArrayLength());
    }

    [Theory]
    [InlineData("Mobile")]
    [InlineData("Kitchen")]
    [InlineData("Stock")]
    public async Task Manual_drawer_readiness_denies_other_device_roles(string role)
    {
        await using var fixture = await Fixture.CreateAsync();
        var result = await fixture.Call(ManualDrawerReadinessEndpoint, principal: LifecyclePrincipal(role));
        Assert.Equal(403, result.Status); Assert.Equal("no-store", result.CacheControl);
    }

    [Fact]
    public async Task Manual_drawer_readiness_denies_incomplete_identity_queries_bodies_and_corrupt_storage()
    {
        await using var fixture = await Fixture.CreateAsync();
        var incomplete = LifecyclePrincipal(); var identity = (ClaimsIdentity)incomplete.Identity!;
        identity.RemoveClaim(identity.Claims.Single(c => c.Type == BranchPosClaimTypes.EmployeeId));
        Assert.Equal(403, (await fixture.Call(ManualDrawerReadinessEndpoint, principal: incomplete)).Status);
        foreach (var query in new[] { "?branchId=OTHER", "?pin=ignored", "?refresh=1" })
        {
            var invalid = await fixture.Call(ManualDrawerReadinessEndpoint, principal: LifecyclePrincipal(), query: query);
            Assert.Equal(400, invalid.Status); Assert.Equal("no-store", invalid.CacheControl);
            Assert.Equal("InvalidManualDrawerReadinessQuery", invalid.Body.GetProperty("error").GetString());
        }
        foreach (var unknownLength in new[] { false, true })
        { Assert.Equal(400, (await fixture.Call(ManualDrawerReadinessEndpoint, principal: LifecyclePrincipal(), body: new { pin = "not-used" }, unknownLength: unknownLength)).Status); }
        await fixture.Execute("INSERT INTO store_lifecycle_sessions VALUES('BRANCH-01','orphan',0);");
        var corrupt = await fixture.Call(ManualDrawerReadinessEndpoint, principal: LifecyclePrincipal());
        Assert.Equal(503, corrupt.Status); Assert.Equal("no-store", corrupt.CacheControl);
    }
}

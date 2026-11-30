using System.Security.Claims;
using System.Text.Json;
using Pos.Branch.Api.Security;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private const string KitchenHistory = "GetCashHistoryKitchenReprints";
    private const string KitchenHistoryAttempts = "GetCashHistoryKitchenReprintAttempts";

    [Fact]
    public async Task Kitchen_history_reads_all_branch_actors_without_pin_and_keeps_recovery_owner_restricted()
    {
        var pins = new ReprintPins(); await using var fixture = await Fixture.CreateAsync(pinValidator: pins);
        var source = await ReprintSource(fixture); await AllowReprint(fixture);
        var request = ReprintRequest(source.Job); var queued = await Queue(fixture, source, request); Assert.Equal(200, queued.Status);
        await SeedObservedAttempt(fixture, queued.Body.GetProperty("reprintPrintJobId").GetString()!);
        var reader = LifecyclePrincipal(); var identity = (ClaimsIdentity)reader.Identity!;
        foreach (var type in new[] { BranchPosClaimTypes.EmployeeId, BranchPosClaimTypes.DeviceId })
        { identity.RemoveClaim(identity.Claims.Single(claim => claim.Type == type)); identity.AddClaim(new(type, "ANOTHER-ACTIVE-READER")); }
        var before = await PrintHistoryFingerprint(fixture);
        var history = await fixture.Call(KitchenHistory, routeValue: source.Cash, snapshotId: source.Snapshot, principal: reader);
        Assert.Equal(200, history.Status); Assert.Equal("no-store", history.CacheControl);
        var item = Assert.Single(history.Body.GetProperty("items").EnumerateArray());
        Assert.Equal("EMP-1", item.GetProperty("requesterEmployeeId").GetString()); Assert.Equal("EMP-2", item.GetProperty("approverEmployeeId").GetString());
        Assert.Equal("DEV-1", item.GetProperty("deviceId").GetString()); Assert.Equal(request.Reason, item.GetProperty("reason").GetString());
        Assert.Equal("Unknown", item.GetProperty("status").GetString());
        Assert.Equal(queued.Body.GetRawText(), item.GetProperty("receipt").GetRawText());
        var attempts = await fixture.Call(KitchenHistoryAttempts, routeValue: source.Cash, snapshotId: source.Snapshot,
            commandRequestId: request.CommandRequestId, principal: reader);
        Assert.Equal(200, attempts.Status); Assert.Equal("no-store", attempts.CacheControl);
        Assert.Equal("Unknown", Assert.Single(attempts.Body.GetProperty("items").EnumerateArray()).GetProperty("status").GetString());
        Assert.False(attempts.Body.GetProperty("items")[0].GetProperty("automaticRetryAllowed").GetBoolean());
        Assert.DoesNotContain("PRIVATE", attempts.Body.GetRawText());
        foreach (var forbidden in new[] { "\"pin\"", "\"token\"", "\"credential\"", "\"payloadBytes\"", "\"workerId\"", "\"errorCode\"" })
        {
            Assert.DoesNotContain(forbidden, attempts.Body.GetRawText(), StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain(forbidden, history.Body.GetRawText(), StringComparison.OrdinalIgnoreCase);
        }
        Assert.DoesNotContain("PRIVATE", history.Body.GetRawText()); Assert.Equal(1, pins.Calls);
        Assert.Equal(404, (await fixture.Call(ReprintStatus, routeValue: request.CommandRequestId, principal: reader)).Status);
        Assert.Equal(before, await PrintHistoryFingerprint(fixture));
        Assert.Equal("1", await fixture.Scalar("SELECT count(*) FROM kitchen_reprint_audit;"));
    }

    [Theory]
    [InlineData(KitchenHistory)]
    [InlineData(KitchenHistoryAttempts)]
    public async Task Kitchen_history_requires_complete_pc_identity_and_scoped_original_parent(string endpoint)
    {
        await using var fixture = await Fixture.CreateAsync(); var source = await ReprintSource(fixture); await AllowReprint(fixture);
        var request = ReprintRequest(source.Job); Assert.Equal(200, (await Queue(fixture, source, request)).Status);
        var incomplete = LifecyclePrincipal(); var identity = (ClaimsIdentity)incomplete.Identity!;
        identity.RemoveClaim(identity.Claims.Single(claim => claim.Type == BranchPosClaimTypes.EmployeeId));
        foreach (var principal in new[] { LifecyclePrincipal("Mobile"), LifecyclePrincipal("Kitchen"), incomplete, new ClaimsPrincipal() })
        {
            var denied = await fixture.Call(endpoint, routeValue: source.Cash, snapshotId: source.Snapshot, commandRequestId: request.CommandRequestId, principal: principal);
            Assert.Equal(403, denied.Status); Assert.Equal("no-store", denied.CacheControl);
        }
        var foreign = await fixture.Call(endpoint, routeValue: source.Cash, snapshotId: source.Snapshot,
            commandRequestId: request.CommandRequestId, principal: LifecyclePrincipal(branch: "OTHER"));
        Assert.Equal(404, foreign.Status); Assert.Equal("CashHistoryNotFound", foreign.Body.GetProperty("error").GetString());
        var missing = await fixture.Call(endpoint, routeValue: source.Cash, snapshotId: "FOREIGN", commandRequestId: request.CommandRequestId, principal: LifecyclePrincipal());
        Assert.Equal(404, missing.Status); Assert.Equal("CashHistoryProductionSnapshotNotFound", missing.Body.GetProperty("error").GetString());
        var invalid = await fixture.Call(endpoint, routeValue: "bad\u0085id", snapshotId: source.Snapshot, commandRequestId: request.CommandRequestId, principal: LifecyclePrincipal());
        Assert.Equal(400, invalid.Status); Assert.Equal("InvalidCashHistoryIdentity", invalid.Body.GetProperty("error").GetString());
    }

    [Theory]
    [InlineData("?limit=0")]
    [InlineData("?limit=51")]
    [InlineData("?limit=1&limit=2")]
    [InlineData("?Limit=1")]
    [InlineData("?limit=1&Limit=1")]
    [InlineData("?cursor=")]
    [InlineData("?cursor=abc=")]
    [InlineData("?branchId=OTHER")]
    [InlineData("?pin=ignored")]
    public async Task Kitchen_history_rejects_ambiguous_or_unknown_query_without_writes(string query)
    {
        await using var fixture = await Fixture.CreateAsync(); var source = await ReprintSource(fixture); await AllowReprint(fixture);
        var request = ReprintRequest(source.Job); Assert.Equal(200, (await Queue(fixture, source, request)).Status);
        foreach (var endpoint in new[] { KitchenHistory, KitchenHistoryAttempts })
        {
            var bad = await fixture.Call(endpoint, routeValue: source.Cash, snapshotId: source.Snapshot,
                commandRequestId: request.CommandRequestId, principal: LifecyclePrincipal(), query: query);
            Assert.Equal(400, bad.Status); Assert.Equal("no-store", bad.CacheControl);
            Assert.Equal("InvalidKitchenReprintHistoryQuery", bad.Body.GetProperty("error").GetString());
        }
        Assert.Equal("1", await fixture.Scalar("SELECT count(*) FROM kitchen_reprint_audit;"));
    }

    [Fact]
    public async Task Kitchen_history_rejects_bodies_and_missing_copy_and_returns_unavailable_for_corrupt_selected_data()
    {
        await using var fixture = await Fixture.CreateAsync(); var source = await ReprintSource(fixture); await AllowReprint(fixture);
        var request = ReprintRequest(source.Job); Assert.Equal(200, (await Queue(fixture, source, request)).Status);
        foreach (var endpoint in new[] { KitchenHistory, KitchenHistoryAttempts })
        {
            var body = await fixture.Call(endpoint, routeValue: source.Cash, snapshotId: source.Snapshot,
                commandRequestId: request.CommandRequestId, principal: LifecyclePrincipal(), rawJson: "{}", unknownLength: true);
            Assert.Equal(400, body.Status); Assert.Equal("no-store", body.CacheControl);
        }
        var missing = await fixture.Call(KitchenHistoryAttempts, routeValue: source.Cash, snapshotId: source.Snapshot,
            commandRequestId: Guid.NewGuid().ToString("D"), principal: LifecyclePrincipal());
        Assert.Equal(404, missing.Status); Assert.Equal("KitchenReprintHistoryNotFound", missing.Body.GetProperty("error").GetString());
        await fixture.Execute("DROP TRIGGER kitchen_reprint_snapshots_no_update; UPDATE kitchen_reprint_snapshots SET content_sha256=printf('%064d',0);");
        var before = await PrintHistoryFingerprint(fixture);
        foreach (var endpoint in new[] { KitchenHistory, KitchenHistoryAttempts })
        {
            var bad = await fixture.Call(endpoint, routeValue: source.Cash, snapshotId: source.Snapshot,
                commandRequestId: request.CommandRequestId, principal: LifecyclePrincipal());
            Assert.Equal(503, bad.Status); Assert.Equal("no-store", bad.CacheControl); Assert.Equal(JsonValueKind.Undefined, bad.Body.ValueKind);
        }
        Assert.Equal(before, await PrintHistoryFingerprint(fixture));
    }

    [Fact]
    public async Task Kitchen_history_http_continuation_retains_highwater_and_rejects_other_limit_or_source()
    {
        await using var fixture = await Fixture.CreateAsync(); var source = await ReprintSource(fixture); await AllowReprint(fixture);
        var first = ReprintRequest(source.Job); var second = ReprintRequest(source.Job);
        Assert.Equal(200, (await Queue(fixture, source, first)).Status); Assert.Equal(200, (await Queue(fixture, source, second)).Status);
        var page = await fixture.Call(KitchenHistory, routeValue: source.Cash, snapshotId: source.Snapshot, principal: LifecyclePrincipal(), query: "?limit=1");
        Assert.Equal(200, page.Status); var cursor = page.Body.GetProperty("nextCursor").GetString()!;
        Assert.Equal(second.CommandRequestId, page.Body.GetProperty("items")[0].GetProperty("receipt").GetProperty("requestId").GetString());
        Assert.Equal(200, (await Queue(fixture, source, ReprintRequest(source.Job))).Status);
        var next = await fixture.Call(KitchenHistory, routeValue: source.Cash, snapshotId: source.Snapshot, principal: LifecyclePrincipal(), query: "?limit=1&cursor=" + cursor);
        Assert.Equal(200, next.Status); Assert.Equal(first.CommandRequestId, next.Body.GetProperty("items")[0].GetProperty("receipt").GetProperty("requestId").GetString());
        Assert.Equal(JsonValueKind.Null, next.Body.GetProperty("nextCursor").ValueKind);
        Assert.Equal(400, (await fixture.Call(KitchenHistory, routeValue: source.Cash, snapshotId: source.Snapshot, principal: LifecyclePrincipal(), query: "?limit=2&cursor=" + cursor)).Status);
        Assert.Equal(400, (await fixture.Call(KitchenHistoryAttempts, routeValue: source.Cash, snapshotId: source.Snapshot,
            commandRequestId: first.CommandRequestId, principal: LifecyclePrincipal(), query: "?limit=1&cursor=" + cursor)).Status);
    }
}

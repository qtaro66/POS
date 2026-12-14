using System.Text.Json;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    [Fact]
    public async Task Drawer_history_publication_summary_is_additive_and_durable_ack_never_changes_physical_unknown()
    {
        var pins = new ReprintPins();
        await using var fixture = await Fixture.CreateAsync(pinValidator: pins, enableManualDrawerQueue: true);
        await ConfigureDrawer(fixture); var request = DrawerRequest();
        Assert.Equal(200, (await DrawerQueue(fixture, request)).Status);
        var pending = await fixture.Call(DrawerHistory, principal: LifecyclePrincipal());
        Assert.Equal(200, pending.Status); Assert.Equal("no-store", pending.CacheControl);
        Assert.Equal(1, pending.Body.GetProperty("schemaVersion").GetInt32());
        var initial = Assert.Single(pending.Body.GetProperty("items").EnumerateArray()).GetProperty("auditDelivery");
        Assert.Equal(5, initial.EnumerateObject().Count());
        Assert.Equal(1, initial.GetProperty("totalCount").GetInt32());
        Assert.Equal(1, initial.GetProperty("pendingCount").GetInt32());
        Assert.Equal(0, initial.GetProperty("deliveredCount").GetInt32());
        Assert.Equal(0, initial.GetProperty("leasedCount").GetInt32());
        Assert.Equal(JsonValueKind.Null, initial.GetProperty("lastAcknowledgedAt").ValueKind);

        var store = new SqliteTableSessionCommandStore(fixture.Path); var now = DateTimeOffset.UtcNow;
        var physical = (await store.ClaimManualDrawerAsync("BRANCH-01", "fixture-checkpoint", now, TimeSpan.FromMinutes(1)))!;
        Assert.True(await store.BeginManualDrawerDispatchAsync(physical, now));
        Assert.True(await store.CompleteManualDrawerAsync(physical, "Unknown", now));
        for (var index = 0; index < 3; index++)
        {
            var publication = (await store.ClaimManualDrawerAuditAsync("BRANCH-01", "publisher", now, TimeSpan.FromMinutes(1)))!;
            Assert.True(await store.ConfirmManualDrawerAuditAsync(publication, now.AddTicks(index)));
        }
        fixture.ConfigureManualDrawerQueue("false");
        var before = await PrintHistoryFingerprint(fixture); var counts = await DrawerCounts(fixture);
        var result = await fixture.Call(DrawerHistory, principal: LifecyclePrincipal());
        Assert.Equal(200, result.Status); Assert.Equal("no-store", result.CacheControl);
        var item = Assert.Single(result.Body.GetProperty("items").EnumerateArray());
        Assert.Equal("Unknown", item.GetProperty("status").GetString());
        Assert.Equal(1, item.GetProperty("attemptCount").GetInt32());
        var summary = item.GetProperty("auditDelivery");
        Assert.Equal(3, summary.GetProperty("totalCount").GetInt32());
        Assert.Equal(0, summary.GetProperty("pendingCount").GetInt32());
        Assert.Equal(3, summary.GetProperty("deliveredCount").GetInt32());
        Assert.Equal(0, summary.GetProperty("leasedCount").GetInt32());
        Assert.Equal(now.AddTicks(2), summary.GetProperty("lastAcknowledgedAt").GetDateTimeOffset());
        Assert.Equal(1, pins.Calls); Assert.Equal(before, await PrintHistoryFingerprint(fixture));
        Assert.Equal(counts, await DrawerCounts(fixture));
        foreach (var field in new[] { "pin", "profile", "leaseId", "leaseOwner", "payloadJson", "contentJson", "host", "pulse", "approverEmployeeId" })
        { Assert.DoesNotContain("\"" + field + "\"", result.Body.GetRawText(), StringComparison.OrdinalIgnoreCase); }
    }

    [Theory]
    [InlineData("missing")]
    [InlineData("timestamp")]
    [InlineData("hash")]
    public async Task Drawer_history_publication_missing_or_corrupt_metadata_is_unavailable_without_mutation(string fault)
    {
        var pins = new ReprintPins();
        await using var fixture = await Fixture.CreateAsync(pinValidator: pins, enableManualDrawerQueue: true, keepWalAlive: false);
        await ConfigureDrawer(fixture);
        Assert.Equal(200, (await DrawerQueue(fixture, DrawerRequest())).Status);
        await fixture.Execute(fault switch
        {
            "missing" => "DROP TRIGGER manual_drawer_delivery_no_delete; DELETE FROM manual_drawer_delivery;",
            "timestamp" => "UPDATE manual_drawer_delivery SET available_at='private-invalid-time';",
            _ => "DROP TRIGGER manual_drawer_sync_outbox_no_update; UPDATE manual_drawer_sync_outbox SET content_sha256=printf('%064d',0);"
        });
        var counts = await DrawerCounts(fixture); var before = await File.ReadAllBytesAsync(fixture.Path);
        var result = await fixture.Call(DrawerHistory, principal: LifecyclePrincipal());
        Assert.Equal(503, result.Status); Assert.Equal("no-store", result.CacheControl);
        Assert.Equal(JsonValueKind.Undefined, result.Body.ValueKind);
        Assert.Equal(before, await File.ReadAllBytesAsync(fixture.Path)); Assert.Equal(counts, await DrawerCounts(fixture));
        Assert.Equal(1, pins.Calls);
    }
}

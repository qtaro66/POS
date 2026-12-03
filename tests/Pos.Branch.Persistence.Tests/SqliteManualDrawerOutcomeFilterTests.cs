using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Persistence.Tests;

public sealed partial class SqliteManualDrawerHistoryTests
{
    private static Task<ManualDrawerHistoryPage> OutcomeHistory(SqliteTableSessionCommandStore store, string? status,
        string? publication = null, int limit = 20, string? cursor = null, string requester = "requester") =>
        store.ReadManualDrawerHistoryAsync("branch", requester, "device", Now, new(limit, cursor, publication, status));

    private static async Task SeedOutcome(SqliteTableSessionCommandStore store, int index, string status)
    {
        await store.QueueManualDrawerAsync("branch", Command(Request(index)));
        if (status == "Pending") { return; }
        var lease = (await store.ClaimManualDrawerAsync("branch", "fixture", Now, TimeSpan.FromMinutes(1)))!;
        Assert.Equal(Request(index), lease.Receipt.RequestId);
        if (status != "Failed") { Assert.True(await store.BeginManualDrawerDispatchAsync(lease, Now)); }
        if (status != "Dispatching") { Assert.True(await store.CompleteManualDrawerAsync(lease, status, Now)); }
    }

    [Theory]
    [InlineData("Dispatched", 1)]
    [InlineData("Failed", 2)]
    [InlineData("Unknown", 3)]
    [InlineData("Dispatching", 4)]
    [InlineData("Pending", 5)]
    public async Task Outcome_filter_selects_current_state_independently_of_publication(string status, int index)
    {
        var store = await Seed();
        var states = new[] { "Dispatched", "Failed", "Unknown", "Dispatching", "Pending" };
        for (var i = 0; i < states.Length; i++) { await SeedOutcome(store, i + 1, states[i]); }
        var before = await File.ReadAllBytesAsync(_path);
        foreach (var publication in new string?[] { null, "Pending", "Delivered" })
        {
            var page = await OutcomeHistory(store, status, publication);
            Assert.Equal(status, page.Status); Assert.Equal(publication, page.Publication);
            if (publication == "Delivered") { Assert.Empty(page.Items); }
            else { Assert.Equal(Request(index), Assert.Single(page.Items).Receipt.RequestId); }
        }
        Assert.Equal(before, await File.ReadAllBytesAsync(_path));
        await AcknowledgeHistoryRequest(index);
        before = await File.ReadAllBytesAsync(_path);
        Assert.Equal(status, Assert.Single((await OutcomeHistory(store, status, "Delivered")).Items).Status);
        Assert.Empty((await OutcomeHistory(store, status, "Pending")).Items);
        Assert.Equal(before, await File.ReadAllBytesAsync(_path));
    }

    [Fact]
    public async Task Combined_outcome_cursor_binds_both_filters_and_survives_restart_with_current_acknowledgements()
    {
        var store = await Seed();
        for (var i = 1; i <= 4; i++) { await SeedOutcome(store, i, "Unknown"); }
        var first = await OutcomeHistory(store, "Unknown", "Pending", 2);
        Assert.Equal(new[] { Request(4), Request(3) }, first.Items.Select(item => item.Receipt.RequestId));
        Assert.NotNull(first.NextCursor);
        foreach (var status in new string?[] { null, "Pending", "Failed" })
        { await Assert.ThrowsAsync<ArgumentException>(() => OutcomeHistory(store, status, "Pending", 2, first.NextCursor)); }
        foreach (var publication in new string?[] { null, "Delivered" })
        { await Assert.ThrowsAsync<ArgumentException>(() => OutcomeHistory(store, "Unknown", publication, 2, first.NextCursor)); }
        await Assert.ThrowsAsync<ArgumentException>(() => OutcomeHistory(store, "Unknown", "Pending", 1, first.NextCursor));
        await Assert.ThrowsAsync<ArgumentException>(() => OutcomeHistory(store, "Unknown", "Pending", 2, first.NextCursor, "foreign"));
        await SeedOutcome(store, 5, "Unknown"); await AcknowledgeHistoryRequest(1);
        var before = await File.ReadAllBytesAsync(_path);
        var restarted = new SqliteTableSessionCommandStore(_path);
        Assert.Equal(Request(2), Assert.Single((await OutcomeHistory(restarted, "Unknown", "Pending", 2, first.NextCursor)).Items).Receipt.RequestId);
        Assert.Equal(Request(1), Assert.Single((await OutcomeHistory(restarted, "Unknown", "Delivered")).Items).Receipt.RequestId);
        Assert.Equal(before, await File.ReadAllBytesAsync(_path));
    }

    [Fact]
    public async Task Outcome_filter_selects_before_limit_and_current_state_changes_do_not_authorize_retry()
    {
        var store = await Seed(); await SeedOutcome(store, 1, "Unknown");
        for (var i = 2; i <= 6; i++) { await store.QueueManualDrawerAsync("branch", Command(Request(i))); }
        Assert.Equal(Request(1), Assert.Single((await OutcomeHistory(store, "Unknown", limit: 1)).Items).Receipt.RequestId);
        var first = await OutcomeHistory(store, "Pending", limit: 2);
        var physical = (await store.ClaimManualDrawerAsync("branch", "fixture", Now, TimeSpan.FromMinutes(1)))!;
        Assert.Equal(Request(2), physical.Receipt.RequestId);
        Assert.True(await store.BeginManualDrawerDispatchAsync(physical, Now));
        var bytes = await File.ReadAllBytesAsync(_path);
        Assert.DoesNotContain((await OutcomeHistory(store, "Pending", limit: 2, cursor: first.NextCursor)).Items, item => item.Receipt.RequestId == Request(2));
        Assert.Equal("Dispatching", Assert.Single((await OutcomeHistory(store, "Dispatching")).Items).Status);
        Assert.Equal("Dispatching", Assert.Single((await store.ReadManualDrawerHistoryAsync("branch", "requester", "device",
            Now.AddHours(1), new(Status: "Dispatching"))).Items).Status);
        Assert.Equal(bytes, await File.ReadAllBytesAsync(_path));
    }

    [Theory]
    [InlineData("Pending")]
    [InlineData("Unknown")]
    public async Task Outcome_filter_missing_owned_event_is_unavailable_without_inspecting_foreign_damage(string status)
    {
        var store = await Seed(); await store.QueueManualDrawerAsync("branch", Command());
        await store.QueueManualDrawerAsync("branch", Command(Request(99)) with { RequesterEmployeeId = "foreign" });
        await Sql("PRAGMA foreign_keys=OFF; DROP TRIGGER manual_drawer_events_no_delete; DELETE FROM manual_drawer_events WHERE request_id LIKE '%000000000099';");
        var before = await File.ReadAllBytesAsync(_path);
        Assert.Single((await OutcomeHistory(store, "Pending")).Items);
        Assert.Equal(before, await File.ReadAllBytesAsync(_path));
        await Sql("PRAGMA foreign_keys=OFF; DELETE FROM manual_drawer_events;");
        before = await File.ReadAllBytesAsync(_path);
        await Assert.ThrowsAsync<InvalidDataException>(() => OutcomeHistory(store, status));
        Assert.Equal(before, await File.ReadAllBytesAsync(_path));
    }

    [Theory]
    [InlineData("")]
    [InlineData("unknown")]
    [InlineData("All")]
    [InlineData("Delivered")]
    [InlineData("Unknown ")]
    public async Task Outcome_filter_rejects_noncanonical_status_without_mutation(string status)
    {
        var store = await Seed(); var before = await File.ReadAllBytesAsync(_path);
        await Assert.ThrowsAsync<ArgumentException>(() => OutcomeHistory(store, status));
        Assert.Equal(before, await File.ReadAllBytesAsync(_path));
    }
}

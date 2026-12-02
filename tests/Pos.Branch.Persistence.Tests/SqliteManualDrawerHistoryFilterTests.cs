using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Persistence.Tests;

public sealed partial class SqliteManualDrawerHistoryTests
{
    private static Task<ManualDrawerHistoryPage> FilteredHistory(SqliteTableSessionCommandStore store, string? publication,
        int limit = 20, string? cursor = null, DateTimeOffset? at = null, string requester = "requester", string device = "device", string branch = "branch") =>
        store.ReadManualDrawerHistoryAsync(branch, requester, device, at ?? Now, new(limit, cursor, publication));

    private Task AcknowledgeHistoryRequest(int request) => Sql("""
        UPDATE manual_drawer_delivery SET attempt_count=1,delivered_at=$at
        WHERE outbox_id LIKE $request;
        """, ("$at", Now.ToString("O")), ("$request", "%" + Request(request) + "%"));

    [Fact]
    public async Task History_publication_filter_uses_acknowledgement_not_physical_state_and_includes_expired_leases()
    {
        var store = await Seed(); await store.QueueManualDrawerAsync("branch", Command(Request(2)));
        await MakeUnknown(store);
        for (var index = 0; index < 3; index++)
        {
            var sent = (await store.ClaimManualDrawerAuditAsync("branch", "publisher", Now.AddSeconds(3), TimeSpan.FromMinutes(1)))!;
            Assert.True(await store.ConfirmManualDrawerAuditAsync(sent, Now.AddSeconds(3)));
        }
        await store.QueueManualDrawerAsync("branch", Command(Request(1)));
        await store.QueueManualDrawerAsync("branch", Command(Request(3)));
        var lease = (await store.ClaimManualDrawerAuditAsync("branch", "publisher", Now, TimeSpan.FromMinutes(1)))!;
        var bytes = await File.ReadAllBytesAsync(_path);
        var pending = await FilteredHistory(store, "Pending");
        Assert.Equal("Pending", pending.Publication);
        Assert.Equal(new[] { Request(3), Request(1) }, pending.Items.Select(item => item.Receipt.RequestId));
        Assert.Equal(1, pending.Items.Sum(item => item.AuditDelivery.LeasedCount));
        var delivered = await FilteredHistory(store, "Delivered");
        Assert.Equal("Delivered", delivered.Publication);
        var unknown = Assert.Single(delivered.Items);
        Assert.Equal("Unknown", unknown.Status); Assert.Equal(3, unknown.AuditDelivery.DeliveredCount);
        var expired = await FilteredHistory(store, "Pending", at: lease.LeaseExpiresAt);
        Assert.Equal(2, expired.Items.Count); Assert.All(expired.Items, item => Assert.Equal(0, item.AuditDelivery.LeasedCount));
        Assert.Null((await FilteredHistory(store, null)).Publication);
        Assert.Equal(bytes, await File.ReadAllBytesAsync(_path));
    }

    [Fact]
    public async Task History_publication_filter_applies_before_limit_and_binds_cursor_and_insert_boundary()
    {
        var store = await Seed();
        for (var index = 1; index <= 6; index++)
        {
            await store.QueueManualDrawerAsync("branch", Command(Request(index)));
            if (index % 2 == 0) { await AcknowledgeHistoryRequest(index); }
        }
        var first = await FilteredHistory(store, "Pending", 2);
        Assert.Equal(new[] { Request(5), Request(3) }, first.Items.Select(item => item.Receipt.RequestId));
        Assert.NotNull(first.NextCursor);
        foreach (var other in new string?[] { null, "Delivered" })
        { await Assert.ThrowsAsync<ArgumentException>(() => FilteredHistory(store, other, 2, first.NextCursor)); }
        await Assert.ThrowsAsync<ArgumentException>(() => FilteredHistory(store, "Pending", 1, first.NextCursor));
        await Assert.ThrowsAsync<ArgumentException>(() => FilteredHistory(store, "Pending", 2, first.NextCursor, requester: "foreign"));
        await Assert.ThrowsAsync<ArgumentException>(() => FilteredHistory(store, "Pending", 2, first.NextCursor, device: "foreign"));
        await Assert.ThrowsAsync<ArgumentException>(() => FilteredHistory(store, "Pending", 2, first.NextCursor, branch: "foreign"));
        var all = await FilteredHistory(store, null, 2);
        await Assert.ThrowsAsync<ArgumentException>(() => FilteredHistory(store, "Pending", 2, all.NextCursor));
        await store.QueueManualDrawerAsync("branch", Command(Request(7)));
        var restarted = new SqliteTableSessionCommandStore(_path);
        var next = await FilteredHistory(restarted, "Pending", 2, first.NextCursor);
        Assert.Equal(Request(1), Assert.Single(next.Items).Receipt.RequestId); Assert.Null(next.NextCursor);
        Assert.Equal(Request(7), (await FilteredHistory(restarted, "Pending", 2)).Items[0].Receipt.RequestId);
        Assert.Equal(new[] { Request(6), Request(4), Request(2) },
            (await FilteredHistory(restarted, "Delivered")).Items.Select(item => item.Receipt.RequestId));
        // The unfiltered cursor uses the unchanged null filter binding.
        Assert.Equal(new[] { Request(4), Request(3) },
            (await FilteredHistory(restarted, null, 2, all.NextCursor)).Items.Select(item => item.Receipt.RequestId));
    }

    [Fact]
    public async Task History_publication_filter_reads_current_acknowledgements_within_cursor_boundary()
    {
        var store = await Seed();
        for (var index = 1; index <= 3; index++) { await store.QueueManualDrawerAsync("branch", Command(Request(index))); }
        var first = await FilteredHistory(store, "Pending", 2);
        await AcknowledgeHistoryRequest(1);
        var bytes = await File.ReadAllBytesAsync(_path);
        var continued = await FilteredHistory(store, "Pending", 2, first.NextCursor);
        Assert.Empty(continued.Items); Assert.Null(continued.NextCursor);
        Assert.Equal(Request(1), Assert.Single((await FilteredHistory(store, "Delivered")).Items).Receipt.RequestId);
        Assert.Equal(bytes, await File.ReadAllBytesAsync(_path));
    }

    [Theory]
    [InlineData("Pending")]
    [InlineData("Delivered")]
    public async Task History_publication_filter_does_not_hide_missing_owned_delivery_as_empty(string publication)
    {
        var store = await Seed(); await store.QueueManualDrawerAsync("branch", Command());
        await store.QueueManualDrawerAsync("branch", Command(Request(99)) with { RequesterEmployeeId = "foreign" });
        await Sql("DROP TRIGGER manual_drawer_delivery_no_delete; DELETE FROM manual_drawer_delivery WHERE outbox_id LIKE '%000000000099%';");
        var bytes = await File.ReadAllBytesAsync(_path);
        var owned = await FilteredHistory(store, publication);
        Assert.Equal(publication == "Pending" ? 1 : 0, owned.Items.Count);
        await Assert.ThrowsAsync<InvalidDataException>(() => FilteredHistory(store, publication, requester: "foreign"));
        Assert.Equal(bytes, await File.ReadAllBytesAsync(_path));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("Pending")]
    [InlineData("Delivered")]
    public async Task History_publication_filter_does_not_hide_missing_initial_audit_of_acknowledged_terminal_request(string? publication)
    {
        var store = await Seed(); await store.QueueManualDrawerAsync("branch", Command());
        await MakeUnknown(store); await AcknowledgeHistoryRequest(1);
        await Sql("PRAGMA foreign_keys=OFF; DROP TRIGGER manual_drawer_audit_no_delete; DELETE FROM manual_drawer_audit WHERE status='Pending';");
        var bytes = await File.ReadAllBytesAsync(_path);
        await Assert.ThrowsAsync<InvalidDataException>(() => FilteredHistory(store, publication));
        Assert.Equal(bytes, await File.ReadAllBytesAsync(_path));
    }

    [Theory]
    [InlineData("")]
    [InlineData("pending")]
    [InlineData("All")]
    [InlineData("Leased")]
    [InlineData("Delivered ")]
    public async Task History_publication_filter_rejects_noncanonical_values_without_mutation(string publication)
    {
        var store = await Seed(); var bytes = await File.ReadAllBytesAsync(_path);
        await Assert.ThrowsAsync<ArgumentException>(() => FilteredHistory(store, publication));
        Assert.Equal(bytes, await File.ReadAllBytesAsync(_path));
    }
}

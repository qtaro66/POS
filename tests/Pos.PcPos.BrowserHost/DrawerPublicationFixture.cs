using System.Globalization;
using Pos.Branch.Infrastructure.Sqlite;

// Synthetic ledger evidence only, inside BrowserTest. No transport or sender is constructed.
internal static class DrawerPublicationFixture
{
    internal static async Task SeedAsync(string database, string branch, string employee, string device)
    {
        var store = new SqliteTableSessionCommandStore(database);
        var now = DateTimeOffset.UtcNow;
        var existing = await store.ReadManualDrawerHistoryAsync(branch, employee, device, now, new(50));
        if (existing.Items.Count != 0)
        {
            if (existing.Items.Count != 46 || existing.NextCursor is not null ||
                existing.Items.Where((item, index) => item.Receipt.RequestId != Request(46 - index) || item.Status != "Unknown").Any())
            { throw new InvalidOperationException("Unexpected publication fixture history; refusing to reseed."); }
            return;
        }
        var readiness = await store.ReadManualDrawerReadinessAsync(branch, now);
        if (!readiness.ConfigurationReady || readiness.StoreSessionId is null || readiness.ShiftId is null)
        { throw new InvalidOperationException("Publication fixture requires an open synthetic store and shift."); }
        var at = now.AddMinutes(-1);
        for (var index = 1; index <= 46; index++)
        {
            at = at.AddMilliseconds(1);
            var receipt = await store.QueueManualDrawerAsync(branch, new(Request(index), readiness.StoreSessionId,
                readiness.ShiftId, device, employee, employee, at));
            // Simulate durable physical state transitions without opening any device connection.
            var physical = await store.ClaimManualDrawerAsync(branch, "FIXTURE-LEDGER", at, TimeSpan.FromMinutes(1))
                ?? throw new InvalidOperationException("Missing synthetic drawer lease.");
            if (physical.Receipt != receipt || !await store.BeginManualDrawerDispatchAsync(physical, at) ||
                !await store.CompleteManualDrawerAsync(physical, "Unknown", at))
            { throw new InvalidOperationException("Synthetic drawer transition failed."); }
            if (index <= 23)
            {
                for (var transition = 0; transition < 3; transition++) { await Acknowledge(); }
            }
        }
        // First outstanding request has one ACK and a live publication lease; it remains Pending.
        await Acknowledge();
        _ = await store.ClaimManualDrawerAuditAsync(branch, "FIXTURE-PUBLICATION", now, TimeSpan.FromMinutes(10))
            ?? throw new InvalidOperationException("Missing synthetic publication lease.");

        async Task Acknowledge()
        {
            var lease = await store.ClaimManualDrawerAuditAsync(branch, "FIXTURE-PUBLICATION", at, TimeSpan.FromMinutes(1))
                ?? throw new InvalidOperationException("Missing synthetic publication.");
            if (!await store.ConfirmManualDrawerAuditAsync(lease, at))
            { throw new InvalidOperationException("Synthetic acknowledgement failed."); }
        }
    }

    private static string Request(int index) => "10000000-0000-4000-8000-" + index.ToString("D12", CultureInfo.InvariantCulture);
}

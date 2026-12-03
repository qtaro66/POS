using System.Globalization;
using Pos.Branch.Infrastructure.Sqlite;

// BrowserTest ledger simulation only. No dispatcher, publisher or transport is constructed.
internal static class DrawerOutcomeFixture
{
    private static readonly string[] States = ["Unknown", "Dispatched", "Failed", "Dispatching", "Pending"];
    internal static async Task SeedAsync(string database, string branch, string employee, string device)
    {
        var plan = new List<(int Code, int Index, bool Delivered)>();
        for (var code = 0; code < 4; code++)
        { for (var index = 1; index <= (code == 0 ? 23 : 3); index++) { plan.Add((code, index, true)); } }
        for (var code = 0; code < 4; code++)
        { for (var index = code == 0 ? 24 : 4; index <= (code == 0 ? 46 : 6); index++) { plan.Add((code, index, false)); } }
        for (var index = 1; index <= 6; index++) { plan.Add((4, index, false)); }
        var store = new SqliteTableSessionCommandStore(database);
        var now = DateTimeOffset.UtcNow;
        var first = await store.ReadManualDrawerHistoryAsync(branch, employee, device, now, new(50));
        if (first.Items.Count != 0)
        {
            var items = first.Items.ToList();
            if (first.NextCursor is not null)
            {
                var second = await store.ReadManualDrawerHistoryAsync(branch, employee, device, now, new(50, first.NextCursor));
                if (second.NextCursor is not null) { throw Unexpected(); }
                items.AddRange(second.Items);
            }
            var expected = plan.AsEnumerable().Reverse().ToArray();
            if (items.Count != expected.Length || items.Where((item, index) =>
                item.Receipt.RequestId != Request(expected[index].Code, expected[index].Index) ||
                item.Status != States[expected[index].Code] || item.AuditDelivery.DeliveredCount !=
                (expected[index].Delivered ? Total(expected[index].Code) : expected[index] is (0, 24, false) ? 1 : 0)).Any())
            { throw Unexpected(); }
            return;
        }
        var readiness = await store.ReadManualDrawerReadinessAsync(branch, now);
        if (!readiness.ConfigurationReady || readiness.StoreSessionId is null || readiness.ShiftId is null) { throw Unexpected(); }
        var at = now.AddMinutes(-1);
        foreach (var (code, index, delivered) in plan)
        {
            at = at.AddMilliseconds(1);
            var receipt = await store.QueueManualDrawerAsync(branch, new(Request(code, index), readiness.StoreSessionId,
                readiness.ShiftId, device, employee, employee, at));
            if (code != 4)
            {
                var lease = await store.ClaimManualDrawerAsync(branch, "FIXTURE-LEDGER", at, TimeSpan.FromMinutes(30)) ?? throw Unexpected();
                if (lease.Receipt != receipt) { throw Unexpected(); }
                if (code != 2 && !await store.BeginManualDrawerDispatchAsync(lease, at)) { throw Unexpected(); }
                if (code != 3 && !await store.CompleteManualDrawerAsync(lease, States[code], at)) { throw Unexpected(); }
            }
            if (delivered) { for (var transition = 0; transition < Total(code); transition++) { await Acknowledge(); } }
        }
        await Acknowledge();
        _ = await store.ClaimManualDrawerAuditAsync(branch, "FIXTURE-PUBLICATION", now, TimeSpan.FromMinutes(10)) ?? throw Unexpected();

        async Task Acknowledge()
        {
            var lease = await store.ClaimManualDrawerAuditAsync(branch, "FIXTURE-PUBLICATION", at, TimeSpan.FromMinutes(1)) ?? throw Unexpected();
            if (!await store.ConfirmManualDrawerAuditAsync(lease, at)) { throw Unexpected(); }
        }
    }
    private static int Total(int code) => code < 2 ? 3 : code < 4 ? 2 : 1;
    private static string Request(int code, int index) => "2000000" + code.ToString(CultureInfo.InvariantCulture) +
        "-0000-4000-8000-" + index.ToString("D12", CultureInfo.InvariantCulture);
    private static InvalidOperationException Unexpected() => new("Unexpected outcome fixture evidence; refusing to repair or reseed.");
}

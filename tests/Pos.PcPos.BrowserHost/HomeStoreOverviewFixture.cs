using Pos.Branch.Infrastructure.Sqlite;
using Pos.Domain.StoreSessions;

// Synthetic setup runs only inside the disposable BrowserTest Branch host.
internal static class HomeStoreOverviewFixture
{
    public static async Task SeedAsync(string database, string branch, string employee, string mode)
    {
        if (mode is not ("Closed" or "NoShift")) return;
        var store = new SqliteTableSessionCommandStore(database);
        var current = await store.ReadCurrentStoreLifecycleAsync(branch, CancellationToken.None)
            ?? throw new InvalidOperationException("Home overview fixture requires an existing store.");
        var shift = current.ActiveShiftId ?? throw new InvalidOperationException("Home overview fixture requires an active shift.");
        var now = DateTimeOffset.UtcNow;
        var day = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeBySystemTimeZoneId(now, "Asia/Bangkok").DateTime);
        await store.ExecuteStoreLifecycleAsync(branch, new("HOME-OVERVIEW-" + mode, current.StoreSessionId, shift,
            mode == "Closed" ? StoreLifecycleAction.CloseStore : StoreLifecycleAction.CloseShift,
            mode == "Closed" ? current.OpeningCashAmount : null, new StoreOperationContext(employee, "HOME-OVERVIEW-DEVICE", now, day)));
    }
}

using Pos.Branch.Infrastructure.Sqlite;
using Pos.Domain.StoreSessions;

// Disposable BrowserTest setup only. No sender, printer or drawer transport is constructed.
internal static class ReportReadRecoveryFixture
{
    internal static async Task SeedAsync(string database, string branch, string employee)
    {
        var store = new SqliteTableSessionCommandStore(database);
        if (await store.ReadCurrentStoreLifecycleAsync(branch, CancellationToken.None) is not null)
        { throw new InvalidOperationException("Report read fixture requires a fresh Branch."); }
        var storeId = Guid.NewGuid().ToString("D");
        var shift = Guid.NewGuid().ToString("D");
        var at = DateTimeOffset.UtcNow;
        var day = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeBySystemTimeZoneId(at, "Asia/Bangkok").DateTime);
        StoreLifecycleCommand Command(StoreLifecycleAction action, decimal? cash) =>
            new(Guid.NewGuid().ToString("D"), storeId, shift, action, cash, new(employee, "REPORT-READ-FIXTURE", at, day));
        await store.ExecuteStoreLifecycleAsync(branch, Command(StoreLifecycleAction.OpenStore, 500));
        for (var index = 0; index < 23; index++)
        {
            await store.ExecuteStoreLifecycleAsync(branch, Command(StoreLifecycleAction.CloseShift, null));
            shift = Guid.NewGuid().ToString("D");
            await store.ExecuteStoreLifecycleAsync(branch, Command(StoreLifecycleAction.OpenShift, null));
        }
    }
}

using Pos.Application.Orders;
using Pos.Application.TableSessions;
using Pos.Application.Time;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Domain.TableSessions;

// Real synthetic cash captures in an isolated Branch host; no printer or drawer adapter.
internal static class CashDateScopeFixture
{
    public static async Task SeedAsync(string database, string branch, string mode)
    {
        const string device = "DATE-SCOPE-DEVICE", author = "ORIGINAL-A";
        var clock = new Clock(); var store = new SqliteTableSessionCommandStore(database); var commands = new TableSessionCommandService(store, clock);
        var count = mode is "Paging" or "Midnight" or "LatePage" ? 21 : 2;
        StoreLifecycleCommand Lifecycle(string request, string storeId, string shift, StoreLifecycleAction action, decimal? cash) =>
            new(request, storeId, shift, action, cash, new(author, device, clock.Advance(), DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeBySystemTimeZoneId(clock.UtcNow, "Asia/Bangkok").DateTime)));
        var day = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeBySystemTimeZoneId(DateTimeOffset.UtcNow, "Asia/Bangkok").DateTime);
        clock.Set(new DateTimeOffset(day.AddDays(-2).ToDateTime(new TimeOnly(12, 0)), TimeSpan.FromHours(7)).ToUniversalTime());
        await store.ExecuteStoreLifecycleAsync(branch, Lifecycle("SHIFT-OPEN-A", "STORE-A", "SHIFT-A", StoreLifecycleAction.OpenStore, 0));
        for (var i = 0; i < count; i++) await Capture(i, author);
        await store.ExecuteStoreLifecycleAsync(branch, Lifecycle("SHIFT-CLOSE-A", "STORE-A", "SHIFT-A", StoreLifecycleAction.CloseStore, count * 100));
        clock.Set(clock.UtcNow.AddDays(1));
        await store.ExecuteStoreLifecycleAsync(branch, Lifecycle("SHIFT-OPEN-B", "STORE-B", "SHIFT-B", StoreLifecycleAction.OpenStore, 0));
        await Capture(count, "ORIGINAL-B");
        await store.ExecuteStoreLifecycleAsync(branch, Lifecycle("SHIFT-CLOSE-STORE-A", "STORE-B", "SHIFT-B", StoreLifecycleAction.CloseStore, 100));
        clock.Set(clock.UtcNow.AddDays(1));
        await store.ExecuteStoreLifecycleAsync(branch, Lifecycle("SHIFT-OPEN-C", "STORE-C", "SHIFT-C", StoreLifecycleAction.OpenStore, 0));
        await Capture(count + 1, author);
        async Task Capture(int index, string employee)
        {
            var suffix = index.ToString(System.Globalization.CultureInfo.InvariantCulture); var session = "DATE-SCOPE-SESSION-" + suffix;
            BranchCommandMetadata Metadata(string request) => new(request, branch, device, employee, TableSessionId.From(session), clock.Advance());
            static void Accepted(BranchCommandReceipt result) { if (result.Outcome != BranchCommandOutcome.BranchAccepted) throw new InvalidOperationException("Cash shift fixture command rejected."); }
            Accepted(await commands.OpenTableAsync(new(Metadata("DATE-SCOPE-OPEN-" + suffix), TableId.From("A01"))));
            Accepted(await commands.SubmitOrderAsync(new(Metadata("DATE-SCOPE-ORDER-" + suffix), "DATE-SCOPE-BATCH-" + suffix, [new SubmitOrderLine("ITEM-1", 1, FulfillmentType.DineIn, "Captured shift sale")])));
            var current = await store.ExecuteAtomicallyAsync((transaction, token) => transaction.FindSessionAsync(branch, TableSessionId.From(session), token), default) ?? throw new InvalidOperationException("Missing shift fixture table.");
            var payment = await commands.RequestPaymentAsync(new(Metadata("DATE-SCOPE-PAY-" + suffix), current.Version)); Accepted(payment);
            var sale = await store.CompleteCashSaleAsync(branch, session, "DATE-SCOPE-CASH-" + suffix, employee, device, clock.Advance(), payment.TableVersion!.Value, 100, default);
            if (sale?.AppliedAmount != 100) throw new InvalidOperationException("Cash shift fixture capture rejected.");
        }
    }
    private sealed class Clock : IBranchClock { public DateTimeOffset UtcNow { get; private set; } = DateTimeOffset.UtcNow; public DateTimeOffset Advance() => UtcNow = UtcNow.AddMilliseconds(1); public void Set(DateTimeOffset value) => UtcNow = value; }
}

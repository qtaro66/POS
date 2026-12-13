using Pos.Application.Orders;
using Pos.Application.TableSessions;
using Pos.Application.Time;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Contracts.Ordering;
using Pos.Domain.TableSessions;

// Synthetic committed evidence is written only by the disposable Branch host; no dispatcher is used.
internal static class CancelledBillAdjustmentFixture
{
    public static async Task SeedAsync(string database, string branch, string employee, string approver, int count)
    {
        const string session = "CANCEL-ADJUST-SESSION", device = "ADJUST-FIXTURE-DEVICE", order = "ADJUST-ORDER";
        var clock = new Clock(); var store = new SqliteTableSessionCommandStore(database); var commands = new TableSessionCommandService(store, clock);
        BranchCommandMetadata Metadata(string request) => new(request, branch, device, employee, TableSessionId.From(session), clock.Advance());
        static void Accepted(BranchCommandReceipt value) { if (value.Outcome != BranchCommandOutcome.BranchAccepted) throw new InvalidOperationException("Adjustment fixture command rejected."); }
        Accepted(await commands.OpenTableAsync(new(Metadata("ADJUST-OPEN"), TableId.From("A01"))));
        Accepted(await commands.SubmitOrderAsync(new(Metadata(order), "ADJUST-BATCH", [new SubmitOrderLine("ITEM-1", 2, FulfillmentType.DineIn, "Recorded adjustment item")])));
        var line = $"{branch}:{order}:line:1";
        async Task<long> Version() => (await store.ExecuteAtomicallyAsync((transaction, token) => transaction.FindSessionAsync(branch, TableSessionId.From(session), token), default) ?? throw new InvalidOperationException()).Version;
        for (var index = 0; index < count; index++)
        {
            var kind = index % 3 == 2 ? null : index % 3 == 1 ? "Percentage" : "FixedAmount";
            await store.ApplyDiscountAsync(branch, device, employee, approver, new(1, Guid.NewGuid().ToString("D"), session, await Version(), line, kind, kind is null ? null : kind == "Percentage" ? 25 : 20), clock.Advance(), () => true);
        }
        if (count > 0)
        {
            await store.ApplyDiscountAsync(branch, device, employee, approver, new(1, Guid.NewGuid().ToString("D"), session, await Version(), null, "FixedAmount", 10), clock.Advance(), () => true);
            for (var index = 0; index < count; index++)
                await store.OverrideItemPriceAsync(branch, device, employee, approver, new(1, Guid.NewGuid().ToString("D"), session, await Version(), line, index % 2 == 0 ? 0 : 150, "Recorded price reason"), clock.Advance(), () => true);
        }
        var requested = new Dictionary<string, int> { [line] = 2 };
        if (!await store.ExecuteAtomicallyAsync((transaction, token) => transaction.TryReserveCancellationAsync(branch, session, "ADJUST-D06", requested, token, "Recorded item cancellation"), default)) throw new InvalidOperationException();
        if (await store.QueueCancellationInspectionAsync(branch, "ADJUST-D06", clock.Advance(), default) is null) throw new InvalidOperationException();
        CancellationProductionCheck[] counts = [new(line, 2, 0, 0, 0)];
        if (!await store.RecordCancellationProductionAsync(branch, "ADJUST-D06", employee, clock.Advance(), counts, default) || await store.ConfirmCancellationAsync(branch, "ADJUST-D06", employee, clock.Advance(), counts, new HashSet<string> { "ITEM-1" }, default) is null) throw new InvalidOperationException();
        await store.CancelBillAsync(branch, device, employee, approver, new(1, CancelledBillEventFixture.RequestId, session, await Version(), "Recorded adjustment finalization"), clock.Advance(), () => true);
    }
    private sealed class Clock : IBranchClock
    {
        public DateTimeOffset UtcNow { get; private set; } = DateTimeOffset.UtcNow;
        public DateTimeOffset Advance() => UtcNow = UtcNow.AddMilliseconds(10);
    }
}

using Pos.Application.Orders;
using Pos.Application.TableSessions;
using Pos.Application.Time;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Contracts.Ordering;
using Pos.Domain.TableSessions;

internal static class CashPriceHistoryFixture
{
    public static async Task SeedAsync(string database, string branch, string employee, string approver, string mode)
    {
        const string session = "CASH-PRICE-SESSION", device = "CASH-PRICE-DEVICE", order = "CASH-PRICE-ORDER";
        var clock = new Clock(); var store = new SqliteTableSessionCommandStore(database); var commands = new TableSessionCommandService(store, clock);
        BranchCommandMetadata Metadata(string request) => new(request, branch, device, employee, TableSessionId.From(session), clock.Advance());
        static void Accepted(BranchCommandReceipt receipt) { if (receipt.Outcome != BranchCommandOutcome.BranchAccepted) throw new InvalidOperationException("Cash price fixture rejected."); }
        async Task<long> Version() => (await store.ExecuteAtomicallyAsync((transaction, token) => transaction.FindSessionAsync(branch, TableSessionId.From(session), token), default) ?? throw new InvalidOperationException()).Version;
        var day = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeBySystemTimeZoneId(clock.UtcNow, "Asia/Bangkok").DateTime);
        await store.ExecuteStoreLifecycleAsync(branch, new("CASH-PRICE-OPEN-STORE", "CASH-PRICE-STORE", "CASH-PRICE-SHIFT", StoreLifecycleAction.OpenStore, 500, new(employee, device, clock.Advance(), day)));
        Accepted(await commands.OpenTableAsync(new(Metadata("CASH-PRICE-OPEN"), TableId.From("A01"))));
        var count = mode == "Empty" ? 0 : mode.StartsWith("Paging", StringComparison.Ordinal) ? 11 : mode == "Replacement" ? 3 : 1;
        var draft = Guid.NewGuid().ToString("D"); string? previous = null;
        for (var i = 0; i < count; i++)
        {
            var command = new BranchDraftPriceCommand(1, Guid.NewGuid().ToString("D"), session, await Version(), draft, "ITEM-1", previous, i % 2 == 0 ? 0 : 150, "Recorded cash draft");
            await store.AuthorizeDraftPriceAsync(branch, device, employee, approver, command, clock.Advance(), () => true); previous = command.CommandRequestId;
        }
        Accepted(await commands.SubmitOrderAsync(new(Metadata(order), "CASH-PRICE-BATCH", [new SubmitOrderLine("ITEM-1", 2, FulfillmentType.DineIn, "Recorded price target", priceAuthorizationId: previous), new SubmitOrderLine("ITEM-1", 1, FulfillmentType.Takeaway, "Paid sibling")])));
        var line = $"{branch}:{order}:line:1";
        for (var i = 0; i < count; i++)
        {
            var kind = i % 3 == 2 ? null : "FixedAmount";
            await store.ApplyDiscountAsync(branch, device, employee, approver, new(1, Guid.NewGuid().ToString("D"), session, await Version(), i == 1 ? null : line, kind, kind is null ? null : 10), clock.Advance(), () => true);
            await store.OverrideItemPriceAsync(branch, device, employee, approver, new(1, Guid.NewGuid().ToString("D"), session, await Version(), line, i % 2 == 0 ? 0 : 150, "Recorded cash price"), clock.Advance(), () => true);
        }
        if (mode == "CancelledTarget")
        {
            if (!await store.ExecuteAtomicallyAsync((transaction, token) => transaction.TryReserveCancellationAsync(branch, session, "CASH-PRICE-D06", new Dictionary<string, int> { [line] = 2 }, token, "Recorded cancellation"), default)) throw new InvalidOperationException();
            if (await store.QueueCancellationInspectionAsync(branch, "CASH-PRICE-D06", clock.Advance(), default) is null) throw new InvalidOperationException();
            CancellationProductionCheck[] counts = [new(line, 2, 0, 0, 0)];
            if (!await store.RecordCancellationProductionAsync(branch, "CASH-PRICE-D06", employee, clock.Advance(), counts, default) || await store.ConfirmCancellationAsync(branch, "CASH-PRICE-D06", employee, clock.Advance(), counts, new HashSet<string> { "ITEM-1" }, default) is null) throw new InvalidOperationException();
        }
        var pay = await commands.RequestPaymentAsync(new(Metadata("CASH-PRICE-PAY"), await Version())); Accepted(pay);
        _ = await store.CompleteCashSaleAsync(branch, session, "CASH-PRICE-HISTORY", employee, device, clock.Advance(), pay.TableVersion!.Value, 10000, default) ?? throw new InvalidOperationException("Cash price capture failed.");
    }
    private sealed class Clock : IBranchClock
    {
        public DateTimeOffset UtcNow { get; private set; } = DateTimeOffset.UtcNow;
        public DateTimeOffset Advance() => UtcNow = UtcNow.AddMilliseconds(10);
    }
}

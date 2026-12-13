using Pos.Application.Orders;
using Pos.Application.TableSessions;
using Pos.Application.Time;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Contracts.Ordering;
using Pos.Domain.TableSessions;

// Only the disposable Branch host writes synthetic authorization evidence. No dispatcher is used.
internal static class CancelledBillDraftPriceFixture
{
    public static async Task SeedAsync(string database, string branch, string employee, string approver, string mode)
    {
        const string session = "CANCEL-DRAFT-SESSION", device = "DRAFT-HISTORY-DEVICE", order = "DRAFT-HISTORY-ORDER";
        var clock = new Clock(); var store = new SqliteTableSessionCommandStore(database); var commands = new TableSessionCommandService(store, clock);
        BranchCommandMetadata Metadata(string request) => new(request, branch, device, employee, TableSessionId.From(session), clock.Advance());
        static void Accepted(BranchCommandReceipt value) { if (value.Outcome != BranchCommandOutcome.BranchAccepted) throw new InvalidOperationException("Draft history fixture command rejected."); }
        async Task<long> Version() => (await store.ExecuteAtomicallyAsync((transaction, token) => transaction.FindSessionAsync(branch, TableSessionId.From(session), token), default) ?? throw new InvalidOperationException()).Version;
        Accepted(await commands.OpenTableAsync(new(Metadata("DRAFT-HISTORY-OPEN"), TableId.From("A01"))));
        var count = mode == "Empty" ? 0 : mode == "Paging" ? 11 : mode == "Replacement" ? 3 : 1;
        var draft = Guid.NewGuid().ToString("D"); string? previous = null;
        for (var i = 0; i < count; i++)
        {
            var request = new BranchDraftPriceCommand(1, Guid.NewGuid().ToString("D"), session, await Version(), draft, "ITEM-1", previous, i % 2 == 0 ? 0 : 150, "Recorded draft reason");
            await store.AuthorizeDraftPriceAsync(branch, device, employee, approver, request, clock.Advance(), () => true); previous = request.CommandRequestId;
        }
        if (previous is not null && mode != "Unsubmitted")
        {
            Accepted(await commands.SubmitOrderAsync(new(Metadata(order), "DRAFT-HISTORY-BATCH", [new SubmitOrderLine("ITEM-1", 2, FulfillmentType.DineIn, "Recorded draft item", priceAuthorizationId: previous)])));
            var line = $"{branch}:{order}:line:1";
            if (mode == "LaterPrice") await store.OverrideItemPriceAsync(branch, device, employee, approver, new(1, Guid.NewGuid().ToString("D"), session, await Version(), line, 7, "Later committed price"), clock.Advance(), () => true);
            if (!await store.ExecuteAtomicallyAsync((transaction, token) => transaction.TryReserveCancellationAsync(branch, session, "DRAFT-HISTORY-D06", new Dictionary<string, int> { [line] = 2 }, token, "Recorded cancellation"), default)) throw new InvalidOperationException();
            if (await store.QueueCancellationInspectionAsync(branch, "DRAFT-HISTORY-D06", clock.Advance(), default) is null) throw new InvalidOperationException();
            CancellationProductionCheck[] counts = [new(line, 2, 0, 0, 0)];
            if (!await store.RecordCancellationProductionAsync(branch, "DRAFT-HISTORY-D06", employee, clock.Advance(), counts, default) || await store.ConfirmCancellationAsync(branch, "DRAFT-HISTORY-D06", employee, clock.Advance(), counts, new HashSet<string> { "ITEM-1" }, default) is null) throw new InvalidOperationException();
        }
        await store.CancelBillAsync(branch, device, employee, approver, new(1, CancelledBillEventFixture.RequestId, session, await Version(), "Recorded draft finalization"), clock.Advance(), () => true);
    }
    private sealed class Clock : IBranchClock
    {
        public DateTimeOffset UtcNow { get; private set; } = DateTimeOffset.UtcNow;
        public DateTimeOffset Advance() => UtcNow = UtcNow.AddMilliseconds(10);
    }
}

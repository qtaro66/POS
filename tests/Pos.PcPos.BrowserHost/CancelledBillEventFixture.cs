using Pos.Application.Orders;
using Pos.Application.TableSessions;
using Pos.Application.Time;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Contracts.Ordering;
using Pos.Domain.TableSessions;

// Synthetic evidence is written only by the disposable Branch host before serving requests.
internal static class CancelledBillEventFixture
{
    public const string RequestId = "11111111-2222-4333-8444-555555555555";
    public static async Task SeedAsync(string database, string branch, string employee, string approver, bool paging, int orderCount = 1)
    {
        const string session = "CANCEL-EVENT-SESSION", device = "CANCEL-EVENT-DEVICE", order = "CANCEL-EVENT-ORDER";
        var clock = new Clock(); var store = new SqliteTableSessionCommandStore(database); var commands = new TableSessionCommandService(store, clock);
        BranchCommandMetadata Metadata(string request) => new(request, branch, device, employee, TableSessionId.From(session), clock.Advance());
        static void Accepted(BranchCommandReceipt receipt) { if (receipt.Outcome != BranchCommandOutcome.BranchAccepted) throw new InvalidOperationException("Cancelled history fixture command rejected."); }
        Accepted(await commands.OpenTableAsync(new(Metadata("CANCEL-EVENT-OPEN"), TableId.From("A01"))));
        if (paging)
        {
            string? previous = null; var draft = Guid.NewGuid().ToString("D");
            for (var index = 0; index < 23; index++)
            {
                var command = new BranchDraftPriceCommand(1, Guid.NewGuid().ToString("D"), session, index + 1, draft, "ITEM-1", previous, 20 + index, "Recorded event " + index);
                await store.AuthorizeDraftPriceAsync(branch, device, employee, approver, command, clock.Advance(), () => true); previous = command.CommandRequestId;
            }
        }
        var requested = new Dictionary<string, int>();
        for (var index = 0; index < orderCount; index++)
        {
            var request = index == 0 ? order : order + "-" + index;
            Accepted(await commands.SubmitOrderAsync(new(Metadata(request), index == 0 ? "CANCEL-EVENT-BATCH" : "CANCEL-EVENT-BATCH-" + index, [new SubmitOrderLine("ITEM-1", 2, FulfillmentType.DineIn, "Recorded cancelled item")])));
            requested.Add($"{branch}:{request}:line:1", 2);
        }
        if (requested.Count > 0)
        {
            if (!await store.ExecuteAtomicallyAsync((transaction, token) => transaction.TryReserveCancellationAsync(branch, session, "CANCEL-EVENT-CHECK", requested, token, "Recorded D06 reason"), default)) throw new InvalidOperationException("Cancelled history fixture reservation failed.");
            if (await store.QueueCancellationInspectionAsync(branch, "CANCEL-EVENT-CHECK", clock.Advance(), default) is null) throw new InvalidOperationException("Cancelled history fixture inspection failed.");
            CancellationProductionCheck[] counts = requested.Keys.Select(line => new CancellationProductionCheck(line, 2, 0, 0, 0)).ToArray();
            if (!await store.RecordCancellationProductionAsync(branch, "CANCEL-EVENT-CHECK", employee, clock.Advance(), counts, default) || await store.ConfirmCancellationAsync(branch, "CANCEL-EVENT-CHECK", employee, clock.Advance(), counts, new HashSet<string> { "ITEM-1" }, default) is null) throw new InvalidOperationException("Cancelled history fixture D06 confirmation failed.");
        }
        var current = await store.ExecuteAtomicallyAsync((transaction, token) => transaction.FindSessionAsync(branch, TableSessionId.From(session), token), default) ?? throw new InvalidOperationException("Missing cancelled history fixture session.");
        await store.CancelBillAsync(branch, device, employee, approver, new(1, RequestId, session, current.Version, "Recorded whole-bill finalization"), clock.Advance(), () => true);
    }
    private sealed class Clock : IBranchClock
    {
        public DateTimeOffset UtcNow { get; private set; } = DateTimeOffset.UtcNow;
        public DateTimeOffset Advance() => UtcNow = UtcNow.AddMilliseconds(10);
    }
}

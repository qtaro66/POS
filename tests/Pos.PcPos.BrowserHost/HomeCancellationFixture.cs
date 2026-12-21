using Pos.Application.Orders;
using Pos.Application.TableSessions;
using Pos.Application.Time;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Domain.TableSessions;

// Disposable BrowserTest-only setup, before serving requests; all writes use Branch domain commands.
internal static class HomeCancellationFixture
{
    public const string RequestId = "HOME-CANCELLATION-REQUEST";
    public const string SessionId = "HOME-CANCELLATION-SESSION";
    public static async Task SeedAsync(string database, string branch, string employee, string mode)
    {
        if (mode == "Empty") return;
        var store = new SqliteTableSessionCommandStore(database);
        var existing = await store.ExecuteAtomicallyAsync((transaction, token) => transaction.FindSessionAsync(branch, TableSessionId.From(SessionId), token), default);
        if (existing is not null) return;
        var clock = new Clock(mode == "OperationalCarryover"); var commands = new TableSessionCommandService(store, clock);
        BranchCommandMetadata Metadata(string request) => new(request, branch, "HOME-CANCELLATION-DEVICE", employee, TableSessionId.From(SessionId), clock.UtcNow);
        Accepted(await commands.OpenTableAsync(new(Metadata("HOME-CANCELLATION-OPEN"), TableId.From("A01"))));
        const string order = "HOME-CANCELLATION-ORDER";
        Accepted(await commands.SubmitOrderAsync(new(Metadata(order), "HOME-CANCELLATION-BATCH", [new("ITEM-1", 2, FulfillmentType.DineIn, "Home cancellation queue fixture")])));
        var line = branch + ":" + order + ":line:1";
        if (!await store.ExecuteAtomicallyAsync((transaction, token) => transaction.TryReserveCancellationAsync(branch, SessionId, RequestId, new Dictionary<string, int> { [line] = 2 }, token, "Original Home cancellation reason"), default))
            throw new InvalidOperationException("Home cancellation fixture reservation failed.");
        if (mode is "Requested" or "Inspection") return;
        if (await store.QueueCancellationInspectionAsync(branch, RequestId, clock.UtcNow, default) is null)
            throw new InvalidOperationException("Home cancellation fixture inspection failed.");
        if (mode is "Record" or "OwnerSwitch") return;
        if (!await store.RecordCancellationProductionAsync(branch, RequestId, employee, clock.UtcNow, [new(line, 2, 0, 0, 0)], default))
            throw new InvalidOperationException("Home cancellation fixture production failed.");
    }
    private static void Accepted(BranchCommandReceipt receipt)
    {
        if (receipt.Outcome != BranchCommandOutcome.BranchAccepted) throw new InvalidOperationException("Home cancellation fixture command rejected.");
    }
    private sealed class Clock(bool carryover) : IBranchClock { public DateTimeOffset UtcNow => DateTimeOffset.UtcNow.AddDays(carryover ? -1 : 0); }
}

using Pos.Application.Orders;
using Pos.Application.TableSessions;
using Pos.Application.Time;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Domain.TableSessions;

// Synthetic setup uses existing domain commands before BrowserTest starts accepting requests.
internal static class HomePaymentAttentionFixture
{
    public static async Task SeedAsync(string database, string branch, string employee)
    {
        var clock = new Clock();
        var store = new SqliteTableSessionCommandStore(database);
        var commands = new TableSessionCommandService(store, clock);
        const string session = "HOME-PAYMENT-SESSION";
        var existing = await store.ExecuteAtomicallyAsync((transaction, token) =>
            transaction.FindSessionAsync(branch, TableSessionId.From(session), token), default);
        if (existing is not null)
        {
            if (existing.Status != TableSessionStatus.PaymentPending)
                throw new InvalidOperationException("Unexpected persisted Home payment fixture state.");
            return;
        }
        BranchCommandMetadata Metadata(string request) => new(request, branch, "HOME-PAYMENT-DEVICE", employee,
            TableSessionId.From(session), clock.UtcNow);
        Accepted(await commands.OpenTableAsync(new(Metadata("HOME-PAYMENT-OPEN"), TableId.From("A01"))));
        Accepted(await commands.SubmitOrderAsync(new(Metadata("HOME-PAYMENT-ORDER"), "HOME-PAYMENT-BATCH",
            [new("ITEM-1", 1, FulfillmentType.DineIn, "Home payment attention fixture")])));
        var current = await store.ExecuteAtomicallyAsync((transaction, token) =>
            transaction.FindSessionAsync(branch, TableSessionId.From(session), token), default)
            ?? throw new InvalidOperationException("Missing Home payment fixture session.");
        Accepted(await commands.RequestPaymentAsync(new(Metadata("HOME-PAYMENT-REQUEST"), current.Version)));
    }

    private static void Accepted(BranchCommandReceipt receipt)
    {
        if (receipt.Outcome != BranchCommandOutcome.BranchAccepted)
            throw new InvalidOperationException("Home payment fixture command rejected: " + receipt.ErrorCode);
    }

    private sealed class Clock : IBranchClock { public DateTimeOffset UtcNow => DateTimeOffset.UtcNow; }
}

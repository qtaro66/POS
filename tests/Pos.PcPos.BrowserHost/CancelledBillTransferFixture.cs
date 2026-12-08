using Pos.Application.Orders;
using Pos.Application.TableSessions;
using Pos.Application.Time;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Contracts.Ordering;
using Pos.Domain.TableSessions;

// Only the disposable Branch host writes synthetic transfer/cancellation evidence.
internal static class CancelledBillTransferFixture
{
    public static async Task SeedAsync(string database, string branch, string employee, string approver, bool incoming, int count)
    {
        const string source = "CANCEL-TRANSFER-SOURCE", destination = "CANCEL-TRANSFER-DEST", device = "TRANSFER-FIXTURE-DEVICE";
        var store = new SqliteTableSessionCommandStore(database); var clock = new Clock(); var commands = new TableSessionCommandService(store, clock);
        BranchCommandMetadata Metadata(string request, string session) => new(request, branch, device, employee, TableSessionId.From(session), clock.Advance());
        static void Accepted(BranchCommandReceipt value) { if (value.Outcome != BranchCommandOutcome.BranchAccepted) throw new InvalidOperationException("Synthetic transfer command rejected."); }
        Accepted(await commands.OpenTableAsync(new(Metadata("TRANSFER-OPEN-S", source), TableId.From("A01"))));
        Accepted(await commands.OpenTableAsync(new(Metadata("TRANSFER-OPEN-D", destination), TableId.From("A02"))));
        Accepted(await commands.SubmitOrderAsync(new(Metadata("TRANSFER-ORDER", source), "TRANSFER-BATCH", [new SubmitOrderLine("ITEM-1", count + 2, FulfillmentType.DineIn, "Recorded transfer note")])));
        var line = $"{branch}:TRANSFER-ORDER:line:1";
        var destinationLines = new Dictionary<string, int>();
        for (var index = 0; index < count; index++)
        {
            var s = await store.ExecuteAtomicallyAsync((transaction, token) => transaction.FindSessionAsync(branch, TableSessionId.From(source), token), default) ?? throw new InvalidOperationException();
            var d = await store.ExecuteAtomicallyAsync((transaction, token) => transaction.FindSessionAsync(branch, TableSessionId.From(destination), token), default) ?? throw new InvalidOperationException();
            var request = new BranchTransferItemsRequest(1, Guid.NewGuid().ToString("D"), source, s.Version, destination, d.Version, "Recorded transfer reason", [new(line, 1, 0)], null);
            var preview = await store.PreviewTransferItemsAsync(branch, device, employee, request, clock.Advance());
            var receipt = await store.TransferItemsAsync(branch, device, employee, request with { PreviewToken = preview.PreviewToken }, clock.Advance());
            destinationLines.Add(receipt.Preview.Lines.Single().DestinationOrderLineId, 1);
        }
        var subject = incoming ? destination : source;
        var requested = incoming ? destinationLines : new Dictionary<string, int> { [line] = 2 };
        if (requested.Count > 0)
        {
            if (!await store.ExecuteAtomicallyAsync((transaction, token) => transaction.TryReserveCancellationAsync(branch, subject, "TRANSFER-D06", requested, token, "Recorded item cancellation"), default)) throw new InvalidOperationException();
            if (await store.QueueCancellationInspectionAsync(branch, "TRANSFER-D06", clock.Advance(), default) is null) throw new InvalidOperationException();
            var counts = requested.Select(item => new CancellationProductionCheck(item.Key, item.Value, 0, 0, 0)).ToArray();
            if (!await store.RecordCancellationProductionAsync(branch, "TRANSFER-D06", employee, clock.Advance(), counts, default) || await store.ConfirmCancellationAsync(branch, "TRANSFER-D06", employee, clock.Advance(), counts, new HashSet<string> { "ITEM-1" }, default) is null) throw new InvalidOperationException();
        }
        var final = await store.ExecuteAtomicallyAsync((transaction, token) => transaction.FindSessionAsync(branch, TableSessionId.From(subject), token), default) ?? throw new InvalidOperationException();
        await store.CancelBillAsync(branch, device, employee, approver, new(1, CancelledBillEventFixture.RequestId, subject, final.Version, "Recorded transfer finalization"), clock.Advance(), () => true);
    }
    private sealed class Clock : IBranchClock
    {
        public DateTimeOffset UtcNow { get; private set; } = DateTimeOffset.UtcNow;
        public DateTimeOffset Advance() => UtcNow = UtcNow.AddMilliseconds(10);
    }
}

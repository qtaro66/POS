using Pos.Application.Orders;
using Pos.Application.TableSessions;
using Pos.Application.Time;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Contracts.Ordering;
using Pos.Domain.TableSessions;

// Only the disposable Branch host writes synthetic transfer/cash evidence.
internal static class CashTransferFixture
{
    public static async Task SeedAsync(string database, string branch, string employee, string approver, string mode)
    {
        var incoming = mode is "Incoming" or "PagingIncoming"; var count = mode == "Empty" ? 0 : mode.StartsWith("Paging", StringComparison.Ordinal) ? 11 : 1;
        const string source = "CASH-TRANSFER-SOURCE", destination = "CASH-TRANSFER-DEST", device = "TRANSFER-FIXTURE-DEVICE";
        var store = new SqliteTableSessionCommandStore(database); var clock = new Clock(); var commands = new TableSessionCommandService(store, clock);
        BranchCommandMetadata Metadata(string request, string session) => new(request, branch, device, employee, TableSessionId.From(session), clock.Advance());
        static void Accepted(BranchCommandReceipt value) { if (value.Outcome != BranchCommandOutcome.BranchAccepted) throw new InvalidOperationException("Synthetic transfer command rejected."); }
        var day = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeBySystemTimeZoneId(clock.UtcNow, "Asia/Bangkok").DateTime);
        await store.ExecuteStoreLifecycleAsync(branch, new("TRANSFER-OPEN-STORE", "TRANSFER-STORE", "TRANSFER-SHIFT", StoreLifecycleAction.OpenStore, 500, new(employee, device, clock.Advance(), day)));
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
        if (mode == "CancelledTarget")
        {
            var requested = new Dictionary<string, int> { [line] = 2 };
            if (!await store.ExecuteAtomicallyAsync((transaction, token) => transaction.TryReserveCancellationAsync(branch, subject, "TRANSFER-D06", requested, token, "Recorded item cancellation"), default)) throw new InvalidOperationException();
            if (await store.QueueCancellationInspectionAsync(branch, "TRANSFER-D06", clock.Advance(), default) is null) throw new InvalidOperationException();
            var counts = new[] { new CancellationProductionCheck(line, 2, 0, 0, 0) };
            if (!await store.RecordCancellationProductionAsync(branch, "TRANSFER-D06", employee, clock.Advance(), counts, default) || await store.ConfirmCancellationAsync(branch, "TRANSFER-D06", employee, clock.Advance(), counts, new HashSet<string> { "ITEM-1" }, default) is null) throw new InvalidOperationException();
            Accepted(await commands.SubmitOrderAsync(new(Metadata("TRANSFER-PAID-SIBLING", subject), "TRANSFER-PAID-BATCH", [new SubmitOrderLine("ITEM-1", 1, FulfillmentType.Takeaway, "Paid sibling")])));
        }
        var final = await store.ExecuteAtomicallyAsync((transaction, token) => transaction.FindSessionAsync(branch, TableSessionId.From(subject), token), default) ?? throw new InvalidOperationException();
        var pay = await commands.RequestPaymentAsync(new(Metadata("TRANSFER-PAY", subject), final.Version)); Accepted(pay);
        _ = await store.CompleteCashSaleAsync(branch, subject, "CASH-TRANSFER-HISTORY", employee, device, clock.Advance(), pay.TableVersion!.Value, 10000, default) ?? throw new InvalidOperationException("Cash transfer capture failed.");
    }
    private sealed class Clock : IBranchClock
    {
        public DateTimeOffset UtcNow { get; private set; } = DateTimeOffset.UtcNow;
        public DateTimeOffset Advance() => UtcNow = UtcNow.AddMilliseconds(10);
    }
}

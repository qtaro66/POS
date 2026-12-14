using Microsoft.Data.Sqlite;
using Pos.Application.Orders;
using Pos.Application.TableSessions;
using Pos.Application.Time;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Contracts.Ordering;
using Pos.Domain.TableSessions;

// Only the isolated Branch process writes these real synthetic commands/snapshots.
internal static class TableChangeHistoryFixture
{
    public static async Task SeedAsync(string database, string branch, string employee, string approver, string mode)
    {
        const string session = "CHANGE-HISTORY-SESSION", device = "CHANGE-HISTORY-DEVICE", order = "CHANGE-ORDER";
        var cancelled = mode.StartsWith("Cancelled", StringComparison.Ordinal); var count = mode.Contains("Print", StringComparison.Ordinal) ? 1 : mode.EndsWith("Empty", StringComparison.Ordinal) ? 0 : mode.EndsWith("Paging", StringComparison.Ordinal) || mode == "LatePage" ? 11 : 1;
        var emptySnapshot = mode.EndsWith("EmptySnapshot", StringComparison.Ordinal); var store = new SqliteTableSessionCommandStore(database); var clock = new Clock(); var commands = new TableSessionCommandService(store, clock);
        BranchCommandMetadata Metadata(string id, string subject = session) => new(id, branch, device, employee, TableSessionId.From(subject), clock.Advance());
        static void Accepted(BranchCommandReceipt r) { if (r.Outcome != BranchCommandOutcome.BranchAccepted) throw new InvalidOperationException("Synthetic table change rejected."); }
        async Task Submit() => Accepted(await commands.SubmitOrderAsync(new(Metadata(order), "CHANGE-BATCH", [new SubmitOrderLine("ITEM-1", 3, FulfillmentType.DineIn, "Recorded table move note", [new("PRICE-TOP", "OPT-PRICE", 1)])])));
        Accepted(await commands.OpenTableAsync(new(Metadata("CHANGE-OPEN"), TableId.From("A01"))));
        if (!emptySnapshot) await Submit();
        for (var i = 0; i < count; i++)
        {
            var state = await store.ExecuteAtomicallyAsync((tx, t) => tx.FindSessionAsync(branch, TableSessionId.From(session), t), default) ?? throw new InvalidOperationException();
            Accepted(await commands.ChangeTableAsync(new(Metadata("RECORDED-TABLE-MOVE-" + i), state.Version, TableId.From(i % 2 == 0 ? "A02" : "A01"), "Recorded table change reason", emptySnapshot ? [] : [new(branch + ":" + order + ":line:1", 1)])));
        }
        if (emptySnapshot) await Submit();
        if (cancelled)
        {
            var quantities = new Dictionary<string, int> { [branch + ":" + order + ":line:1"] = 3 }; const string cancellation = "CHANGE-D06";
            if (!await store.ExecuteAtomicallyAsync((tx, t) => tx.TryReserveCancellationAsync(branch, session, cancellation, quantities, t, "Recorded item cancellation"), default)) throw new InvalidOperationException();
            if (await store.QueueCancellationInspectionAsync(branch, cancellation, clock.Advance(), default) is null) throw new InvalidOperationException();
            var checks = quantities.Select(q => new CancellationProductionCheck(q.Key, q.Value, 0, 0, 0)).ToArray();
            if (!await store.RecordCancellationProductionAsync(branch, cancellation, employee, clock.Advance(), checks, default) || await store.ConfirmCancellationAsync(branch, cancellation, employee, clock.Advance(), checks, new HashSet<string> { "ITEM-1" }, default) is null) throw new InvalidOperationException();
            var state = await store.ExecuteAtomicallyAsync((tx, t) => tx.FindSessionAsync(branch, TableSessionId.From(session), t), default) ?? throw new InvalidOperationException();
            await store.CancelBillAsync(branch, device, employee, approver, new(1, CancelledBillEventFixture.RequestId, session, state.Version, "Recorded finalization"), clock.Advance(), () => true);
        }
        else
        {
            var day = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeBySystemTimeZoneId(clock.UtcNow, "Asia/Bangkok").DateTime);
            await store.ExecuteStoreLifecycleAsync(branch, new("CHANGE-OPEN-STORE", "CHANGE-STORE", "CHANGE-SHIFT", StoreLifecycleAction.OpenStore, 100, new(employee, device, clock.Advance(), day)));
            var state = await store.ExecuteAtomicallyAsync((tx, t) => tx.FindSessionAsync(branch, TableSessionId.From(session), t), default) ?? throw new InvalidOperationException();
            var payment = await commands.RequestPaymentAsync(new(Metadata("CHANGE-PAY"), state.Version)); Accepted(payment);
            _ = await store.CompleteCashSaleAsync(branch, session, "CASH-TABLE-CHANGE-HISTORY", employee, device, clock.Advance(), payment.TableVersion!.Value, 10000, default) ?? throw new InvalidOperationException();
        }
        if (mode.Contains("PrintCopy", StringComparison.Ordinal))
        { await TableChangeCopyFixture.SeedAsync(database, branch, employee, mode[(mode.IndexOf("PrintCopy", StringComparison.Ordinal) + 9)..]); }
        else if (mode.Contains("Print", StringComparison.Ordinal) && !mode.EndsWith("Queued", StringComparison.Ordinal) && !mode.EndsWith("EmptySnapshot", StringComparison.Ordinal))
        { await CashTransferPrintFixture.SeedAsync(database, branch, mode.EndsWith("Paging", StringComparison.Ordinal) || mode.EndsWith("LateAttempts", StringComparison.Ordinal) ? 21 : 1); }
        if (mode.EndsWith("Reuse", StringComparison.Ordinal))
        {
            Accepted(await commands.OpenTableAsync(new(Metadata("CHANGE-REUSE", "CHANGE-REPLACEMENT"), TableId.From("A02"))));
            await using var c = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = database, Pooling = false }.ToString()); await c.OpenAsync(); using var q = c.CreateCommand();
            q.CommandText = "UPDATE order_lines SET display_name='PRIVATE-CURRENT'; UPDATE master_data_sellable_items SET display_name='PRIVATE-CATALOG';"; await q.ExecuteNonQueryAsync();
        }
    }
    private sealed class Clock : IBranchClock { public DateTimeOffset UtcNow { get; private set; } = DateTimeOffset.UtcNow; public DateTimeOffset Advance() => UtcNow = UtcNow.AddMilliseconds(10); }
}

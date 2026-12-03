using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Persistence.Tests;

public sealed partial class SqliteCashHistoryQueryTests
{
    [Fact]
    public async Task Criteria_echoes_normalized_defaults_and_all_selected_fields_even_on_empty_pages_without_writes()
    {
        await Seed("one"); var store = await Store(); var before = await Fingerprint();
        var all = await store.ReadCashHistoryPageAsync("branch", Now, new());
        Assert.Single(all.Items);
        Assert.Equal(new CashHistoryCriteria(null, null, null, null, null, "All", "All", 20), all.Criteria);
        var query = new CashHistoryQuery("2026-11-24", "NO-MATCH-%_", "session-one", "Cash", "Completed", 7,
            TableId: "OLD-TABLE", OrderBatchId: "OLD-ORDER");
        var empty = await store.ReadCashHistoryPageAsync("branch", Now, query);
        Assert.Empty(empty.Items); Assert.Null(empty.NextCursor);
        Assert.Equal(new CashHistoryCriteria("2026-11-24", "NO-MATCH-%_", "session-one", "OLD-TABLE", "OLD-ORDER", "Cash", "Completed", 7), empty.Criteria);
        Assert.Equal(before, await Fingerprint());
    }

    [Fact]
    public async Task Criteria_preserves_implicit_requested_day_and_explicit_filters_across_midnight_restart_and_cursor()
    {
        await Seed("one"); await Seed("two"); var store = await Store();
        var query = new CashHistoryQuery(ReceiptNumber: "TEST-", PaymentMethod: "Cash", Status: "Completed", Limit: 1);
        var first = await store.ReadCashHistoryPageAsync("branch", Now, query);
        Assert.NotNull(first.NextCursor); Assert.NotNull(first.Criteria); Assert.Null(first.Criteria.BusinessDate);
        var restarted = new SqliteTableSessionCommandStore(_path); var before = await Fingerprint();
        var next = await restarted.ReadCashHistoryPageAsync("branch", Now.AddDays(1), query with { Cursor = first.NextCursor });
        Assert.Single(next.Items); Assert.Null(next.NextCursor); Assert.Equal(first.Criteria, next.Criteria);
        Assert.Equal(first.BusinessDate, next.BusinessDate); Assert.Equal(before, await Fingerprint());
        await Assert.ThrowsAsync<ArgumentException>(() => restarted.ReadCashHistoryPageAsync("branch", Now, query with { ReceiptNumber = "OTHER", Cursor = first.NextCursor }));
    }
}

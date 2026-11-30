using System.Globalization;
using Microsoft.Data.Sqlite;
using Pos.Branch.Infrastructure.Sqlite;

// Disposable BrowserTest setup only, before the host accepts requests.
internal static class KitchenReprintHistoryFixture
{
    internal static async Task SeedAsync(string database, string branch, string requester, string approver)
    {
        string snapshot, line, job;
        await using (var connection = new SqliteConnection(new SqliteConnectionStringBuilder
        { DataSource = database, Mode = SqliteOpenMode.ReadOnly, Pooling = false }.ToString()))
        {
            await connection.OpenAsync();
            using var query = connection.CreateCommand();
            query.CommandText = """
                SELECT source.snapshot_id,json_extract(source.content_json,'$.lines[0].orderLineId'),job.print_job_id
                FROM production_order_snapshots source
                JOIN cash_sales sale ON sale.branch_id=source.branch_id AND sale.table_session_id=source.table_session_id
                JOIN print_jobs job ON job.snapshot_id=source.snapshot_id AND job.is_reprint=0
                WHERE source.branch_id=$branch AND sale.request_id='HISTORY-CASH-ONE' LIMIT 1;
                """;
            query.Parameters.AddWithValue("$branch", branch);
            await using var reader = await query.ExecuteReaderAsync();
            if (!await reader.ReadAsync()) { throw new InvalidOperationException("Missing original copy history fixture source."); }
            snapshot = reader.GetString(0); line = reader.GetString(1); job = reader.GetString(2);
        }
        var store = new SqliteTableSessionCommandStore(database);
        var now = DateTimeOffset.UtcNow;
        for (var index = 1; index <= 23; index++)
        {
            var commandId = "00000000-0000-4000-8000-" + index.ToString("D12", CultureInfo.InvariantCulture);
            var receipt = await store.WriteKitchenReprintAsync(branch,
                new(commandId, "HISTORY-CASH-ONE", snapshot, line, job, "TEST-HISTORY-REPRINT-DEVICE", requester, approver,
                    "Fixture kitchen copy " + index.ToString("D2", CultureInfo.InvariantCulture) + " <b>plain text</b>",
                    now.AddSeconds(-index)));
            if (receipt is null) { throw new InvalidOperationException("Failed to seed kitchen copy history."); }
        }
    }
}

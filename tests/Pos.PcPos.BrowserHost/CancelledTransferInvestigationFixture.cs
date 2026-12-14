using Microsoft.Data.Sqlite;
using Pos.Application.TableSessions;
using Pos.Application.Time;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Domain.TableSessions;

// Seeds only synthetic Branch-owned ledger evidence; it never sends a document.
internal static class CancelledTransferInvestigationFixture
{
    public static async Task SeedAsync(string database, string branch, string employee, string mode)
    {
        if (mode == "QueuedOriginal") return;
        // This existing helper operates on transfer notice ledgers, without a cash sale.
        await CashTransferCopyFixture.SeedAsync(database, branch, employee, mode);
        if (mode == "TableReuse")
        {
            var metadata = new BranchCommandMetadata("REUSE-CANCELLED", branch, "REUSE-FIXTURE", employee, TableSessionId.From("NEW-CANCELLED-ROUND"), DateTimeOffset.UtcNow);
            var result = await new TableSessionCommandService(new SqliteTableSessionCommandStore(database), new Clock()).OpenTableAsync(new(metadata, TableId.From("A01")));
            if (result.Outcome != BranchCommandOutcome.BranchAccepted) throw new InvalidOperationException("Synthetic table reuse rejected.");
        }
        if (mode != "PagingOriginal") return;
        await using var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = database, Pooling = false }.ToString()); await connection.OpenAsync();
        for (var index = 1; index < 21; index++)
        {
            using var append = connection.CreateCommand(); append.CommandText = """
                INSERT INTO transfer_notice_attempts(attempt_id,print_job_id,printer_id,lease_id,payload_sha256,status,first_byte_at,started_at,finished_at,automatic_retry_allowed,error_code)
                SELECT $id,print_job_id,printer_id,lease_id,payload_sha256,status,first_byte_at,started_at,finished_at,automatic_retry_allowed,error_code FROM transfer_notice_attempts ORDER BY rowid LIMIT 1;
                """;
            append.Parameters.AddWithValue("$id", "CANCEL-ORIGINAL-HISTORY-" + index); await append.ExecuteNonQueryAsync();
        }
    }
    private sealed class Clock : IBranchClock { public DateTimeOffset UtcNow => DateTimeOffset.UtcNow; }
}

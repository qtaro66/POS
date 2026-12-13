using Microsoft.Data.Sqlite;

// Disposable Branch-owned ledger evidence only; no renderer, adapter or hardware.
internal static class CashTransferPrintFixture
{
    public static async Task SeedAsync(string database, string branch, int count)
    {
        await TransferNoticeBrowserFixture.RecordOriginalUnknownAsync(database, branch);
        await using var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = database, Pooling = false }.ToString()); await connection.OpenAsync();
        for (var index = 1; index < count; index++)
        {
            using var command = connection.CreateCommand();
            command.CommandText = """
                INSERT INTO transfer_notice_attempts(attempt_id,print_job_id,printer_id,lease_id,payload_sha256,status,first_byte_at,started_at,finished_at,automatic_retry_allowed,error_code)
                SELECT $id,print_job_id,printer_id,lease_id,payload_sha256,status,first_byte_at,started_at,finished_at,automatic_retry_allowed,error_code
                FROM transfer_notice_attempts ORDER BY rowid LIMIT 1;
                """;
            command.Parameters.AddWithValue("$id", "CASH-NOTICE-HISTORY-" + index); await command.ExecuteNonQueryAsync();
        }
    }
}

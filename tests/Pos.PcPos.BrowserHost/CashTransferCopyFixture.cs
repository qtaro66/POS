using Microsoft.Data.Sqlite;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Printing.Abstractions;

// Disposable Branch-owned copies and ledger-only outcomes, never a physical send.
internal static class CashTransferCopyFixture
{
    public static async Task SeedAsync(string database, string branch, string employee, string mode)
    {
        await TransferNoticeBrowserFixture.RecordOriginalUnknownAsync(database, branch);
        await using var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = database, Pooling = false }.ToString()); await connection.OpenAsync();
        using var read = connection.CreateCommand(); read.CommandText = "SELECT request_id FROM transfer_items_commands WHERE branch_id=$branch LIMIT 1;"; read.Parameters.AddWithValue("$branch", branch); var transfer = (string)(await read.ExecuteScalarAsync() ?? throw new InvalidOperationException());
        using var original = connection.CreateCommand(); original.CommandText = "SELECT print_job_id FROM transfer_notice_outbox WHERE branch_id=$branch AND target_station_id IS NULL AND print_job_id NOT LIKE 'notice-copy:%' LIMIT 1;"; original.Parameters.AddWithValue("$branch", branch); var job = (string)(await original.ExecuteScalarAsync() ?? throw new InvalidOperationException());
        var count = mode == "Empty" ? 0 : mode == "PagingCopies" ? 21 : 1; string? copy = null;
        for (var index = 0; index < count; index++)
        {
            var receipt = await new SqliteTableSessionCommandStore(database).WriteNoticeReprintAsync(branch, new(Guid.NewGuid().ToString("D"), transfer, job, "COPY-FIXTURE-DEVICE", employee, "Recorded copy reason\nInspected original", true, true, DateTimeOffset.UtcNow.AddMilliseconds(index)));
            copy ??= receipt?.ReprintPrintJobId ?? throw new InvalidOperationException("Synthetic copy failed.");
        }
        if (mode is not ("Unknown" or "Incoming" or "PagingAttempts" or "LateAttempts" or "BranchRestart" or "StaffIsolation")) return;
        if (copy is null) throw new InvalidOperationException();
        var now = DateTimeOffset.UtcNow.AddSeconds(1); var store = new SqliteTransferNoticeLeaseStore(database);
        var lease = await store.ClaimNextAsync("NOTICE-FIXTURE", "COPY-LEDGER", now, TimeSpan.FromMinutes(1)) ?? throw new InvalidOperationException();
        if (lease.PrintJobId != copy) throw new InvalidOperationException("Synthetic copy lease mismatch.");
        var source = await new SqliteTransferNoticeContentSource(database).ReadAsync(branch, copy) ?? throw new InvalidOperationException();
        var profile = await new SqlitePrinterConfigurationProvider(database).FindActivePrinterAsync(branch, "Cashier", default) ?? throw new InvalidOperationException();
        await store.SavePayloadAsync(lease, new(copy, branch, "Cashier", source.ContentSha256, profile, new(source.DocumentId, new byte[] { 27, 64, 10 })), now);
        const string attempt = "BROWSER-COPY-UNKNOWN"; await store.StartAttemptAsync(lease, attempt, now); await store.MarkFirstByteAsync(lease, attempt, now);
        await store.CompleteAttemptAsync(lease, attempt, new(copy, profile.PrinterId, PrintDispatchOutcome.Unknown, true, false, null, "FixtureOnly"), now);
        if (mode != "PagingAttempts") return;
        for (var index = 1; index < 21; index++)
        {
            using var append = connection.CreateCommand(); append.CommandText = """
                INSERT INTO transfer_notice_attempts(attempt_id,print_job_id,printer_id,lease_id,payload_sha256,status,first_byte_at,started_at,finished_at,automatic_retry_allowed,error_code)
                SELECT $id,print_job_id,printer_id,lease_id,payload_sha256,status,first_byte_at,started_at,finished_at,automatic_retry_allowed,error_code FROM transfer_notice_attempts WHERE print_job_id=$copy ORDER BY rowid LIMIT 1;
                """;
            append.Parameters.AddWithValue("$id", "BROWSER-COPY-HISTORY-" + index); append.Parameters.AddWithValue("$copy", copy); await append.ExecuteNonQueryAsync();
        }
    }
}

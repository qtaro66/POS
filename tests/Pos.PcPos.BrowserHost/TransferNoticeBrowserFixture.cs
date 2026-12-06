using Microsoft.Data.Sqlite;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Printing.Abstractions;

// Disposable BrowserTest ledger simulation. No adapter, socket, probe or dispatcher is created.
internal static class TransferNoticeBrowserFixture
{
    internal static async Task SeedProfileAsync(string database, string branch)
    {
        await using var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = database, Pooling = false }.ToString());
        await connection.OpenAsync(); using var command = connection.CreateCommand();
        command.CommandText = """
            INSERT INTO printer_profiles(printer_id,branch_id,display_name,production_station_id,host,port,protocol,
                compatibility_profile_id,manufacturer,model,paper_width_millimeters,dpi,printable_width_dots,
                render_mode,thai_encoding_mode,status_mode,supports_cash_drawer,cutter_command_hex,
                connect_timeout_ms,send_timeout_ms,maximum_automatic_retries_before_send,automatic_retry_backoff_ms,is_active,updated_at)
            VALUES('NOTICE-FIXTURE',$branch,'Browser ledger only','Cashier','notice-fixture.invalid',9100,'RawTcpEscPos',
                'epson-tm-t82x-m352a-v1','Epson','TM-T82X',80,203,576,'BitmapRaster','UnicodeRaster','Unsupported',0,'1D5601',1000,1000,0,1000,1,$now);
            """;
        command.Parameters.AddWithValue("$branch", branch); command.Parameters.AddWithValue("$now", DateTimeOffset.UtcNow.ToString("O"));
        await command.ExecuteNonQueryAsync();
    }

    internal static async Task RecordOriginalUnknownAsync(string database, string branch)
    {
        string job, status;
        await using (var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = database, Mode = SqliteOpenMode.ReadOnly, Pooling = false }.ToString()))
        {
            await connection.OpenAsync(); using var query = connection.CreateCommand();
            query.CommandText = """
                SELECT o.print_job_id,o.status FROM transfer_notice_outbox o WHERE o.branch_id=$branch AND o.target_station_id IS NULL
                AND NOT EXISTS(SELECT 1 FROM transfer_notice_reprints r WHERE r.reprint_print_job_id=o.print_job_id) ORDER BY o.rowid;
                """;
            query.Parameters.AddWithValue("$branch", branch); await using var reader = await query.ExecuteReaderAsync();
            if (!await reader.ReadAsync()) throw new InvalidOperationException("Notice fixture original missing.");
            job = reader.GetString(0); status = reader.GetString(1);
            if (await reader.ReadAsync()) throw new InvalidOperationException("Notice fixture requires one move.");
        }
        if (status == "Unknown") return;
        if (status != "PrintQueued") throw new InvalidOperationException("Unexpected fixture original state.");
        var now = DateTimeOffset.UtcNow; var store = new SqliteTransferNoticeLeaseStore(database);
        var lease = await store.ClaimNextAsync("NOTICE-FIXTURE", "BROWSER-LEDGER", now, TimeSpan.FromMinutes(1))
            ?? throw new InvalidOperationException("Notice fixture claim missing.");
        if (lease.PrintJobId != job) throw new InvalidOperationException("Notice fixture must not consume a copy.");
        var source = await new SqliteTransferNoticeContentSource(database).ReadAsync(branch, job)
            ?? throw new InvalidOperationException("Notice fixture source missing.");
        var profile = await new SqlitePrinterConfigurationProvider(database).FindActivePrinterAsync(branch, "Cashier", CancellationToken.None)
            ?? throw new InvalidOperationException("Notice fixture profile missing.");
        await store.SavePayloadAsync(lease, new(job, branch, "Cashier", source.ContentSha256, profile, new(source.DocumentId, new byte[] { 27, 64, 10 })), now);
        const string attempt = "BROWSER-NOTICE-UNKNOWN";
        await store.StartAttemptAsync(lease, attempt, now); await store.MarkFirstByteAsync(lease, attempt, now);
        await store.CompleteAttemptAsync(lease, attempt, new(job, profile.PrinterId, PrintDispatchOutcome.Unknown, true, false, null, "FixtureOnly"), now);
    }
}

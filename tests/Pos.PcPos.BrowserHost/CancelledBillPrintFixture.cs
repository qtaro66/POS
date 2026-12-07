using System.Globalization;
using Microsoft.Data.Sqlite;

// Synthetic recorded attempts only. This fixture never opens a printer connection.
internal static class CancelledBillPrintFixture
{
    public static async Task SeedAsync(string database, string branch, string mode, bool paging)
    {
        await using var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = database, ForeignKeys = true, Pooling = false }.ToString());
        await connection.OpenAsync(); await using var transaction = connection.BeginTransaction();
        SqliteCommand Query(string sql)
        {
            var command = connection.CreateCommand(); command.Transaction = transaction; command.CommandText = sql; command.Parameters.AddWithValue("$branch", branch); return command;
        }
        using var select = Query("SELECT print_job_id FROM print_jobs WHERE branch_id=$branch AND table_session_id='CANCEL-EVENT-SESSION' AND purpose='KitchenOrder' LIMIT 1;");
        var job = (string?)await select.ExecuteScalarAsync() ?? throw new InvalidOperationException("Missing synthetic cancelled print job.");
        if (mode == "missing")
        {
            using var delete = Query("DELETE FROM print_jobs WHERE branch_id=$branch AND print_job_id=$job;"); delete.Parameters.AddWithValue("$job", job); await delete.ExecuteNonQueryAsync();
        }
        else if (mode == "unknown")
        {
            using var printer = Query("""
                INSERT INTO printer_profiles(printer_id,branch_id,display_name,production_station_id,host,port,protocol,compatibility_profile_id,
                  manufacturer,model,product_code,firmware_version,paper_width_millimeters,dpi,printable_width_dots,render_mode,thai_encoding_mode,status_mode,
                  supports_cash_drawer,cutter_command_hex,drawer_pulse_command_hex,status_command_profile,connect_timeout_ms,send_timeout_ms,
                  maximum_automatic_retries_before_send,automatic_retry_backoff_ms,is_active,updated_at)
                VALUES('CANCELLED-PRINT-FIXTURE',$branch,'Synthetic recorded evidence','KITCHEN-1','cancelled-print-fixture.invalid',9100,'RawTcpEscPos',
                  'epson-tm-t82x-m352a-v1','Epson','TM-T82X',NULL,NULL,80,203,576,'BitmapRaster','UnicodeRaster','Unsupported',0,'1D5601',NULL,NULL,2000,10000,3,1000,1,'2026-12-07T00:00:00Z');
                """);
            await printer.ExecuteNonQueryAsync(); var count = paging ? 23 : 1; var now = DateTimeOffset.UtcNow;
            using var update = Query("UPDATE print_jobs SET status='Unknown',attempt_count=$count WHERE branch_id=$branch AND print_job_id=$job;");
            update.Parameters.AddWithValue("$count", count); update.Parameters.AddWithValue("$job", job); await update.ExecuteNonQueryAsync();
            for (var index = 1; index <= count; index++)
            {
                using var attempt = Query("""
                    INSERT INTO print_attempts(print_attempt_id,print_job_id,printer_id,attempt_number,worker_id,payload_sha256,status,automatic_retry_allowed,
                      error_code,started_at,first_byte_at,finished_at)
                    VALUES($id,$job,'CANCELLED-PRINT-FIXTURE',$number,'SYNTHETIC-WORKER',$hash,$status,$retry,'SYNTHETIC-ERROR',$start,$first,$finish);
                    """);
                var unknown = index % 2 == 1;
                attempt.Parameters.AddWithValue("$id", "CANCELLED-ATTEMPT-" + index); attempt.Parameters.AddWithValue("$job", job); attempt.Parameters.AddWithValue("$number", index);
                attempt.Parameters.AddWithValue("$hash", new string('A', 64)); attempt.Parameters.AddWithValue("$status", unknown ? "Unknown" : "Failed"); attempt.Parameters.AddWithValue("$retry", unknown ? 0 : 1);
                attempt.Parameters.AddWithValue("$start", now.ToString("O", CultureInfo.InvariantCulture)); attempt.Parameters.AddWithValue("$first", unknown ? now.AddMilliseconds(1).ToString("O", CultureInfo.InvariantCulture) : DBNull.Value); attempt.Parameters.AddWithValue("$finish", now.AddMilliseconds(2).ToString("O", CultureInfo.InvariantCulture));
                await attempt.ExecuteNonQueryAsync();
            }
        }
        else if (mode != "queued") throw new InvalidOperationException("Unknown synthetic print evidence mode.");
        await transaction.CommitAsync();
    }
}

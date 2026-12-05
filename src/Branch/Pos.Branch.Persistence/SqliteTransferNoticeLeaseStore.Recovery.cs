using Microsoft.Data.Sqlite;

namespace Pos.Branch.Infrastructure.Sqlite;

public sealed partial class SqliteTransferNoticeLeaseStore
{
    private static async Task<int> RecoverAttemptsCoreAsync(SqliteConnection connection, SqliteTransaction transaction,
        DateTimeOffset now, CancellationToken token)
    {
        using var query = connection.CreateCommand(); query.Transaction = transaction;
        query.CommandText = """
            SELECT l.print_job_id,l.printer_id,l.worker_id,l.lease_id,l.lease_expires_at,o.branch_id,
                COALESCE(o.target_station_id,'Cashier'),a.attempt_id,a.status,
                p.maximum_automatic_retries,(SELECT COUNT(*) FROM transfer_notice_attempts total WHERE total.print_job_id=a.print_job_id)
            FROM transfer_notice_leases l JOIN transfer_notice_outbox o USING(print_job_id)
            JOIN transfer_notice_attempts a ON a.print_job_id=l.print_job_id AND a.lease_id=l.lease_id AND a.printer_id=l.printer_id
            JOIN transfer_notice_payloads p ON p.print_job_id=a.print_job_id
            WHERE l.lease_expires_at<=$now AND ((a.status='Connecting' AND o.status='PrintQueued') OR (a.status='Dispatching' AND o.status='Dispatching'));
            """;
        query.Parameters.AddWithValue("$now", Time(now));
        var rows = new List<(TransferNoticeLease Lease, string Attempt, string State, bool Retry)>();
        await using (var reader = await query.ExecuteReaderAsync(token))
            while (await reader.ReadAsync(token)) rows.Add((new(reader.GetString(0), reader.GetString(5), reader.GetString(6), reader.GetString(1),
                reader.GetString(2), reader.GetString(3), DateTimeOffset.Parse(reader.GetString(4), System.Globalization.CultureInfo.InvariantCulture)), reader.GetString(7), reader.GetString(8), reader.GetInt64(10) <= reader.GetInt64(9)));
        foreach (var row in rows)
        {
            var after = row.State == "Connecting" ? "Failed" : "Unknown";
            using var finish = connection.CreateCommand(); finish.Transaction = transaction;
            finish.CommandText = """
                UPDATE transfer_notice_attempts SET status=$status,finished_at=$now,automatic_retry_allowed=$retry,error_code=$error
                WHERE attempt_id=$attempt AND status=$before;
                """;
            finish.Parameters.AddWithValue("$status", after); finish.Parameters.AddWithValue("$now", Time(now));
            finish.Parameters.AddWithValue("$retry", row.State == "Connecting" && row.Retry ? 1 : 0);
            finish.Parameters.AddWithValue("$error", row.State == "Connecting" ? "WorkerLeaseExpiredBeforeFirstByte" : "WorkerLeaseExpiredAfterFirstByte");
            finish.Parameters.AddWithValue("$attempt", row.Attempt); finish.Parameters.AddWithValue("$before", row.State);
            if (await finish.ExecuteNonQueryAsync(token) != 1) throw new InvalidOperationException("Transfer recovery state mismatch.");
            await SetJobAsync(connection, transaction, row.Lease.PrintJobId, row.State == "Connecting" ? "PrintQueued" : "Dispatching", after, token);
            await DeleteLeaseAsync(connection, transaction, row.Lease, token);
        }
        return rows.Count;
    }
}

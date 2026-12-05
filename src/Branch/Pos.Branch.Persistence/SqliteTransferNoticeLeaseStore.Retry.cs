using System.Globalization;
using System.Text.RegularExpressions;
using Microsoft.Data.Sqlite;

namespace Pos.Branch.Infrastructure.Sqlite;

public sealed partial class SqliteTransferNoticeLeaseStore
{
    private async Task PromoteDueRetryCoreAsync(SqliteConnection connection, SqliteTransaction transaction,
        string printerId, DateTimeOffset now, CancellationToken token)
    {
        using var query = connection.CreateCommand(); query.Transaction = transaction;
        query.CommandText = """
            SELECT o.print_job_id,o.branch_id,p.production_station_id,a.started_at,a.finished_at,p.automatic_retry_backoff_ms
            FROM transfer_notice_outbox o JOIN transfer_notice_payloads payload USING(print_job_id)
            JOIN printer_profiles p ON p.printer_id=payload.printer_id AND p.branch_id=o.branch_id
                AND p.production_station_id=COALESCE(o.target_station_id,'Cashier')
            JOIN transfer_notice_attempts a ON a.rowid=(SELECT MAX(latest.rowid) FROM transfer_notice_attempts latest WHERE latest.print_job_id=o.print_job_id)
            WHERE p.printer_id=$printer AND p.is_active=1 AND o.status='Failed'
                AND a.printer_id=p.printer_id AND a.payload_sha256=payload.payload_sha256
                AND a.status='Failed' AND a.automatic_retry_allowed=1 AND a.first_byte_at IS NULL AND a.finished_at IS NOT NULL
                AND (SELECT COUNT(*) FROM transfer_notice_attempts total WHERE total.print_job_id=o.print_job_id)<=payload.maximum_automatic_retries
                AND NOT EXISTS(SELECT 1 FROM transfer_notice_attempts evidence WHERE evidence.print_job_id=o.print_job_id
                    AND (evidence.first_byte_at IS NOT NULL OR evidence.status IN ('Unknown','PrintDispatched')))
                AND NOT EXISTS(SELECT 1 FROM transfer_notice_leases held WHERE held.print_job_id=o.print_job_id OR held.printer_id=p.printer_id)
                AND NOT EXISTS(SELECT 1 FROM print_jobs held WHERE held.assigned_printer_id=p.printer_id AND held.lease_owner IS NOT NULL)
                AND NOT EXISTS(SELECT 1 FROM transfer_notice_attempts active WHERE active.status IN ('Connecting','Dispatching')
                    AND (active.print_job_id=o.print_job_id OR active.printer_id=p.printer_id))
            ORDER BY o.created_at,o.print_job_id;
            """;
        query.Parameters.AddWithValue("$printer", printerId);
        var candidates = new List<(string Job, string Branch, string Station, string Started, string Finished, int Backoff)>();
        await using (var reader = await query.ExecuteReaderAsync(token))
            while (await reader.ReadAsync(token)) candidates.Add((reader.GetString(0), reader.GetString(1), reader.GetString(2),
                reader.GetString(3), reader.GetString(4), reader.GetInt32(5)));
        foreach (var candidate in candidates)
        {
            token.ThrowIfCancellationRequested();
            if (!RetryTime(candidate.Started, out var started) || !RetryTime(candidate.Finished, out var finished) ||
                finished < started || now < finished || candidate.Backoff < 1 || now - finished < TimeSpan.FromMilliseconds(candidate.Backoff)) continue;
            try
            {
                // Read-only binding validation is not a lease or permission to send.
                // Full profile fingerprint binds this backoff and captured retry budget.
                await ReadPayloadBindingCoreAsync(connection, transaction, candidate.Job, printerId, candidate.Branch, candidate.Station, token);
            }
            catch (InvalidDataException) { continue; }
            await SetJobAsync(connection, transaction, candidate.Job, "Failed", "PrintQueued", token);
            // At most one retry is promoted within this immediate claim transaction.
            return;
        }
    }

    private static bool RetryTime(string value, out DateTimeOffset time)
    {
        time = default;
        return value.Length is >= 20 and <= 33 && Regex.IsMatch(value, @"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,7})?(?:Z|\+00:00)$", RegexOptions.CultureInvariant) &&
            DateTimeOffset.TryParse(value, CultureInfo.InvariantCulture, DateTimeStyles.None, out time) && time != default && time.Offset == TimeSpan.Zero;
    }
}

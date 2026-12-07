using System.Globalization;
using System.Text.Json;

namespace Pos.Branch.Infrastructure.Sqlite;

public sealed record CancelledBillPrintEvidence(int SchemaVersion, string BranchId, DateTimeOffset AsOf,
    string CommandRequestId, string TableSessionId, string SnapshotId, CashHistoryPrintJob? Job);
public sealed record CancelledBillPrintAttempts(int SchemaVersion, string BranchId, DateTimeOffset AsOf,
    string CommandRequestId, string TableSessionId, string SnapshotId, CashHistoryPrintJob Job,
    IReadOnlyList<CashHistoryPrintAttempt> Items, string? NextCursor);

public sealed partial class SqliteTableSessionCommandStore
{
    private sealed record CancelledPrintCursor(int Version, string BranchId, string CommandRequestId, string TableSessionId,
        string SnapshotId, string PrintJobId, int Limit, long SchemaCookie, long HighWater, long Before, string AnchorId);
    public async Task<CancelledBillPrintEvidence?> ReadCancelledBillPrintAsync(string branch, string id, string snapshotId,
        DateTimeOffset now, CancellationToken token = default)
    {
        CancelledBillPrintEvidence? result = null;
        await ReadCancelledOrders(branch, id, now, 1, null, snapshotId, token, async (connection, transaction, detail) =>
        {
            var job = await ReadCancelledPrintJob(connection, transaction, detail, token);
            result = new(1, branch, now.ToUniversalTime(), id, detail.TableSessionId, snapshotId, job);
        });
        return result;
    }
    public async Task<CancelledBillPrintAttempts?> ReadCancelledBillPrintAttemptsAsync(string branch, string id, string snapshotId,
        string jobId, DateTimeOffset now, int limit = 20, string? value = null, CancellationToken token = default)
    {
        if (limit is < 1 or > 50 || string.IsNullOrWhiteSpace(jobId) || jobId.Length > 1024 || jobId != jobId.Trim() || jobId.Any(char.IsControl)) throw new ArgumentException("Invalid cancelled print query.");
        CancelledBillPrintAttempts? result = null;
        await ReadCancelledOrders(branch, id, now, 1, null, snapshotId, token, async (connection, transaction, detail) =>
        {
            var job = await ReadCancelledPrintJob(connection, transaction, detail, token);
            if (job is null || job.PrintJobId != jobId) throw new CashHistoryPrintJobNotFoundException();
            Microsoft.Data.Sqlite.SqliteCommand Query(string sql)
            {
                var command = TransferItemsPlan.Command(connection, transaction, sql, branch); command.Parameters.AddWithValue("$job", jobId); return command;
            }
            using var schema = Query("PRAGMA schema_version;"); var cookie = Convert.ToInt64(await schema.ExecuteScalarAsync(token), CultureInfo.InvariantCulture);
            CancelledPrintCursor? cursor = null;
            if (value is not null)
            {
                try
                {
                    if (value.Length is 0 or > 4096 || value.Any(c => !char.IsAsciiLetterOrDigit(c) && c is not ('-' or '_'))) throw new ArgumentException();
                    cursor = JsonSerializer.Deserialize<CancelledPrintCursor>(Convert.FromBase64String(value.Replace('-', '+').Replace('_', '/') + new string('=', (4 - value.Length % 4) % 4))) ?? throw new ArgumentException();
                    if (EncodeCancelledPrintCursor(cursor) != value || cursor.Version != 1 || cursor.BranchId != branch || cursor.CommandRequestId != id || cursor.TableSessionId != detail.TableSessionId || cursor.SnapshotId != snapshotId || cursor.PrintJobId != jobId || cursor.Limit != limit || cursor.SchemaCookie != cookie || cursor.Before < 1 || cursor.HighWater < cursor.Before || string.IsNullOrWhiteSpace(cursor.AnchorId)) throw new ArgumentException();
                }
                catch (Exception error) when (error is ArgumentException or FormatException or JsonException) { throw new ArgumentException("Invalid cancelled print cursor.", error); }
            }
            long high;
            if (cursor is not null)
            {
                high = cursor.HighWater;
                using var anchors = Query("SELECT EXISTS(SELECT 1 FROM print_attempts WHERE print_job_id=$job AND rowid=$before AND print_attempt_id=$anchor)+EXISTS(SELECT 1 FROM print_attempts WHERE print_job_id=$job AND rowid=$high);");
                anchors.Parameters.AddWithValue("$before", cursor.Before); anchors.Parameters.AddWithValue("$anchor", cursor.AnchorId); anchors.Parameters.AddWithValue("$high", high);
                if (Convert.ToInt64(await anchors.ExecuteScalarAsync(token), CultureInfo.InvariantCulture) != 2) throw new ArgumentException("Missing cancelled print anchor.");
            }
            else
            {
                using var maximum = Query("SELECT COALESCE(MAX(rowid),0) FROM print_attempts WHERE print_job_id=$job;"); high = Convert.ToInt64(await maximum.ExecuteScalarAsync(token), CultureInfo.InvariantCulture);
            }
            var rows = new List<(long Row, CashHistoryPrintAttempt Item)>();
            using (var read = Query("SELECT rowid,print_attempt_id,attempt_number,status,automatic_retry_allowed,started_at,first_byte_at,finished_at FROM print_attempts WHERE print_job_id=$job AND rowid<=$high AND ($before IS NULL OR rowid<$before) ORDER BY rowid DESC LIMIT $limit;"))
            {
                read.Parameters.AddWithValue("$high", high); read.Parameters.AddWithValue("$before", (object?)cursor?.Before ?? DBNull.Value); read.Parameters.AddWithValue("$limit", limit + 1);
                await using var reader = await read.ExecuteReaderAsync(token);
                while (await reader.ReadAsync(token)) rows.Add((reader.GetInt64(0), SqliteTableSessionCommandTransaction.ReadHistoryPrintAttempt(reader, job.AttemptCount)));
            }
            if (rows.Select(row => row.Item.AttemptNumber).Distinct().Count() != rows.Count) throw new InvalidDataException("Duplicate recorded print attempt.");
            string? next = null;
            if (rows.Count > limit) { rows.RemoveAt(rows.Count - 1); var last = rows[^1]; next = EncodeCancelledPrintCursor(new(1, branch, id, detail.TableSessionId, snapshotId, jobId, limit, cookie, high, last.Row, last.Item.PrintAttemptId)); }
            result = new(1, branch, now.ToUniversalTime(), id, detail.TableSessionId, snapshotId, job, rows.Select(row => row.Item).ToArray(), next);
        });
        return result;
    }
    private static async Task<CashHistoryPrintJob?> ReadCancelledPrintJob(Microsoft.Data.Sqlite.SqliteConnection connection,
        Microsoft.Data.Sqlite.SqliteTransaction transaction, CancelledBillOrderDetail detail, CancellationToken token)
    {
        using var read = TransferItemsPlan.Command(connection, transaction, "SELECT rowid,print_job_id,request_id,snapshot_id,target_station,status,attempt_count,created_at,is_reprint,original_print_job_id FROM print_jobs WHERE branch_id=$branch AND table_session_id=$session AND snapshot_id=$snapshot AND purpose='KitchenOrder' ORDER BY rowid DESC LIMIT 2;", detail.BranchId);
        read.Parameters.AddWithValue("$session", detail.TableSessionId); read.Parameters.AddWithValue("$snapshot", detail.Snapshot.SnapshotId);
        await using var reader = await read.ExecuteReaderAsync(token); CashHistoryPrintJob? job = null;
        if (await reader.ReadAsync(token)) job = SqliteTableSessionCommandTransaction.ReadHistoryPrintJob(reader, detail.Snapshot);
        if (await reader.ReadAsync(token)) throw new InvalidDataException("Duplicate original print job.");
        return job;
    }
    private static string EncodeCancelledPrintCursor(CancelledPrintCursor value) => Convert.ToBase64String(JsonSerializer.SerializeToUtf8Bytes(value)).TrimEnd('=').Replace('+', '-').Replace('/', '_');
}

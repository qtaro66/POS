using System.Globalization;
using System.Text.RegularExpressions;
using Microsoft.Data.Sqlite;
using Pos.Contracts.Ordering;

namespace Pos.Branch.Infrastructure.Sqlite;

public sealed partial class SqliteTableSessionCommandStore
{
    public async Task<BranchTransferNoticeInspection?> ReadTransferNoticeInspectionAsync(string branchId,
        string requestId, string printJobId, CancellationToken token = default)
    {
        await using var connection = new SqliteConnection(new SqliteConnectionStringBuilder
        { DataSource = _connections.DatabasePath, Mode = SqliteOpenMode.ReadOnly, Pooling = false, DefaultTimeout = 5 }.ToString());
        await connection.OpenAsync(token);
        return await ReadNoticeInspectionAsync(connection, null, branchId, requestId, printJobId, token);
    }

    private static async Task<BranchTransferNoticeInspection?> ReadNoticeInspectionAsync(SqliteConnection connection, SqliteTransaction? transaction,
        string branchId, string requestId, string printJobId, CancellationToken token)
    {
        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = """
            SELECT e.transfer_event_id,e.table_session_id,o.target_station_id,o.status,
                (SELECT COUNT(*) FROM transfer_notice_attempts total WHERE total.print_job_id=o.print_job_id),
                a.attempt_id,a.status,a.started_at,a.first_byte_at,a.finished_at,a.automatic_retry_allowed
            FROM transfer_notice_events e JOIN transfer_notice_outbox o USING(branch_id,transfer_event_id)
            LEFT JOIN transfer_notice_attempts a ON a.rowid=(SELECT MAX(latest.rowid) FROM transfer_notice_attempts latest WHERE latest.print_job_id=o.print_job_id)
            WHERE e.branch_id=$branch AND e.request_id=$request AND o.print_job_id=$job;
            """;
        command.Parameters.AddWithValue("$branch", branchId); command.Parameters.AddWithValue("$request", requestId);
        command.Parameters.AddWithValue("$job", printJobId);
        await using var reader = await command.ExecuteReaderAsync(token);
        if (!await reader.ReadAsync(token)) return null;
        var status = reader.GetString(3);
        if (status is not ("PrintQueued" or "Dispatching" or "PrintDispatched" or "Failed" or "Unknown" or "Completed"))
            throw new InvalidDataException("Invalid notice status.");
        var count = checked((int)reader.GetInt64(4));
        BranchTransferNoticeAttemptObservation? attempt = null;
        if (!reader.IsDBNull(5))
        {
            attempt = ReadNoticeAttemptObservation(reader, 5);
            if (status != (attempt.Status == "Connecting" ? "PrintQueued" : attempt.Status) &&
                !(status == "PrintQueued" && attempt.Status == "Failed" && attempt.AutomaticRetryAllowed))
                throw new InvalidDataException("Invalid notice attempt evidence.");
        }
        if ((count == 0) != (attempt is null)) throw new InvalidDataException("Invalid notice attempt count.");
        return new(1, requestId, reader.GetString(0), reader.GetString(1), printJobId,
            reader.IsDBNull(2) ? null : reader.GetString(2), status, count, attempt);
    }

    private static BranchTransferNoticeAttemptObservation ReadNoticeAttemptObservation(SqliteDataReader reader, int offset)
    {
        var id = reader.GetString(offset); var state = reader.GetString(offset + 1);
        var started = NoticeInspectionTime(reader.GetString(offset + 2));
        var firstByte = reader.IsDBNull(offset + 3) ? (DateTimeOffset?)null : NoticeInspectionTime(reader.GetString(offset + 3));
        var finished = reader.IsDBNull(offset + 4) ? (DateTimeOffset?)null : NoticeInspectionTime(reader.GetString(offset + 4));
        var retryValue = reader.GetInt64(offset + 5); var retry = retryValue == 1;
        var active = state is "Connecting" or "Dispatching";
        if (string.IsNullOrWhiteSpace(id) || id.Length > 128 || id != id.Trim() || id.Any(char.IsControl) ||
            state is not ("Connecting" or "Dispatching" or "PrintDispatched" or "Failed" or "Unknown") ||
            retryValue is not (0 or 1) || active != (finished is null) ||
            (state is "Dispatching" or "PrintDispatched") && firstByte is null ||
            (state is "Connecting" or "Failed") && firstByte is not null || retry && state != "Failed" ||
            firstByte < started || finished < started || finished < firstByte)
            throw new InvalidDataException("Invalid notice attempt evidence.");
        return new(id, state, started, firstByte, finished, retry);
    }

    private static DateTimeOffset NoticeInspectionTime(string value) =>
        value.Length is >= 20 and <= 33 && Regex.IsMatch(value, @"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,7})?(?:Z|\+00:00)$", RegexOptions.CultureInvariant) &&
        DateTimeOffset.TryParse(value, CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsed) &&
        parsed != default && parsed.Offset == TimeSpan.Zero ? parsed : throw new InvalidDataException("Invalid notice attempt timestamp.");
}

using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.Data.Sqlite;
using Pos.Contracts.Ordering;

namespace Pos.Branch.Infrastructure.Sqlite;

public sealed partial class SqliteTableSessionCommandStore
{
    private sealed record NoticeAttemptsCursor(int Version, string Scope, int Limit, int Cookie, long High, long Before);
    private static readonly JsonSerializerOptions NoticeAttemptsCursorOptions = new()
    { UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow, RespectRequiredConstructorParameters = true };

    public async Task<BranchTransferNoticeAttemptsPage?> ReadTransferNoticeAttemptsAsync(string branchId, string requestId,
        string printJobId, BranchTransferNoticeAttemptsQuery query, CancellationToken token = default)
    {
        ArgumentNullException.ThrowIfNull(query);
        if (query.Limit is < 1 or > 50 || query.Cursor is not null && (query.Cursor.Length is < 1 or > 4096 ||
            query.Cursor.Any(character => !char.IsAsciiLetterOrDigit(character) && character is not ('-' or '_'))))
            throw new ArgumentException("Invalid notice attempt query.");
        await using var connection = new SqliteConnection(new SqliteConnectionStringBuilder
        { DataSource = _connections.DatabasePath, Mode = SqliteOpenMode.ReadOnly, Pooling = false, DefaultTimeout = 5 }.ToString());
        await connection.OpenAsync(token);
        await using var transaction = connection.BeginTransaction(deferred: true);
        SqliteCommand Command(string sql) { var command = connection.CreateCommand(); command.Transaction = transaction; command.CommandText = sql; return command; }
        string transfer, session; string? station;
        using (var parent = Command("""
            SELECT e.transfer_event_id,e.table_session_id,o.target_station_id FROM transfer_notice_events e
            JOIN transfer_notice_outbox o USING(branch_id,transfer_event_id)
            WHERE e.branch_id=$branch AND e.request_id=$request AND o.print_job_id=$job;
            """))
        {
            parent.Parameters.AddWithValue("$branch", branchId); parent.Parameters.AddWithValue("$request", requestId); parent.Parameters.AddWithValue("$job", printJobId);
            await using var reader = await parent.ExecuteReaderAsync(token);
            if (!await reader.ReadAsync(token)) return null;
            transfer = reader.GetString(0); session = reader.GetString(1); station = reader.IsDBNull(2) ? null : reader.GetString(2);
        }
        using var cookieCommand = Command("PRAGMA schema_version;");
        var cookie = Convert.ToInt32(await cookieCommand.ExecuteScalarAsync(token), CultureInfo.InvariantCulture);
        var scope = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new[] { "TransferNoticeAttempts", branchId, requestId, session, printJobId }))));
        using var maximum = Command("SELECT COALESCE(MAX(rowid),0) FROM transfer_notice_attempts WHERE print_job_id=$job;");
        maximum.Parameters.AddWithValue("$job", printJobId);
        var currentHigh = Convert.ToInt64(await maximum.ExecuteScalarAsync(token), CultureInfo.InvariantCulture);
        var cursor = query.Cursor is null ? null : DecodeNoticeAttemptsCursor(query.Cursor);
        if (cursor is not null)
        {
            if (cursor.Version != 1 || cursor.Scope != scope || cursor.Limit != query.Limit || cursor.Cookie != cookie ||
                cursor.High < 1 || cursor.High > currentHigh || cursor.Before < 1 || cursor.Before > cursor.High)
                throw new ArgumentException("Invalid notice attempt cursor scope.");
            using var anchors = Command("SELECT COUNT(*) FROM transfer_notice_attempts WHERE print_job_id=$job AND rowid IN ($high,$before);");
            anchors.Parameters.AddWithValue("$job", printJobId); anchors.Parameters.AddWithValue("$high", cursor.High); anchors.Parameters.AddWithValue("$before", cursor.Before);
            if (Convert.ToInt64(await anchors.ExecuteScalarAsync(token), CultureInfo.InvariantCulture) != (cursor.High == cursor.Before ? 1 : 2))
                throw new ArgumentException("Invalid notice attempt cursor anchor.");
        }
        var high = cursor?.High ?? currentHigh;
        using var countCommand = Command("SELECT COUNT(*) FROM transfer_notice_attempts WHERE print_job_id=$job AND rowid<=$high;");
        countCommand.Parameters.AddWithValue("$job", printJobId); countCommand.Parameters.AddWithValue("$high", high);
        var total = checked((int)Convert.ToInt64(await countCommand.ExecuteScalarAsync(token), CultureInfo.InvariantCulture));
        using var page = Command("""
            SELECT rowid,attempt_id,status,started_at,first_byte_at,finished_at,automatic_retry_allowed
            FROM transfer_notice_attempts WHERE print_job_id=$job AND rowid<=$high AND ($before IS NULL OR rowid<$before)
            ORDER BY rowid DESC LIMIT $limit;
            """);
        page.Parameters.AddWithValue("$job", printJobId); page.Parameters.AddWithValue("$high", high);
        page.Parameters.AddWithValue("$before", (object?)cursor?.Before ?? DBNull.Value); page.Parameters.AddWithValue("$limit", query.Limit + 1);
        var rows = new List<(long Row, BranchTransferNoticeAttemptObservation Attempt)>();
        await using (var reader = await page.ExecuteReaderAsync(token))
            while (await reader.ReadAsync(token))
            {
                var row = reader.GetInt64(0);
                if (row < 1) throw new InvalidDataException("Invalid notice attempt recording position.");
                rows.Add((row, ReadNoticeAttemptObservation(reader, 1)));
            }
        string? next = null;
        if (rows.Count > query.Limit)
        {
            rows.RemoveAt(rows.Count - 1);
            next = EncodeNoticeAttemptsCursor(new(1, scope, query.Limit, cookie, high, rows[^1].Row));
        }
        await transaction.CommitAsync(token);
        return new(1, requestId, transfer, session, printJobId, station, total, Array.AsReadOnly(rows.Select(row => row.Attempt).ToArray()), next);
    }

    private static string EncodeNoticeAttemptsCursor(NoticeAttemptsCursor cursor) => Convert.ToBase64String(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(cursor)))
        .TrimEnd('=').Replace('+', '-').Replace('/', '_');

    private static NoticeAttemptsCursor DecodeNoticeAttemptsCursor(string text)
    {
        try
        {
            var base64 = text.Replace('-', '+').Replace('_', '/'); base64 = base64.PadRight(base64.Length + (4 - base64.Length % 4) % 4, '=');
            var json = new UTF8Encoding(false, true).GetString(Convert.FromBase64String(base64));
            var cursor = JsonSerializer.Deserialize<NoticeAttemptsCursor>(json, NoticeAttemptsCursorOptions);
            if (cursor is null || EncodeNoticeAttemptsCursor(cursor) != text) throw new ArgumentException("Invalid notice attempt cursor.");
            return cursor;
        }
        catch (Exception error) when (error is FormatException or JsonException or DecoderFallbackException)
        { throw new ArgumentException("Invalid notice attempt cursor.", error); }
    }
}

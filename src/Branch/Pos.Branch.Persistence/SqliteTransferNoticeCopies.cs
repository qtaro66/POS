using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.Data.Sqlite;
using Pos.Contracts.Ordering;
using Pos.Printing.Abstractions;

namespace Pos.Branch.Infrastructure.Sqlite;

public sealed partial class SqliteTableSessionCommandStore
{
    private sealed record NoticeCopiesCursor(int Version, string Scope, int Limit, int Cookie, long High, long Before);
    private static readonly JsonSerializerOptions NoticeCopiesCursorOptions = new()
    { UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow, RespectRequiredConstructorParameters = true };

    public async Task<BranchTransferNoticeCopiesPage?> ReadTransferNoticeCopiesAsync(string branchId, string requestId,
        string printJobId, BranchTransferNoticeCopiesQuery query, CancellationToken token = default)
    {
        ArgumentNullException.ThrowIfNull(query);
        if (query.Limit is < 1 or > 50 || query.Cursor is not null && (query.Cursor.Length is < 1 or > 4096 ||
            query.Cursor.Any(character => !char.IsAsciiLetterOrDigit(character) && character is not ('-' or '_'))))
            throw new ArgumentException("Invalid notice copy query.");
        await using var connection = new SqliteConnection(new SqliteConnectionStringBuilder
        { DataSource = _connections.DatabasePath, Mode = SqliteOpenMode.ReadOnly, Pooling = false, DefaultTimeout = 5 }.ToString());
        await connection.OpenAsync(token);
        await using var transaction = connection.BeginTransaction(deferred: true);
        SqliteCommand Command(string sql) { var command = connection.CreateCommand(); command.Transaction = transaction; command.CommandText = sql; return command; }
        string transfer, session; string? station;
        using (var parent = Command("""
            SELECT e.transfer_event_id,e.table_session_id,o.target_station_id FROM transfer_notice_events e
            JOIN transfer_notice_outbox o USING(branch_id,transfer_event_id)
            WHERE e.branch_id=$branch AND e.request_id=$request AND o.print_job_id=$job
              AND NOT EXISTS(SELECT 1 FROM transfer_notice_reprints r WHERE r.reprint_print_job_id=o.print_job_id);
            """))
        {
            parent.Parameters.AddWithValue("$branch", branchId); parent.Parameters.AddWithValue("$request", requestId); parent.Parameters.AddWithValue("$job", printJobId);
            await using var reader = await parent.ExecuteReaderAsync(token);
            if (!await reader.ReadAsync(token)) return null;
            transfer = reader.GetString(0); session = reader.GetString(1); station = reader.IsDBNull(2) ? null : reader.GetString(2);
        }
        using var cookieCommand = Command("PRAGMA schema_version;");
        var cookie = Convert.ToInt32(await cookieCommand.ExecuteScalarAsync(token), CultureInfo.InvariantCulture);
        var scope = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new[] { "TransferNoticeCopies", branchId, requestId, session, printJobId }))));
        SqliteCommand CopyCommand(string sql)
        {
            var command = Command(sql); command.Parameters.AddWithValue("$branch", branchId);
            command.Parameters.AddWithValue("$job", printJobId); command.Parameters.AddWithValue("$move", requestId); return command;
        }
        const string predicate = "branch_id=$branch AND original_print_job_id=$job AND move_request_id=$move";
        using var maximum = CopyCommand($"SELECT COALESCE(MAX(rowid),0) FROM transfer_notice_reprints WHERE {predicate};");
        var currentHigh = Convert.ToInt64(await maximum.ExecuteScalarAsync(token), CultureInfo.InvariantCulture);
        var cursor = query.Cursor is null ? null : DecodeNoticeCopiesCursor(query.Cursor);
        if (cursor is not null)
        {
            if (cursor.Version != 1 || cursor.Scope != scope || cursor.Limit != query.Limit || cursor.Cookie != cookie ||
                cursor.High < 1 || cursor.High > currentHigh || cursor.Before < 1 || cursor.Before > cursor.High)
                throw new ArgumentException("Invalid notice copy cursor scope.");
            using var anchors = CopyCommand($"SELECT COUNT(*) FROM transfer_notice_reprints WHERE {predicate} AND rowid IN ($high,$before);");
            anchors.Parameters.AddWithValue("$high", cursor.High); anchors.Parameters.AddWithValue("$before", cursor.Before);
            if (Convert.ToInt64(await anchors.ExecuteScalarAsync(token), CultureInfo.InvariantCulture) != (cursor.High == cursor.Before ? 1 : 2))
                throw new ArgumentException("Invalid notice copy cursor anchor.");
        }
        var high = cursor?.High ?? currentHigh;
        using var countCommand = CopyCommand($"SELECT COUNT(*) FROM transfer_notice_reprints WHERE {predicate} AND rowid<=$high;");
        countCommand.Parameters.AddWithValue("$high", high);
        var total = checked((int)Convert.ToInt64(await countCommand.ExecuteScalarAsync(token), CultureInfo.InvariantCulture));
        using var page = CopyCommand($"""
            SELECT rowid,reprint_print_job_id FROM transfer_notice_reprints
            WHERE {predicate} AND rowid<=$high AND ($before IS NULL OR rowid<$before)
            ORDER BY rowid DESC LIMIT $limit;
            """);
        page.Parameters.AddWithValue("$high", high); page.Parameters.AddWithValue("$before", (object?)cursor?.Before ?? DBNull.Value); page.Parameters.AddWithValue("$limit", query.Limit + 1);
        var rows = new List<(long Row, string Job)>();
        await using (var reader = await page.ExecuteReaderAsync(token))
            while (await reader.ReadAsync(token))
            {
                var row = reader.GetInt64(0);
                if (row < 1) throw new InvalidDataException("Invalid notice copy recording position.");
                rows.Add((row, reader.GetString(1)));
            }
        string? next = null;
        if (rows.Count > query.Limit)
        {
            rows.RemoveAt(rows.Count - 1);
            next = EncodeNoticeCopiesCursor(new(1, scope, query.Limit, cookie, high, rows[^1].Row));
        }
        // Freeze membership in one read snapshot. Job status below is a live observation.
        await transaction.CommitAsync(token);
        if (await new SqliteTransferNoticeContentSource(_connections.DatabasePath).ReadAsync(branchId, printJobId, token) is null)
            throw new InvalidDataException("Missing original notice source.");
        var items = new List<BranchTransferNoticeCopyObservation>();
        foreach (var row in rows)
        {
            var copy = await NoticeReprintRecords.ReadAsync(_connections.DatabasePath, branchId, null, row.Job, token)
                ?? throw new InvalidDataException("Missing notice copy binding.");
            var receipt = copy.Receipt;
            if (receipt.MoveRequestId != requestId || receipt.OriginalPrintJobId != printJobId || receipt.TableSessionId != session ||
                receipt.TransferEventId != transfer || receipt.TargetStationId != station) throw new InvalidDataException("Invalid notice copy parent.");
            var source = await new SqliteTransferNoticeContentSource(_connections.DatabasePath).ReadAsync(branchId, row.Job, token);
            if (source?.Kind != PrintDocumentKind.TransferNoticeReprint) throw new InvalidDataException("Invalid notice copy source.");
            var observation = await ReadTransferNoticeInspectionAsync(branchId, requestId, row.Job, token)
                ?? throw new InvalidDataException("Missing notice copy observation.");
            items.Add(new(row.Job, receipt.QueuedAt, observation.Status, observation.AttemptCount));
        }
        return new(1, requestId, transfer, session, printJobId, station, total, items.AsReadOnly(), next);
    }

    private static string EncodeNoticeCopiesCursor(NoticeCopiesCursor cursor) => Convert.ToBase64String(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(cursor)))
        .TrimEnd('=').Replace('+', '-').Replace('/', '_');

    private static NoticeCopiesCursor DecodeNoticeCopiesCursor(string text)
    {
        try
        {
            var base64 = text.Replace('-', '+').Replace('_', '/'); base64 = base64.PadRight(base64.Length + (4 - base64.Length % 4) % 4, '=');
            var json = new UTF8Encoding(false, true).GetString(Convert.FromBase64String(base64));
            var cursor = JsonSerializer.Deserialize<NoticeCopiesCursor>(json, NoticeCopiesCursorOptions);
            if (cursor is null || EncodeNoticeCopiesCursor(cursor) != text) throw new ArgumentException("Invalid notice copy cursor.");
            return cursor;
        }
        catch (Exception error) when (error is FormatException or JsonException or DecoderFallbackException)
        { throw new ArgumentException("Invalid notice copy cursor.", error); }
    }
}

using System.Globalization;
using System.Text.Json;

namespace Pos.Branch.Infrastructure.Sqlite;

public sealed record CancelledBillHistoryEventPage(int SchemaVersion, string BranchId, DateTimeOffset AsOf,
    string CommandRequestId, string TableSessionId, string Source, IReadOnlyList<CashHistoryEvent> Events, string? NextCursor);

public sealed partial class SqliteTableSessionCommandStore
{
    private sealed record CancelledBillEventCursor(int Version, string BranchId, string CommandRequestId, string TableSessionId,
        string Source, int Limit, long SchemaCookie, long HighWater, long Before, string AnchorId);
    public async Task<CancelledBillHistoryEventPage?> ReadCancelledBillEventsAsync(string branch, string id, DateTimeOffset now, CashHistoryEventQuery query, CancellationToken token = default)
    {
        ValidateCancelledBillCriteria(new(CommandRequestId: id));
        if (query.Source is not ("Session" or "Cancellation") || query.Limit is < 1 or > 50) throw new ArgumentException("Invalid cancelled bill event query.");
        await using var connection = CancelledHistoryConnection(); await connection.OpenAsync(token); await using var transaction = connection.BeginTransaction(deferred: true);
        Microsoft.Data.Sqlite.SqliteCommand Query(string sql) => TransferItemsPlan.Command(connection, transaction, sql, branch);
        string device, requester, evidence;
        using (var subject = Query("SELECT device_id,requester_employee_id,evidence_json FROM cancel_bill_commands WHERE branch_id=$branch AND request_id=$id;"))
        {
            subject.Parameters.AddWithValue("$id", id); await using var reader = await subject.ExecuteReaderAsync(token);
            if (!await reader.ReadAsync(token)) return null; device = reader.GetString(0); requester = reader.GetString(1); evidence = reader.GetString(2);
        }
        var receipt = await ReadCancelBillRecordAsync(connection, transaction, branch, device, requester, id, token) ?? throw new InvalidDataException("Missing cancelled bill subject.");
        var lines = ReadCancelledBillLines(evidence, receipt.HistoricalLineCount).ToDictionary(line => line.OrderLineId, StringComparer.Ordinal);
        var session = receipt.Command.TableSessionId;
        using var schema = Query("PRAGMA schema_version;"); var cookie = Convert.ToInt64(await schema.ExecuteScalarAsync(token), CultureInfo.InvariantCulture);
        var cursor = DecodeCancelledBillEventCursor(query.Cursor);
        if (cursor is not null && (cursor.Version != 1 || cursor.BranchId != branch || cursor.CommandRequestId != id || cursor.TableSessionId != session || cursor.Source != query.Source || cursor.Limit != query.Limit || cursor.SchemaCookie != cookie || cursor.Before < 1 || cursor.HighWater < cursor.Before || string.IsNullOrWhiteSpace(cursor.AnchorId))) throw new ArgumentException("Mismatched cancelled bill event cursor.");
        var isSession = query.Source == "Session";
        if (!isSession)
        {
            using var orphan = Query("""
                SELECT EXISTS(SELECT 1 FROM cancellation_confirmations entry LEFT JOIN cancellation_requests request USING(branch_id,cancellation_request_id)
                WHERE entry.branch_id=$branch AND request.cancellation_request_id IS NULL AND EXISTS(
                  SELECT 1 FROM json_each(entry.details_json) item JOIN json_each($captured,'$.Lines') line
                    ON json_extract(item.value,'$.Checked.OrderLineId')=json_extract(line.value,'$.order_line_id')));
                """);
            orphan.Parameters.AddWithValue("$captured", evidence);
            if (Convert.ToInt64(await orphan.ExecuteScalarAsync(token), CultureInfo.InvariantCulture) != 0) throw new InvalidDataException("Missing captured cancellation request.");
        }
        var source = isSession ? "table_session_audit entry" : "cancellation_confirmations entry JOIN cancellation_requests request USING(branch_id,cancellation_request_id)";
        var scope = isSession ? "entry.branch_id=$branch AND entry.table_session_id=$session" : "entry.branch_id=$branch AND request.table_session_id=$session";
        var identifier = isSession ? "entry.audit_id" : "entry.cancellation_request_id";
        long high;
        if (cursor is not null)
        {
            high = cursor.HighWater;
            using var anchors = Query($"SELECT EXISTS(SELECT 1 FROM {source} WHERE {scope} AND entry.rowid=$before AND {identifier}=$anchor)+EXISTS(SELECT 1 FROM {source} WHERE {scope} AND entry.rowid=$high);");
            anchors.Parameters.AddWithValue("$session", session); anchors.Parameters.AddWithValue("$before", cursor.Before); anchors.Parameters.AddWithValue("$anchor", cursor.AnchorId); anchors.Parameters.AddWithValue("$high", high);
            if (Convert.ToInt64(await anchors.ExecuteScalarAsync(token), CultureInfo.InvariantCulture) != 2) throw new ArgumentException("Missing cancelled bill event anchor.");
        }
        else
        {
            using var maximum = Query($"SELECT COALESCE(MAX(entry.rowid),0) FROM {source} WHERE {scope};"); maximum.Parameters.AddWithValue("$session", session); high = Convert.ToInt64(await maximum.ExecuteScalarAsync(token), CultureInfo.InvariantCulture);
        }
        var columns = isSession ? "entry.rowid,entry.audit_id,entry.request_id,entry.occurred_at,entry.employee_id,entry.device_id,entry.action,entry.previous_status,entry.current_status,entry.previous_table_id,entry.current_table_id,entry.table_version,entry.reason" : "entry.rowid,entry.cancellation_request_id,entry.occurred_at,entry.employee_id,entry.details_json";
        var rows = new List<(long Row, string Anchor, CashHistoryEvent Event)>();
        using (var read = Query($"SELECT {columns} FROM {source} WHERE {scope} AND entry.rowid<=$high AND ($before IS NULL OR entry.rowid<$before) ORDER BY entry.rowid DESC LIMIT $limit;"))
        {
            read.Parameters.AddWithValue("$session", session); read.Parameters.AddWithValue("$high", high); read.Parameters.AddWithValue("$before", (object?)cursor?.Before ?? DBNull.Value); read.Parameters.AddWithValue("$limit", query.Limit + 1);
            await using var reader = await read.ExecuteReaderAsync(token);
            while (await reader.ReadAsync(token))
            {
                var value = isSession ? SqliteTableSessionCommandTransaction.ReadCashSessionEvent(reader) : SqliteTableSessionCommandTransaction.ReadCashCancellationEvent(reader);
                if (value.Session is not null && value.Session.TableVersion > receipt.TableVersion || value.Cancellation is not null && value.Cancellation.Lines.Any(line => !lines.TryGetValue(line.OrderLineId, out var captured) || line.RequestedQuantity > captured.OriginalQuantity)) throw new InvalidDataException("Foreign or contradictory cancelled bill event evidence.");
                rows.Add((reader.GetInt64(0), reader.GetString(1), value));
            }
        }
        string? next = null;
        if (rows.Count > query.Limit)
        {
            rows.RemoveAt(rows.Count - 1); var last = rows[^1]; next = EncodeCancelledBillEventCursor(new(1, branch, id, session, query.Source, query.Limit, cookie, high, last.Row, last.Anchor));
        }
        return new(1, branch, now.ToUniversalTime(), id, session, query.Source, rows.Select(row => row.Event).ToArray(), next);
    }
    private static string EncodeCancelledBillEventCursor(CancelledBillEventCursor value) => Convert.ToBase64String(JsonSerializer.SerializeToUtf8Bytes(value)).TrimEnd('=').Replace('+', '-').Replace('/', '_');
    private static CancelledBillEventCursor? DecodeCancelledBillEventCursor(string? value)
    {
        if (value is null) return null;
        try
        {
            if (value.Length is 0 or > 4096 || value.Any(c => !char.IsAsciiLetterOrDigit(c) && c is not ('-' or '_'))) throw new ArgumentException();
            var bytes = Convert.FromBase64String(value.Replace('-', '+').Replace('_', '/') + new string('=', (4 - value.Length % 4) % 4));
            var cursor = JsonSerializer.Deserialize<CancelledBillEventCursor>(bytes) ?? throw new ArgumentException();
            if (EncodeCancelledBillEventCursor(cursor) != value) throw new ArgumentException(); return cursor;
        }
        catch (Exception error) when (error is JsonException or FormatException or ArgumentException) { throw new ArgumentException("Invalid cancelled bill event cursor.", error); }
    }
}

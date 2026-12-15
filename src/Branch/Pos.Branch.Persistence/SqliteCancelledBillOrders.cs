using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Pos.Branch.Infrastructure.Sqlite;

public sealed record CancelledBillOrderFilter(string? OrderBatchId = null, string? OrderLineId = null, string? ProductionStationId = null);
public sealed record CancelledBillOrderCriteria(string? OrderBatchId, string? OrderLineId, string? ProductionStationId, int Limit);
public sealed record CancelledBillOrderPage(int SchemaVersion, string BranchId, DateTimeOffset AsOf,
    string CommandRequestId, string TableSessionId, IReadOnlyList<CashHistoryProductionItem> Items, string? NextCursor,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] CancelledBillOrderCriteria? Criteria = null);
public sealed record CancelledBillOrderDetail(int SchemaVersion, string BranchId, DateTimeOffset AsOf,
    string CommandRequestId, string TableSessionId, CashHistoryProductionItem Snapshot, IReadOnlyList<CashHistoryProductionLine> Lines);

public sealed partial class SqliteTableSessionCommandStore
{
    private sealed record CancelledOrderCursor(int Version, string BranchId, string CommandRequestId, string TableSessionId,
        int Limit, long SchemaCookie, long HighWater, long Before, string AnchorId,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? OrderBatchId = null,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? OrderLineId = null,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? ProductionStationId = null);
    private sealed record CancelledOrderRead(CancelledBillOrderPage Page, CancelledBillOrderDetail? Detail);
    public async Task<CancelledBillOrderPage?> ReadCancelledBillOrdersAsync(string branch, string id, DateTimeOffset now,
        int limit = 20, string? cursor = null, CancellationToken token = default, CancelledBillOrderFilter? filters = null) =>
        (await ReadCancelledOrders(branch, id, now, limit, cursor, null, token, filters: filters))?.Page;
    public async Task<CancelledBillOrderDetail?> ReadCancelledBillOrderAsync(string branch, string id, string snapshotId,
        DateTimeOffset now, CancellationToken token = default)
    {
        if (string.IsNullOrWhiteSpace(snapshotId) || snapshotId.Length > 1024 || snapshotId != snapshotId.Trim() || snapshotId.Any(char.IsControl)) throw new ArgumentException("Invalid snapshot identifier.");
        return (await ReadCancelledOrders(branch, id, now, 1, null, snapshotId, token))?.Detail;
    }
    private async Task<CancelledOrderRead?> ReadCancelledOrders(string branch, string id, DateTimeOffset now,
        int limit, string? value, string? snapshotId, CancellationToken token,
        Func<Microsoft.Data.Sqlite.SqliteConnection, Microsoft.Data.Sqlite.SqliteTransaction, CancelledBillOrderDetail, Task>? readEvidence = null, CancelledBillOrderFilter? filters = null)
    {
        filters ??= new();
        foreach (var filter in new[] { filters.OrderBatchId, filters.OrderLineId, filters.ProductionStationId })
            if (filter is not null && (string.IsNullOrWhiteSpace(filter) || filter.Length > 256 || filter != filter.Trim() || filter.Any(char.IsControl))) throw new ArgumentException("Invalid cancelled order filter.");
        var filtered = filters.OrderBatchId is not null || filters.OrderLineId is not null || filters.ProductionStationId is not null;
        ValidateCancelledBillCriteria(new(CommandRequestId: id));
        if (snapshotId is not null && (string.IsNullOrWhiteSpace(snapshotId) || snapshotId.Length > 1024 || snapshotId != snapshotId.Trim() || snapshotId.Any(char.IsControl))) throw new ArgumentException("Invalid snapshot identifier.");
        if (limit is < 1 or > 50) throw new ArgumentException("Invalid cancelled order limit.");
        await using var connection = CancelledHistoryConnection(); await connection.OpenAsync(token); await using var transaction = connection.BeginTransaction(deferred: true);
        Microsoft.Data.Sqlite.SqliteCommand Query(string sql) => TransferItemsPlan.Command(connection, transaction, sql, branch);
        string device, requester, evidence;
        using (var subject = Query("SELECT device_id,requester_employee_id,evidence_json FROM cancel_bill_commands WHERE branch_id=$branch AND request_id=$id;"))
        {
            subject.Parameters.AddWithValue("$id", id); await using var reader = await subject.ExecuteReaderAsync(token);
            if (!await reader.ReadAsync(token)) return null; device = reader.GetString(0); requester = reader.GetString(1); evidence = reader.GetString(2);
        }
        var receipt = await ReadCancelBillRecordAsync(connection, transaction, branch, device, requester, id, token) ?? throw new InvalidDataException("Missing cancelled bill subject.");
        var captured = ReadCancelledBillLines(evidence, receipt.HistoricalLineCount).ToDictionary(line => line.OrderLineId, StringComparer.Ordinal);
        var session = receipt.Command.TableSessionId;
        using var schema = Query("PRAGMA schema_version;"); var cookie = Convert.ToInt64(await schema.ExecuteScalarAsync(token), CultureInfo.InvariantCulture);
        CancelledOrderCursor? cursor = null;
        if (value is not null)
        {
            try
            {
                if (value.Length is 0 or > 4096 || value.Any(c => !char.IsAsciiLetterOrDigit(c) && c is not ('-' or '_'))) throw new ArgumentException();
                var bytes = Convert.FromBase64String(value.Replace('-', '+').Replace('_', '/') + new string('=', (4 - value.Length % 4) % 4));
                cursor = JsonSerializer.Deserialize<CancelledOrderCursor>(bytes) ?? throw new ArgumentException();
                if (EncodeCancelledOrderCursor(cursor) != value || cursor.Version != 1 || cursor.BranchId != branch || cursor.CommandRequestId != id || cursor.TableSessionId != session || cursor.Limit != limit || cursor.OrderBatchId != filters.OrderBatchId || cursor.OrderLineId != filters.OrderLineId || cursor.ProductionStationId != filters.ProductionStationId || cursor.SchemaCookie != cookie || cursor.Before < 1 || cursor.HighWater < cursor.Before || string.IsNullOrWhiteSpace(cursor.AnchorId)) throw new ArgumentException();
            }
            catch (Exception error) when (error is JsonException or FormatException or ArgumentException) { throw new ArgumentException("Invalid cancelled order cursor.", error); }
        }
        const string scope = "branch_id=$branch AND table_session_id=$session";
        long high;
        if (cursor is not null)
        {
            high = cursor.HighWater;
            using var anchors = Query($"SELECT EXISTS(SELECT 1 FROM production_order_snapshots WHERE {scope} AND rowid=$before AND snapshot_id=$anchor)+EXISTS(SELECT 1 FROM production_order_snapshots WHERE {scope} AND rowid=$high);");
            anchors.Parameters.AddWithValue("$session", session); anchors.Parameters.AddWithValue("$before", cursor.Before); anchors.Parameters.AddWithValue("$anchor", cursor.AnchorId); anchors.Parameters.AddWithValue("$high", high);
            if (Convert.ToInt64(await anchors.ExecuteScalarAsync(token), CultureInfo.InvariantCulture) != 2) throw new ArgumentException("Missing cancelled order anchor.");
        }
        else
        {
            using var maximum = Query($"SELECT COALESCE(MAX(rowid),0) FROM production_order_snapshots WHERE {scope};"); maximum.Parameters.AddWithValue("$session", session); high = Convert.ToInt64(await maximum.ExecuteScalarAsync(token), CultureInfo.InvariantCulture);
        }
        var rows = new List<(long Row, CashHistoryProductionItem Item)>(); CancelledBillOrderDetail? detail = null;
        using (var read = Query($"SELECT rowid,snapshot_id,request_id,order_batch_id,table_session_id,table_id,production_station_id,content_schema_version,content_json,content_sha256,created_at FROM production_order_snapshots WHERE {scope} AND rowid<=$high AND ($before IS NULL OR rowid<$before) AND ($snapshot IS NULL OR snapshot_id=$snapshot) AND ($batch IS NULL OR order_batch_id=$batch) AND ($station IS NULL OR production_station_id=$station) ORDER BY rowid DESC LIMIT $limit;"))
        {
            read.Parameters.AddWithValue("$session", session); read.Parameters.AddWithValue("$high", high); read.Parameters.AddWithValue("$before", (object?)cursor?.Before ?? DBNull.Value); read.Parameters.AddWithValue("$snapshot", (object?)snapshotId ?? DBNull.Value); read.Parameters.AddWithValue("$limit", snapshotId is null ? -1 : 1);
            read.Parameters.AddWithValue("$batch", (object?)filters.OrderBatchId ?? DBNull.Value); read.Parameters.AddWithValue("$station", (object?)filters.ProductionStationId ?? DBNull.Value);
            await using var reader = await read.ExecuteReaderAsync(token);
            while (await reader.ReadAsync(token))
            {
                var saved = SqliteTableSessionCommandTransaction.ReadProductionSnapshot(reader);
                if (saved.Lines.Any(line => !captured.TryGetValue(line.OrderLineId, out var anchor) || line.Quantity != anchor.OriginalQuantity)) throw new InvalidDataException("Foreign or contradictory cancelled order snapshot.");
                if (filters.OrderLineId is not null && !saved.Item.OrderLineIds.Contains(filters.OrderLineId, StringComparer.Ordinal)) continue;
                rows.Add((reader.GetInt64(0), saved.Item));
                if (snapshotId is not null) detail = new(1, branch, now.ToUniversalTime(), id, session, saved.Item, saved.Lines);
                if (snapshotId is null && rows.Count > limit) break;
            }
        }
        string? next = null;
        if (rows.Count > limit) { rows.RemoveAt(rows.Count - 1); var last = rows[^1]; next = EncodeCancelledOrderCursor(new(1, branch, id, session, limit, cookie, high, last.Row, last.Item.SnapshotId, filters.OrderBatchId, filters.OrderLineId, filters.ProductionStationId)); }
        if (detail is not null && readEvidence is not null) await readEvidence(connection, transaction, detail);
        return new(new(1, branch, now.ToUniversalTime(), id, session, rows.Select(row => row.Item).ToArray(), next, filtered ? new(filters.OrderBatchId, filters.OrderLineId, filters.ProductionStationId, limit) : null), detail);
    }
    private static string EncodeCancelledOrderCursor(CancelledOrderCursor value) => Convert.ToBase64String(JsonSerializer.SerializeToUtf8Bytes(value)).TrimEnd('=').Replace('+', '-').Replace('/', '_');
}

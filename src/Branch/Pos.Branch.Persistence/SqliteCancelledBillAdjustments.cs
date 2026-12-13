using System.Globalization;
using System.Text.Json;
using Pos.Contracts.Ordering;

namespace Pos.Branch.Infrastructure.Sqlite;

public sealed record CancelledDiscountChange(string? OrderLineId, BranchDiscountState Before, BranchDiscountState After);
public sealed record CancelledPriceChange(string OrderLineId, decimal MasterUnitPrice, decimal PreviousUnitPrice, decimal EffectiveUnitPrice,
    string? Reason, BranchDiscountState BeforeLineDiscount, BranchDiscountState AfterLineDiscount, BranchDiscountState BeforeBillDiscount, BranchDiscountState AfterBillDiscount);
public sealed record CancelledAdjustmentItem(string ActionRequestId, string Source, string DeviceId, string RequesterEmployeeId,
    string ApproverEmployeeId, long TableVersion, DateTimeOffset CommittedAt, CancelledDiscountChange? Discount, CancelledPriceChange? Price);
public sealed record CancelledAdjustmentPage(int SchemaVersion, string BranchId, DateTimeOffset AsOf, string CommandRequestId,
    string TableSessionId, string Source, IReadOnlyList<CancelledAdjustmentItem> Items, string? NextCursor);

public sealed partial class SqliteTableSessionCommandStore
{
    private sealed record CancelledAdjustmentCursor(int Version, string BranchId, string CommandRequestId, string TableSessionId,
        string Source, int Limit, long Cookie, long High, long Before, string Anchor);
    public async Task<CancelledAdjustmentPage?> ReadCancelledBillAdjustmentsAsync(string branch, string id, DateTimeOffset now,
        string source = "Discount", int limit = 10, string? value = null, CancellationToken token = default)
    {
        ValidateCancelledBillCriteria(new(CommandRequestId: id)); if (source is not ("Discount" or "PriceOverride") || limit is < 1 or > 20) throw new ArgumentException("Invalid adjustment history query.");
        await using var connection = CancelledHistoryConnection(); await connection.OpenAsync(token); await using var transaction = connection.BeginTransaction(deferred: true);
        Microsoft.Data.Sqlite.SqliteCommand Query(string sql) => TransferItemsPlan.Command(connection, transaction, sql, branch);
        string device, requester, evidence;
        using (var read = Query("SELECT device_id,requester_employee_id,evidence_json FROM cancel_bill_commands WHERE branch_id=$branch AND request_id=$id;"))
        {
            read.Parameters.AddWithValue("$id", id); await using var reader = await read.ExecuteReaderAsync(token);
            if (!await reader.ReadAsync(token)) return null; device = reader.GetString(0); requester = reader.GetString(1); evidence = reader.GetString(2);
        }
        var final = await ReadCancelBillRecordAsync(connection, transaction, branch, device, requester, id, token) ?? throw new InvalidDataException("Missing finalization.");
        var lines = ReadCancelledBillLines(evidence, final.HistoricalLineCount).Select(line => line.OrderLineId).ToHashSet(StringComparer.Ordinal); var session = final.Command.TableSessionId;
        using var schema = Query("PRAGMA schema_version;"); var cookie = Convert.ToInt64(await schema.ExecuteScalarAsync(token), CultureInfo.InvariantCulture);
        CancelledAdjustmentCursor? cursor = null;
        if (value is not null)
        {
            try
            {
                if (value.Length is 0 or > 4096 || value.Any(c => !char.IsAsciiLetterOrDigit(c) && c is not ('-' or '_'))) throw new ArgumentException();
                cursor = JsonSerializer.Deserialize<CancelledAdjustmentCursor>(Convert.FromBase64String(value.Replace('-', '+').Replace('_', '/') + new string('=', (4 - value.Length % 4) % 4))) ?? throw new ArgumentException();
                if (EncodeCancelledAdjustment(cursor) != value || cursor.Version != 1 || cursor.BranchId != branch || cursor.CommandRequestId != id || cursor.TableSessionId != session || cursor.Source != source || cursor.Limit != limit || cursor.Cookie != cookie || cursor.Before < 1 || cursor.High < cursor.Before || string.IsNullOrWhiteSpace(cursor.Anchor)) throw new ArgumentException();
            }
            catch (Exception error) when (error is ArgumentException or JsonException or FormatException) { throw new ArgumentException("Invalid adjustment cursor.", error); }
        }
        var discount = source == "Discount"; var table = discount ? "discount_commands" : "price_override_commands"; var action = discount ? "ApplyDiscount" : "OverrideItemPrice";
        const string scope = "entry.branch_id=$branch AND (entry.table_session_id=$session OR EXISTS(SELECT 1 FROM table_session_audit a WHERE a.branch_id=entry.branch_id AND a.request_id=entry.request_id AND a.table_session_id=$session AND a.action=$action))";
        Microsoft.Data.Sqlite.SqliteCommand Scoped(string sql) { var command = Query(sql); command.Parameters.AddWithValue("$session", session); command.Parameters.AddWithValue("$action", action); return command; }
        long high;
        if (cursor is not null)
        {
            high = cursor.High; using var anchors = Scoped($"SELECT EXISTS(SELECT 1 FROM {table} entry WHERE {scope} AND entry.rowid=$before AND entry.request_id=$anchor)+EXISTS(SELECT 1 FROM {table} entry WHERE {scope} AND entry.rowid=$high);");
            anchors.Parameters.AddWithValue("$before", cursor.Before); anchors.Parameters.AddWithValue("$anchor", cursor.Anchor); anchors.Parameters.AddWithValue("$high", high);
            if (Convert.ToInt64(await anchors.ExecuteScalarAsync(token), CultureInfo.InvariantCulture) != 2) throw new ArgumentException("Missing adjustment anchor.");
        }
        else
        {
            using var maximum = Scoped($"SELECT COALESCE(MAX(entry.rowid),0) FROM {table} entry WHERE {scope};"); high = Convert.ToInt64(await maximum.ExecuteScalarAsync(token), CultureInfo.InvariantCulture);
        }
        var rows = new List<(long Row, string Request, string Device, string Employee)>();
        using (var read = Scoped($"SELECT entry.rowid,entry.request_id,entry.device_id,entry.requester_employee_id FROM {table} entry WHERE {scope} AND entry.rowid<=$high AND ($before IS NULL OR entry.rowid<$before) ORDER BY entry.rowid DESC LIMIT $limit;"))
        {
            read.Parameters.AddWithValue("$high", high); read.Parameters.AddWithValue("$before", (object?)cursor?.Before ?? DBNull.Value); read.Parameters.AddWithValue("$limit", limit + 1);
            await using var reader = await read.ExecuteReaderAsync(token); while (await reader.ReadAsync(token)) rows.Add((reader.GetInt64(0), reader.GetString(1), reader.GetString(2), reader.GetString(3)));
        }
        var items = new List<CancelledAdjustmentItem>();
        void Anchor(string observedSession, string? line, long version) { if (observedSession != session || line is not null && !lines.Contains(line) || version > final.Command.ExpectedVersion) throw new InvalidDataException("Foreign or future adjustment evidence."); }
        foreach (var row in rows)
        {
            if (discount)
            {
                var saved = await ReadDiscountRecordAsync(connection, transaction, branch, row.Device, row.Employee, row.Request, token) ?? throw new InvalidDataException("Missing discount evidence.");
                Anchor(saved.Command.TableSessionId, saved.Command.OrderLineId, saved.TableVersion);
                items.Add(new(row.Request, source, row.Device, row.Employee, saved.ApproverEmployeeId, saved.TableVersion, saved.CommittedAt, new(saved.Command.OrderLineId, saved.Before, saved.After), null));
            }
            else
            {
                var saved = await ReadPriceOverrideRecordAsync(connection, transaction, branch, row.Device, row.Employee, row.Request, token) ?? throw new InvalidDataException("Missing price evidence.");
                Anchor(saved.Command.TableSessionId, saved.Command.OrderLineId, saved.TableVersion);
                items.Add(new(row.Request, source, row.Device, row.Employee, saved.ApproverEmployeeId, saved.TableVersion, saved.CommittedAt, null,
                    new(saved.Command.OrderLineId, saved.MasterUnitPrice, saved.PreviousUnitPrice, saved.EffectiveUnitPrice, saved.Command.Reason, saved.BeforeLineDiscount, saved.AfterLineDiscount, saved.BeforeBillDiscount, saved.AfterBillDiscount)));
            }
        }
        string? next = null;
        if (items.Count > limit) { items.RemoveAt(items.Count - 1); var last = rows[limit - 1]; next = EncodeCancelledAdjustment(new(1, branch, id, session, source, limit, cookie, high, last.Row, last.Request)); }
        return new(1, branch, now.ToUniversalTime(), id, session, source, items.ToArray(), next);
    }
    private static string EncodeCancelledAdjustment(CancelledAdjustmentCursor value) => Convert.ToBase64String(JsonSerializer.SerializeToUtf8Bytes(value)).TrimEnd('=').Replace('+', '-').Replace('/', '_');
}

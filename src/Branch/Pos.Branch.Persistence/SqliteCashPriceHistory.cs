using System.Globalization;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Pos.Contracts.Ordering;

namespace Pos.Branch.Infrastructure.Sqlite;

public sealed record HistoryDiscountChange(string? OrderLineId, BranchDiscountState Before, BranchDiscountState After);
public sealed record HistoryPriceChange(string OrderLineId, decimal MasterUnitPrice, decimal PreviousUnitPrice, decimal EffectiveUnitPrice, string? Reason,
    BranchDiscountState BeforeLineDiscount, BranchDiscountState AfterLineDiscount, BranchDiscountState BeforeBillDiscount, BranchDiscountState AfterBillDiscount);
public sealed record HistoryDraftPriceChange(string? PreviousActionRequestId, string DraftLineId, string SellableItemId,
    decimal MasterUnitPrice, decimal PreviousUnitPrice, decimal EffectiveUnitPrice, string? Reason);
public sealed record CashPriceHistoryItem(string ActionRequestId, string Source, string DeviceId, string RequesterEmployeeId,
    string ApproverEmployeeId, long TableVersion, DateTimeOffset CommittedAt, HistoryDiscountChange? Discount, HistoryPriceChange? Price, HistoryDraftPriceChange? DraftPrice);
public sealed record CashPriceHistoryPage(int SchemaVersion, string BranchId, DateTimeOffset AsOf, string RequestId, string TableSessionId,
    string PaymentRequestId, long PaymentPendingVersion, string Source, IReadOnlyList<CashPriceHistoryItem> Items, string? NextCursor);

public sealed partial class SqliteTableSessionCommandStore
{
    private sealed record CashPriceCursor(int Version, string BranchId, string RequestId, string SessionId, string PaymentId,
        string Source, int Limit, long Cookie, long High, long Before, string Anchor);
    public async Task<CashPriceHistoryPage?> ReadCashPriceHistoryAsync(string branch, string id, DateTimeOffset now, string source = "Discount",
        int limit = 10, string? value = null, CancellationToken token = default)
    {
        if (string.IsNullOrWhiteSpace(id) || id.Length > 256 || id != id.Trim() || id.Any(char.IsControl) || source is not ("Discount" or "PriceOverride" or "DraftPrice") || limit is < 1 or > 20) throw new ArgumentException("Invalid cash price history query.");
        await using var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = _connections.DatabasePath, Mode = SqliteOpenMode.ReadOnly, Pooling = false, DefaultTimeout = 5 }.ToString());
        await connection.OpenAsync(token); await using var transaction = connection.BeginTransaction(deferred: true);
        var subject = await SqliteTableSessionCommandTransaction.ReadCapturedCashSubject(connection, transaction, branch, id, token); if (subject is null) return null;
        var (session, payment, version) = subject.Value;
        SqliteCommand Query(string sql) => TransferItemsPlan.Command(connection, transaction, sql, branch);
        using var schema = Query("PRAGMA schema_version;"); var cookie = Convert.ToInt64(await schema.ExecuteScalarAsync(token), CultureInfo.InvariantCulture);
        CashPriceCursor? cursor = null;
        if (value is not null)
        {
            try
            {
                if (value.Length is 0 or > 4096 || value.Any(c => !char.IsAsciiLetterOrDigit(c) && c is not ('-' or '_'))) throw new ArgumentException();
                cursor = JsonSerializer.Deserialize<CashPriceCursor>(Convert.FromBase64String(value.Replace('-', '+').Replace('_', '/') + new string('=', (4 - value.Length % 4) % 4))) ?? throw new ArgumentException();
                if (EncodeCashPrice(cursor) != value || cursor.Version != 1 || cursor.BranchId != branch || cursor.RequestId != id || cursor.SessionId != session || cursor.PaymentId != payment || cursor.Source != source || cursor.Limit != limit || cursor.Cookie != cookie || cursor.Before < 1 || cursor.High < cursor.Before || string.IsNullOrWhiteSpace(cursor.Anchor)) throw new ArgumentException();
            }
            catch (Exception error) when (error is JsonException or ArgumentException or FormatException) { throw new ArgumentException("Invalid cash price history cursor.", error); }
        }
        var table = source == "Discount" ? "discount_commands" : source == "PriceOverride" ? "price_override_commands" : "draft_price_authorizations";
        var action = source == "Discount" ? "ApplyDiscount" : "OverrideItemPrice";
        const string scope = "entry.branch_id=$branch AND (entry.table_session_id=$session OR EXISTS(SELECT 1 FROM table_session_audit a WHERE a.branch_id=entry.branch_id AND a.request_id=entry.request_id AND a.table_session_id=$session AND a.action=$action))";
        SqliteCommand Scoped(string sql) { var command = Query(sql); command.Parameters.AddWithValue("$session", session); command.Parameters.AddWithValue("$action", action); return command; }
        long high;
        if (cursor is not null)
        {
            high = cursor.High; using var anchors = Scoped($"SELECT EXISTS(SELECT 1 FROM {table} entry WHERE {scope} AND entry.rowid=$before AND entry.request_id=$anchor)+EXISTS(SELECT 1 FROM {table} entry WHERE {scope} AND entry.rowid=$high);");
            anchors.Parameters.AddWithValue("$before", cursor.Before); anchors.Parameters.AddWithValue("$anchor", cursor.Anchor); anchors.Parameters.AddWithValue("$high", high);
            if (Convert.ToInt64(await anchors.ExecuteScalarAsync(token), CultureInfo.InvariantCulture) != 2) throw new ArgumentException("Missing cash price anchor.");
        }
        else { using var maximum = Scoped($"SELECT COALESCE(MAX(entry.rowid),0) FROM {table} entry WHERE {scope};"); high = Convert.ToInt64(await maximum.ExecuteScalarAsync(token), CultureInfo.InvariantCulture); }
        var rows = new List<(long Row, string Id, string Device, string Employee)>();
        using (var read = Scoped($"SELECT entry.rowid,entry.request_id,entry.device_id,entry.requester_employee_id FROM {table} entry WHERE {scope} AND entry.rowid<=$high AND ($before IS NULL OR entry.rowid<$before) ORDER BY entry.rowid DESC LIMIT $limit;"))
        {
            read.Parameters.AddWithValue("$high", high); read.Parameters.AddWithValue("$before", (object?)cursor?.Before ?? DBNull.Value); read.Parameters.AddWithValue("$limit", limit + 1);
            await using var reader = await read.ExecuteReaderAsync(token); while (await reader.ReadAsync(token)) rows.Add((reader.GetInt64(0), reader.GetString(1), reader.GetString(2), reader.GetString(3)));
        }
        void Bind(string observed, long observedVersion) { if (observed != session || observedVersion >= version) throw new InvalidDataException("Foreign or post-payment price evidence."); }
        var items = new List<CashPriceHistoryItem>();
        foreach (var row in rows)
        {
            if (source == "Discount")
            {
                var saved = await ReadDiscountRecordAsync(connection, transaction, branch, row.Device, row.Employee, row.Id, token) ?? throw new InvalidDataException("Missing discount evidence."); Bind(saved.Command.TableSessionId, saved.TableVersion);
                items.Add(new(row.Id, source, row.Device, row.Employee, saved.ApproverEmployeeId, saved.TableVersion, saved.CommittedAt, new(saved.Command.OrderLineId, saved.Before, saved.After), null, null));
            }
            else if (source == "PriceOverride")
            {
                var saved = await ReadPriceOverrideRecordAsync(connection, transaction, branch, row.Device, row.Employee, row.Id, token) ?? throw new InvalidDataException("Missing price evidence."); Bind(saved.Command.TableSessionId, saved.TableVersion);
                items.Add(new(row.Id, source, row.Device, row.Employee, saved.ApproverEmployeeId, saved.TableVersion, saved.CommittedAt, null, new(saved.Command.OrderLineId, saved.MasterUnitPrice, saved.PreviousUnitPrice, saved.EffectiveUnitPrice, saved.Command.Reason, saved.BeforeLineDiscount, saved.AfterLineDiscount, saved.BeforeBillDiscount, saved.AfterBillDiscount), null));
            }
            else
            {
                var saved = await ReadDraftPriceRecordAsync(connection, transaction, branch, row.Device, row.Employee, row.Id, token) ?? throw new InvalidDataException("Missing draft evidence."); Bind(saved.Command.TableSessionId, saved.TableVersion);
                if (saved.Command.PreviousAuthorizationId is string previous)
                {
                    var parent = await ReadDraftPriceRecordAsync(connection, transaction, branch, row.Device, row.Employee, previous, token) ?? throw new InvalidDataException("Missing draft predecessor."); Bind(parent.Command.TableSessionId, parent.TableVersion);
                    if (parent.Command.DraftLineId != saved.Command.DraftLineId || parent.Command.SellableItemId != saved.Command.SellableItemId || parent.MasterUnitPrice != saved.MasterUnitPrice || parent.EffectiveUnitPrice != saved.PreviousUnitPrice || parent.TableVersion > saved.Command.ExpectedVersion || parent.Command.PreviousAuthorizationId is null && parent.PreviousUnitPrice != parent.MasterUnitPrice) throw new InvalidDataException("Contradictory draft predecessor.");
                }
                else if (saved.PreviousUnitPrice != saved.MasterUnitPrice) throw new InvalidDataException("Invalid draft origin.");
                items.Add(new(row.Id, source, row.Device, row.Employee, saved.ApproverEmployeeId, saved.TableVersion, saved.CommittedAt, null, null, new(saved.Command.PreviousAuthorizationId, saved.Command.DraftLineId, saved.Command.SellableItemId, saved.MasterUnitPrice, saved.PreviousUnitPrice, saved.EffectiveUnitPrice, saved.Command.Reason)));
            }
            var item = items[^1];
            if (new[] { item.DeviceId, item.RequesterEmployeeId, item.ApproverEmployeeId }.Any(text => string.IsNullOrWhiteSpace(text) || text.Length > 256 || text != text.Trim() || text.Any(char.IsControl))) throw new InvalidDataException("Invalid recorded price actor.");
        }
        string? next = null;
        if (items.Count > limit) { items.RemoveAt(items.Count - 1); var last = rows[limit - 1]; next = EncodeCashPrice(new(1, branch, id, session, payment, source, limit, cookie, high, last.Row, last.Id)); }
        return new(1, branch, now.ToUniversalTime(), id, session, payment, version, source, items.ToArray(), next);
    }
    private static string EncodeCashPrice(CashPriceCursor value) => Convert.ToBase64String(JsonSerializer.SerializeToUtf8Bytes(value)).TrimEnd('=').Replace('+', '-').Replace('/', '_');
}

internal sealed partial class SqliteTableSessionCommandTransaction
{
    internal static async Task<(string Session, string Payment, long Version)?> ReadCapturedCashSubject(SqliteConnection connection, SqliteTransaction transaction, string branch, string id, CancellationToken token)
    {
        SqliteCommand Query(string sql) => TransferItemsPlan.Command(connection, transaction, sql, branch);
        CashHistoryItem item; CashHistoryBill bill; CashSaleResult sale; string snapshot;
        using (var read = Query($"SELECT {CashHistoryColumns} FROM {CashHistoryJoin} WHERE sale.branch_id=$branch AND sale.request_id=$id;"))
        {
            read.Parameters.AddWithValue("$id", id); await using var reader = await read.ExecuteReaderAsync(token); if (!await reader.ReadAsync(token)) return null;
            item = ReadCashHistoryItem(reader); snapshot = reader.GetString(6); var captured = ReadCashHistorySnapshot(snapshot, branch, item); bill = captured.Bill ?? throw new InvalidDataException("Missing captured bill proof.");
            sale = JsonSerializer.Deserialize<CashSaleResult>(reader.GetString(3)) ?? throw new InvalidDataException("Missing cash result.");
            if (JsonSerializer.Serialize(sale) != reader.GetString(3) || sale.ExpectedVersion >= long.MaxValue - 2) throw new InvalidDataException("Invalid cash result proof.");
        }
        using var proof = Query("""
            SELECT (SELECT COUNT(*) FROM command_receipts WHERE branch_id=$branch AND request_id=$payment AND table_session_id=$session AND table_version=$version AND session_status='PaymentPending' AND outcome='BranchAccepted' AND error_code IS NULL)
              +(SELECT COUNT(*) FROM bill_preview_snapshots WHERE branch_id=$branch AND request_id=$payment AND table_session_id=$session AND content_json=$snapshot)
              +(SELECT COUNT(*) FROM table_session_audit WHERE branch_id=$branch AND request_id=$id AND table_session_id=$session AND action='CompletePayment' AND previous_status='PaymentInProgress' AND current_status='Completed' AND table_version=$closed AND employee_id=$employee AND device_id=$device AND occurred_at=$at)
              +(SELECT COUNT(*) FROM cloud_sync_outbox WHERE branch_id=$branch AND request_id=$id AND table_session_id=$session AND action='CompletePayment' AND table_version=$closed AND created_at=$at);
            """);
        foreach (var (key, value) in new (string, object)[] { ("$payment", bill.PaymentRequestId), ("$session", item.TableSessionId), ("$version", sale.ExpectedVersion), ("$closed", sale.ExpectedVersion + 2), ("$id", id), ("$employee", item.EmployeeId), ("$device", item.DeviceId), ("$at", item.CapturedAt.ToString("O", CultureInfo.InvariantCulture)), ("$snapshot", snapshot) }) proof.Parameters.AddWithValue(key, value);
        if (Convert.ToInt64(await proof.ExecuteScalarAsync(token), CultureInfo.InvariantCulture) != 4) throw new InvalidDataException("Uncorrelated captured cash proof.");
        return (item.TableSessionId, bill.PaymentRequestId, sale.ExpectedVersion);
    }
}

using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Pos.Contracts.Ordering;

namespace Pos.Branch.Infrastructure.Sqlite;

public sealed partial class SqliteTableSessionCommandStore
{
    private sealed record CancelledHistoryCursor(string BranchId, string Key, long HighWater, long Before, string AnchorId);
    private static bool CancelledHistoryDate(string? value) => value is null or "Today" || value.Length == 10 && DateOnly.TryParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _);
    private static (DateTimeOffset Start, DateTimeOffset End) CancelledHistoryBounds(string value)
    {
        var day = DateOnly.ParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture); var zone = TimeZoneInfo.FindSystemTimeZoneById("Asia/Bangkok");
        var start = new DateTimeOffset(TimeZoneInfo.ConvertTimeToUtc(day.ToDateTime(TimeOnly.MinValue), zone));
        var last = day.ToDateTime(TimeOnly.MaxValue); var end = new DateTimeOffset(last, zone.GetUtcOffset(last)).ToUniversalTime().AddTicks(1);
        return (start, end);
    }
    public static void ValidateCancelledBillCriteria(BranchCancelledBillCriteria query)
    {
        static bool Id(string? value) => value is null || !string.IsNullOrWhiteSpace(value) && value.Length <= 128 && value == value.Trim() && !value.Any(char.IsControl);
        if (!CancelledHistoryDate(query.BusinessDate) || !Id(query.RequesterEmployeeId) || !Id(query.ApproverEmployeeId) || query.ReasonContains is not null && (string.IsNullOrWhiteSpace(query.ReasonContains) || query.ReasonContains.Length > 500 || query.ReasonContains != query.ReasonContains.Trim() || query.ReasonContains.Any(char.IsControl)) || query.Limit is < 1 or > 50 || !Id(query.TableId) || !Id(query.TableSessionId) || query.CommandRequestId is not null && (!Guid.TryParseExact(query.CommandRequestId, "D", out var id) || id.ToString("D") != query.CommandRequestId)) throw new ArgumentException("Invalid cancelled bill history criteria.");
    }
    public async Task<BranchCancelledBillPage> ReadCancelledBillsAsync(string branch, BranchCancelledBillCriteria criteria, string? cursor, DateTimeOffset now, CancellationToken token = default)
    {
        ValidateCancelledBillCriteria(criteria);
        if (criteria.BusinessDate == "Today")
        {
            if (cursor is not null) throw new ArgumentException("Pin the resolved business date before continuing.");
            criteria = criteria with { BusinessDate = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeBySystemTimeZoneId(now, "Asia/Bangkok").DateTime).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) };
        }
        var bounds = criteria.BusinessDate is null ? ((DateTimeOffset Start, DateTimeOffset End)?)null : CancelledHistoryBounds(criteria.BusinessDate);

        var key = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(criteria))));
        var saved = DecodeCancelledHistoryCursor(cursor);
        if (saved is not null && (saved.BranchId != branch || saved.Key != key || saved.Before <= 0 || saved.Before > saved.HighWater || !Guid.TryParseExact(saved.AnchorId, "D", out var anchorId) || anchorId.ToString("D") != saved.AnchorId)) throw new ArgumentException("Invalid cancelled bill history cursor.");
        await using var connection = CancelledHistoryConnection(); await connection.OpenAsync(token); await using var transaction = connection.BeginTransaction(deferred: true);
        SqliteCommand Query(string sql)
        {
            var q = TransferItemsPlan.Command(connection, transaction, sql, branch);
            q.Parameters.AddWithValue("$start", bounds is null ? DBNull.Value : bounds.Value.Start.ToString("O", CultureInfo.InvariantCulture));
            q.Parameters.AddWithValue("$end", bounds is null ? DBNull.Value : bounds.Value.End.ToString("O", CultureInfo.InvariantCulture)); return q;
        }
        long high;
        if (saved is not null)
        {
            high = saved.HighWater;
            using var anchor = Query("SELECT EXISTS(SELECT 1 FROM cancel_bill_commands WHERE branch_id=$branch AND rowid=$before AND request_id=$anchor)+EXISTS(SELECT 1 FROM cancel_bill_commands WHERE branch_id=$branch AND rowid=$high);");
            anchor.Parameters.AddWithValue("$before", saved.Before); anchor.Parameters.AddWithValue("$anchor", saved.AnchorId); anchor.Parameters.AddWithValue("$high", high);
            if (Convert.ToInt64(await anchor.ExecuteScalarAsync(token), CultureInfo.InvariantCulture) != 2) throw new ArgumentException("Invalid cancelled bill history anchor.");
        }
        else
        {
            using var maximum = Query("SELECT COALESCE(MAX(rowid),0) FROM cancel_bill_commands WHERE branch_id=$branch;"); high = Convert.ToInt64(await maximum.ExecuteScalarAsync(token), CultureInfo.InvariantCulture);
        }
        var rows = new List<(long Row, string Id, string Device, string Requester)>();
        using (var read = Query("""
            SELECT rowid,request_id,device_id,requester_employee_id FROM cancel_bill_commands
            WHERE branch_id=$branch AND rowid<=$high AND ($before IS NULL OR rowid<$before)
              AND ($table IS NULL OR json_extract(receipt_json,'$.TableId')=$table)
              AND ($session IS NULL OR table_session_id=$session) AND ($id IS NULL OR request_id=$id)
              AND ($start IS NULL OR created_at >= $start AND created_at < $end)
              AND ($requester IS NULL OR requester_employee_id=$requester) AND ($approver IS NULL OR approver_employee_id=$approver)
              AND ($reason IS NULL OR instr(json_extract(receipt_json,'$.Command.Reason'),$reason)>0)
            ORDER BY rowid DESC LIMIT $limit;
            """))
        {
            read.Parameters.AddWithValue("$high", high); read.Parameters.AddWithValue("$before", (object?)saved?.Before ?? DBNull.Value); read.Parameters.AddWithValue("$table", (object?)criteria.TableId ?? DBNull.Value);
            read.Parameters.AddWithValue("$session", (object?)criteria.TableSessionId ?? DBNull.Value); read.Parameters.AddWithValue("$id", (object?)criteria.CommandRequestId ?? DBNull.Value); read.Parameters.AddWithValue("$limit", criteria.Limit + 1);
            read.Parameters.AddWithValue("$requester", (object?)criteria.RequesterEmployeeId ?? DBNull.Value); read.Parameters.AddWithValue("$approver", (object?)criteria.ApproverEmployeeId ?? DBNull.Value); read.Parameters.AddWithValue("$reason", (object?)criteria.ReasonContains ?? DBNull.Value);
            await using var reader = await read.ExecuteReaderAsync(token); while (await reader.ReadAsync(token)) rows.Add((reader.GetInt64(0), reader.GetString(1), reader.GetString(2), reader.GetString(3)));
        }
        var receipts = new List<BranchCancelBillReceipt>();
        foreach (var row in rows)
        {
            var receipt = await ReadCancelBillRecordAsync(connection, transaction, branch, row.Device, row.Requester, row.Id, token) ?? throw new InvalidDataException("Missing cancelled bill evidence.");
            if (criteria.TableId is not null && receipt.TableId != criteria.TableId || criteria.TableSessionId is not null && receipt.Command.TableSessionId != criteria.TableSessionId || criteria.CommandRequestId is not null && receipt.Command.CommandRequestId != criteria.CommandRequestId || criteria.RequesterEmployeeId is not null && receipt.RequesterEmployeeId != criteria.RequesterEmployeeId || criteria.ApproverEmployeeId is not null && receipt.ApproverEmployeeId != criteria.ApproverEmployeeId || criteria.ReasonContains is not null && (receipt.Command.Reason is null || !receipt.Command.Reason.Contains(criteria.ReasonContains, StringComparison.Ordinal)) || bounds is not null && (receipt.CommittedAt < bounds.Value.Start || receipt.CommittedAt >= bounds.Value.End)) throw new InvalidDataException("Contradictory cancelled bill history criteria.");
            receipts.Add(receipt);
        }
        string? next = null;
        if (rows.Count > criteria.Limit)
        {
            var last = rows[criteria.Limit - 1]; next = EncodeCancelledHistoryCursor(new(branch, key, high, last.Row, last.Id)); receipts.RemoveAt(receipts.Count - 1);
        }
        return new(1, branch, criteria, receipts, next, now.ToUniversalTime());
    }
    public async Task<BranchCancelledBillDetail?> ReadCancelledBillDetailAsync(string branch, string id, DateTimeOffset now, CancellationToken token = default)
    {
        if (!Guid.TryParseExact(id, "D", out var parsed) || parsed.ToString("D") != id) throw new ArgumentException("Invalid cancelled bill identity.");
        await using var connection = CancelledHistoryConnection(); await connection.OpenAsync(token); await using var transaction = connection.BeginTransaction(deferred: true);
        using var query = TransferItemsPlan.Command(connection, transaction, "SELECT device_id,requester_employee_id,evidence_json FROM cancel_bill_commands WHERE branch_id=$branch AND request_id=$id;", branch);
        query.Parameters.AddWithValue("$id", id); string device, requester, evidence;
        await using (var reader = await query.ExecuteReaderAsync(token))
        {
            if (!await reader.ReadAsync(token)) return null; device = reader.GetString(0); requester = reader.GetString(1); evidence = reader.GetString(2);
        }
        var receipt = await ReadCancelBillRecordAsync(connection, transaction, branch, device, requester, id, token) ?? throw new InvalidDataException("Missing cancelled bill receipt.");
        return new(1, branch, receipt, ReadCancelledBillLines(evidence, receipt.HistoricalLineCount), now.ToUniversalTime());
    }
    private static IReadOnlyList<BranchCancelledBillLine> ReadCancelledBillLines(string evidence, int expectedCount)
    {
        using var document = JsonDocument.Parse(evidence); var lines = new List<BranchCancelledBillLine>(); var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var value in document.RootElement.GetProperty("Lines").EnumerateArray())
        {
            string Text(string name) => value.GetProperty(name).GetString() ?? throw new InvalidDataException("Missing cancelled bill line text.");
            decimal Price(string name) => decimal.TryParse(Text(name), NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out var price) && price >= 0 ? price : throw new InvalidDataException("Invalid cancelled bill line price.");
            var line = new BranchCancelledBillLine(Text("order_line_id"), Text("sellable_item_id"), Text("display_name"), value.GetProperty("original_quantity").GetInt32(), value.GetProperty("active_quantity").GetInt32(), Text("status"), Price("unit_price"), Price("master_unit_price"), Text("fulfillment_type"), value.GetProperty("comment").ValueKind == JsonValueKind.Null ? null : Text("comment"));
            if (string.IsNullOrWhiteSpace(line.OrderLineId) || !seen.Add(line.OrderLineId) || string.IsNullOrWhiteSpace(line.SellableItemId) || string.IsNullOrWhiteSpace(line.DisplayName) || line.OriginalQuantity < 1 || line.ActiveQuantity != 0 || line.Status is not ("Active" or "Cancelled") || line.FulfillmentType is not ("DineIn" or "Takeaway")) throw new InvalidDataException("Invalid cancelled bill line evidence.");
            lines.Add(line);
        }
        if (lines.Count != expectedCount) throw new InvalidDataException("Contradictory cancelled bill line count.");
        return lines;
    }
    private SqliteConnection CancelledHistoryConnection() => new(new SqliteConnectionStringBuilder { DataSource = _connections.DatabasePath, Mode = SqliteOpenMode.ReadOnly, Pooling = false, DefaultTimeout = 5 }.ToString());
    private static string EncodeCancelledHistoryCursor(CancelledHistoryCursor value) => Convert.ToBase64String(JsonSerializer.SerializeToUtf8Bytes(value)).TrimEnd('=').Replace('+', '-').Replace('/', '_');
    private static CancelledHistoryCursor? DecodeCancelledHistoryCursor(string? value)
    {
        if (value is null) return null;
        try
        {
            if (value.Length is 0 or > 2048 || value.Any(c => !char.IsAsciiLetterOrDigit(c) && c != '-' && c != '_')) throw new ArgumentException();
            var bytes = Convert.FromBase64String(value.Replace('-', '+').Replace('_', '/') + new string('=', (4 - value.Length % 4) % 4));
            var cursor = JsonSerializer.Deserialize<CancelledHistoryCursor>(bytes) ?? throw new ArgumentException();
            if (EncodeCancelledHistoryCursor(cursor) != value) throw new ArgumentException(); return cursor;
        }
        catch (Exception error) when (error is FormatException or JsonException or ArgumentException) { throw new ArgumentException("Invalid cancelled bill history cursor.", error); }
    }
}

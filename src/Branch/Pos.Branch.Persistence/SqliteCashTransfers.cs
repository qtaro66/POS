using System.Globalization;
using System.Text.Json;
using Pos.Contracts.Ordering;
using Pos.Domain.Billing;

namespace Pos.Branch.Infrastructure.Sqlite;

public sealed record CashTransferOption(string OptionId, string DisplayName, int QuantityPerItem);
public sealed record CashTransferLine(string SourceOrderLineId, string DestinationOrderLineId, string DisplayName,
    int AvailableQuantity, int MovedQuantity, int RemainingQuantity, int NotifyQuantity, string FulfillmentType, string? Comment,
    IReadOnlyList<CashTransferOption> Options);
public sealed record CashTransferItem(string TransferRequestId, string Direction, string EmployeeId, string DeviceId,
    string SourceSessionId, string DestinationSessionId, string SourceTableId, string DestinationTableId, long SourceVersion,
    long DestinationVersion, DateTimeOffset CommittedAt, string Reason, IReadOnlyList<CashTransferLine> Lines);
public sealed record CashTransferPage(int SchemaVersion, string BranchId, DateTimeOffset AsOf, string RequestId,
    string TableSessionId, string PaymentRequestId, long PaymentPendingVersion, IReadOnlyList<CashTransferItem> Items, string? NextCursor);

public sealed partial class SqliteTableSessionCommandStore
{
    private sealed record CashTransferCursor(int Version, string BranchId, string RequestId, string TableSessionId, string PaymentRequestId,
        int Limit, long Cookie, long High, long Before, string Anchor);
    public async Task<CashTransferPage?> ReadCashTransfersAsync(string branch, string id, DateTimeOffset now,
        int limit = 10, string? value = null, CancellationToken token = default)
    {
        if (string.IsNullOrWhiteSpace(id) || id.Length > 256 || id != id.Trim() || id.Any(char.IsControl) || limit is < 1 or > 20) throw new ArgumentException("Invalid cash transfer history criteria.");
        await using var connection = CancelledHistoryConnection(); await connection.OpenAsync(token); await using var transaction = connection.BeginTransaction(deferred: true);
        Microsoft.Data.Sqlite.SqliteCommand Query(string sql) => TransferItemsPlan.Command(connection, transaction, sql, branch);
        var subject = await SqliteTableSessionCommandTransaction.ReadCapturedCashSubject(connection, transaction, branch, id, token); if (subject is null) return null;
        var (session, payment, ceiling) = subject.Value;
        using var schema = Query("PRAGMA schema_version;"); var cookie = Convert.ToInt64(await schema.ExecuteScalarAsync(token), CultureInfo.InvariantCulture);
        CashTransferCursor? cursor = null;
        if (value is not null)
        {
            try
            {
                if (value.Length is 0 or > 4096 || value.Any(c => !char.IsAsciiLetterOrDigit(c) && c is not ('-' or '_'))) throw new ArgumentException();
                cursor = JsonSerializer.Deserialize<CashTransferCursor>(Convert.FromBase64String(value.Replace('-', '+').Replace('_', '/') + new string('=', (4 - value.Length % 4) % 4))) ?? throw new ArgumentException();
                if (EncodeCashTransfer(cursor) != value || cursor.Version != 1 || cursor.BranchId != branch || cursor.RequestId != id || cursor.TableSessionId != session || cursor.PaymentRequestId != payment || cursor.Limit != limit || cursor.Cookie != cookie || cursor.Before < 1 || cursor.High < cursor.Before || string.IsNullOrWhiteSpace(cursor.Anchor)) throw new ArgumentException();
            }
            catch (Exception error) when (error is ArgumentException or JsonException or FormatException) { throw new ArgumentException("Invalid cash transfer cursor.", error); }
        }
        const string scope = """
            entry.branch_id=$branch AND (json_extract(entry.request_json,'$.SourceSessionId')=$session OR json_extract(entry.request_json,'$.DestinationSessionId')=$session OR
              EXISTS(SELECT 1 FROM table_session_audit a WHERE a.branch_id=entry.branch_id AND a.request_id=entry.request_id AND a.table_session_id=$session AND a.action='TransferItems'))
            """;
        long high;
        if (cursor is not null)
        {
            high = cursor.High; using var anchors = Query($"SELECT EXISTS(SELECT 1 FROM transfer_items_commands entry WHERE {scope} AND entry.rowid=$before AND entry.request_id=$anchor)+EXISTS(SELECT 1 FROM transfer_items_commands entry WHERE {scope} AND entry.rowid=$high);");
            anchors.Parameters.AddWithValue("$session", session); anchors.Parameters.AddWithValue("$before", cursor.Before); anchors.Parameters.AddWithValue("$anchor", cursor.Anchor); anchors.Parameters.AddWithValue("$high", high);
            if (Convert.ToInt64(await anchors.ExecuteScalarAsync(token), CultureInfo.InvariantCulture) != 2) throw new ArgumentException("Missing cash transfer anchor.");
        }
        else
        {
            using var maximum = Query($"SELECT COALESCE(MAX(entry.rowid),0) FROM transfer_items_commands entry WHERE {scope};"); maximum.Parameters.AddWithValue("$session", session); high = Convert.ToInt64(await maximum.ExecuteScalarAsync(token), CultureInfo.InvariantCulture);
        }
        var rows = new List<(long Row, string Request)>();
        using (var read = Query($"SELECT entry.rowid,entry.request_id FROM transfer_items_commands entry WHERE {scope} AND entry.rowid<=$high AND ($before IS NULL OR entry.rowid<$before) ORDER BY entry.rowid DESC LIMIT $limit;"))
        {
            read.Parameters.AddWithValue("$session", session); read.Parameters.AddWithValue("$high", high); read.Parameters.AddWithValue("$before", (object?)cursor?.Before ?? DBNull.Value); read.Parameters.AddWithValue("$limit", limit + 1);
            await using var reader = await read.ExecuteReaderAsync(token); while (await reader.ReadAsync(token)) rows.Add((reader.GetInt64(0), reader.GetString(1)));
        }
        var items = new List<CashTransferItem>();
        foreach (var row in rows)
        {
            var record = await ReadTransferItemsRecordAsync(connection, transaction, branch, row.Request, token) ?? throw new InvalidDataException("Missing transfer evidence.");
            var request = JsonSerializer.Deserialize<BranchTransferItemsRequest>(record.RequestJson) ?? throw new InvalidDataException("Missing transfer request.");
            var saved = record.Receipt; var preview = saved.Preview; var outgoing = preview.SourceSessionId == session;
            if ((!outgoing && preview.DestinationSessionId != session) || (outgoing ? saved.SourceVersion : saved.DestinationVersion) >= ceiling) throw new InvalidDataException("Foreign or future transfer evidence.");
            var snapshots = new Dictionary<string, OrderLineSnapshot>(StringComparer.Ordinal);
            using (var read = Query("SELECT source_line_id,original_snapshot_json FROM transfer_items_lines WHERE branch_id=$branch AND request_id=$request;"))
            {
                read.Parameters.AddWithValue("$request", row.Request); await using var reader = await read.ExecuteReaderAsync(token);
                while (await reader.ReadAsync(token)) snapshots.Add(reader.GetString(0), JsonSerializer.Deserialize<OrderLineSnapshot>(reader.GetString(1)) ?? throw new InvalidDataException("Missing transfer line."));
            }
            var lines = new List<CashTransferLine>();
            foreach (var allocation in preview.Lines)
            {
                if (!snapshots.TryGetValue(allocation.SourceOrderLineId, out var original) || original.FulfillmentType is not ("DineIn" or "Takeaway") || original.Options is null || original.Options.Any(option => option is null)) throw new InvalidDataException("Invalid recorded transfer line.");
                var selected = request.Items.Single(item => item.OrderLineId == allocation.SourceOrderLineId);
                lines.Add(new(allocation.SourceOrderLineId, allocation.DestinationOrderLineId, allocation.DisplayName, allocation.AvailableQuantity,
                    allocation.MovedQuantity, allocation.RemainingQuantity, selected.NotifyQuantity, original.FulfillmentType, original.Comment,
                    original.Options.Select(option => new CashTransferOption(option.OptionId, option.DisplayName, option.QuantityPerItem)).ToArray()));
            }
            items.Add(new(row.Request, outgoing ? "Outgoing" : "Incoming", record.Employee, record.Device, preview.SourceSessionId, preview.DestinationSessionId,
                preview.SourceTableId, preview.DestinationTableId, saved.SourceVersion, saved.DestinationVersion, saved.CommittedAt, request.Reason, lines.ToArray()));
        }
        string? next = null;
        if (items.Count > limit) { items.RemoveAt(items.Count - 1); var last = rows[limit - 1]; next = EncodeCashTransfer(new(1, branch, id, session, payment, limit, cookie, high, last.Row, last.Request)); }
        return new(1, branch, now.ToUniversalTime(), id, session, payment, ceiling, items.ToArray(), next);
    }
    private static string EncodeCashTransfer(CashTransferCursor value) => Convert.ToBase64String(JsonSerializer.SerializeToUtf8Bytes(value)).TrimEnd('=').Replace('+', '-').Replace('/', '_');
}

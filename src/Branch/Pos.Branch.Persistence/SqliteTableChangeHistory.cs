using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Pos.Application.TableSessions;
using Pos.Domain.TableSessions;
using Pos.Printing.Abstractions;

namespace Pos.Branch.Infrastructure.Sqlite;

public sealed record TableChangeHistoryLine(string OrderLineId, string DisplayName, int Quantity, int NotifyQuantity,
    string? ProductionStationId, string? ProductionStationName, string? Comment, IReadOnlyList<TransferNoticeOption> Options);
public sealed record TableChangeHistoryItem(string RequestId, string TransferEventId, string SourceTableId, string DestinationTableId,
    long TableVersion, string EmployeeId, string DeviceId, DateTimeOffset CommittedAt, string Reason, IReadOnlyList<TableChangeHistoryLine> Lines);
public sealed record TableChangeHistoryPage(int SchemaVersion, string BranchId, DateTimeOffset AsOf, string SubjectKind,
    string SubjectRequestId, string TableSessionId, long BoundaryVersion, string? PaymentRequestId,
    IReadOnlyList<TableChangeHistoryItem> Items, string? NextCursor);

public sealed partial class SqliteTableSessionCommandStore
{
    private sealed record TableChangeRoot(string Kind, string Id, string Session, long Version, string? Payment);
    private sealed record TableChangeCursor(int Version, string Scope, int Limit, long Cookie, long High, long Before, string Anchor);
    private const string TableChangeScope = """
        entry.branch_id=$branch AND
        (json_extract(entry.request_json,'$.Metadata.TableSessionId.Value')=$session OR
         EXISTS(SELECT 1 FROM command_receipts r WHERE r.branch_id=entry.branch_id AND r.request_id=entry.request_id AND r.table_session_id=$session AND NOT EXISTS(SELECT 1 FROM transfer_items_commands t WHERE t.branch_id=entry.branch_id AND t.request_id=entry.request_id)) OR
         EXISTS(SELECT 1 FROM table_session_audit a WHERE a.branch_id=entry.branch_id AND a.request_id=entry.request_id AND a.table_session_id=$session AND a.action='ChangeTable') OR
         EXISTS(SELECT 1 FROM transfer_notice_events e WHERE e.branch_id=entry.branch_id AND e.request_id=entry.request_id AND e.table_session_id=$session AND json_extract(e.event_json,'$.Context.MovementKind')='ChangeTable')) AND
        (EXISTS(SELECT 1 FROM command_receipts r WHERE r.branch_id=entry.branch_id AND r.request_id=entry.request_id AND r.outcome='BranchAccepted') OR
         EXISTS(SELECT 1 FROM table_session_audit a WHERE a.branch_id=entry.branch_id AND a.request_id=entry.request_id AND a.action='ChangeTable') OR
         EXISTS(SELECT 1 FROM transfer_notice_events e WHERE e.branch_id=entry.branch_id AND e.request_id=entry.request_id))
        """;
    public async Task<TableChangeHistoryPage?> ReadTableChangeHistoryAsync(string branch, string kind, string id, DateTimeOffset now,
        int limit = 10, string? value = null, CancellationToken token = default)
    {
        if (kind is not ("CashSale" or "CancelledBill") || !TableChangeId(id, 256) || limit is < 1 or > 20) throw new ArgumentException("Invalid table change history query.");
        if (kind == "CancelledBill") ValidateCancelledBillCriteria(new(CommandRequestId: id));
        await using var connection = CancelledHistoryConnection(); await connection.OpenAsync(token); await using var transaction = connection.BeginTransaction(deferred: true);
        TableChangeRoot? root;
        try { root = await ReadTableChangeRoot(connection, transaction, branch, kind, id, token); }
        catch (ArgumentException error) { throw new InvalidDataException("Invalid captured table change subject.", error); }
        if (root is null) return null;
        SqliteCommand Query(string sql) { var q = TransferItemsPlan.Command(connection, transaction, sql, branch); q.Parameters.AddWithValue("$session", root.Session); return q; }
        using (var orphans = Query("""
            SELECT EXISTS(SELECT 1 FROM table_session_audit a WHERE a.branch_id=$branch AND a.table_session_id=$session AND a.action='ChangeTable' AND NOT EXISTS(SELECT 1 FROM change_table_requests r WHERE r.branch_id=a.branch_id AND r.request_id=a.request_id)) OR
                   EXISTS(SELECT 1 FROM transfer_notice_events e WHERE e.branch_id=$branch AND e.table_session_id=$session AND json_extract(e.event_json,'$.Context.MovementKind')='ChangeTable' AND NOT EXISTS(SELECT 1 FROM change_table_requests r WHERE r.branch_id=e.branch_id AND r.request_id=e.request_id));
            """)) if (Convert.ToInt64(await orphans.ExecuteScalarAsync(token), CultureInfo.InvariantCulture) != 0) throw new InvalidDataException("Detached table change evidence.");
        using var schema = Query("PRAGMA schema_version;"); var cookie = Convert.ToInt64(await schema.ExecuteScalarAsync(token), CultureInfo.InvariantCulture);
        var scope = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new[] { branch, kind, id, root.Session, root.Version.ToString(CultureInfo.InvariantCulture), root.Payment }))));
        TableChangeCursor? cursor = null;
        if (value is not null)
        {
            try
            {
                if (value.Length is 0 or > 4096 || value.Any(c => !char.IsAsciiLetterOrDigit(c) && c is not ('-' or '_'))) throw new ArgumentException();
                cursor = JsonSerializer.Deserialize<TableChangeCursor>(Convert.FromBase64String(value.Replace('-', '+').Replace('_', '/') + new string('=', (4 - value.Length % 4) % 4))) ?? throw new ArgumentException();
                if (EncodeTableChange(cursor) != value || cursor.Version != 1 || cursor.Scope != scope || cursor.Limit != limit || cursor.Cookie != cookie || cursor.Before < 1 || cursor.High < cursor.Before || !TableChangeId(cursor.Anchor, 256)) throw new ArgumentException();
            }
            catch (Exception e) when (e is ArgumentException or JsonException or FormatException) { throw new ArgumentException("Invalid table change cursor.", e); }
        }
        long high;
        if (cursor is not null)
        {
            high = cursor.High; using var anchor = Query($"SELECT EXISTS(SELECT 1 FROM change_table_requests entry WHERE {TableChangeScope} AND entry.rowid=$before AND entry.request_id=$anchor)+EXISTS(SELECT 1 FROM change_table_requests entry WHERE {TableChangeScope} AND entry.rowid=$high);");
            anchor.Parameters.AddWithValue("$before", cursor.Before); anchor.Parameters.AddWithValue("$anchor", cursor.Anchor); anchor.Parameters.AddWithValue("$high", high);
            if (Convert.ToInt64(await anchor.ExecuteScalarAsync(token), CultureInfo.InvariantCulture) != 2) throw new ArgumentException("Missing table change anchor.");
        }
        else { using var maximum = Query($"SELECT COALESCE(MAX(entry.rowid),0) FROM change_table_requests entry WHERE {TableChangeScope};"); high = Convert.ToInt64(await maximum.ExecuteScalarAsync(token), CultureInfo.InvariantCulture); }
        var rows = new List<(long Row, string Id)>();
        using (var read = Query($"SELECT entry.rowid,entry.request_id FROM change_table_requests entry WHERE {TableChangeScope} AND entry.rowid<=$high AND entry.rowid<$before ORDER BY entry.rowid DESC LIMIT $take;"))
        {
            read.Parameters.AddWithValue("$high", high); read.Parameters.AddWithValue("$before", cursor?.Before ?? long.MaxValue); read.Parameters.AddWithValue("$take", limit + 1);
            await using var reader = await read.ExecuteReaderAsync(token); while (await reader.ReadAsync(token)) rows.Add((reader.GetInt64(0), reader.GetString(1)));
        }
        if (cursor is not null && rows.Count == 0) throw new ArgumentException("Missing table change continuation.");
        var items = new List<TableChangeHistoryItem>();
        var newer = cursor is null ? null : await ReadTableChangeItem(connection, transaction, branch, root, cursor.Anchor, token);
        foreach (var row in rows)
        {
            var item = await ReadTableChangeItem(connection, transaction, branch, root, row.Id, token);
            if (newer is not null && (item.TableVersion >= newer.TableVersion || item.DestinationTableId != newer.SourceTableId)) throw new InvalidDataException("Discontinuous original table changes.");
            items.Add(item); newer = item;
        }
        string? next = null;
        if (items.Count > limit) { items.RemoveAt(items.Count - 1); var last = rows[limit - 1]; next = EncodeTableChange(new(1, scope, limit, cookie, high, last.Row, last.Id)); }
        return new(1, branch, now.ToUniversalTime(), kind, id, root.Session, root.Version, root.Payment, items.ToArray(), next);
    }
    private static async Task<TableChangeRoot?> ReadTableChangeRoot(SqliteConnection connection, SqliteTransaction transaction, string branch, string kind, string id, CancellationToken token)
    {
        if (kind == "CashSale")
        {
            var cash = await SqliteTableSessionCommandTransaction.ReadCapturedCashSubject(connection, transaction, branch, id, token);
            if (cash is null) return null; var (session, payment, version) = cash.Value; return new(kind, id, session, version, payment);
        }
        string device, employee, evidence;
        using (var read = TransferItemsPlan.Command(connection, transaction, "SELECT device_id,requester_employee_id,evidence_json FROM cancel_bill_commands WHERE branch_id=$branch AND request_id=$id;", branch))
        {
            read.Parameters.AddWithValue("$id", id); await using var reader = await read.ExecuteReaderAsync(token); if (!await reader.ReadAsync(token)) return null;
            device = reader.GetString(0); employee = reader.GetString(1); evidence = reader.GetString(2);
        }
        var receipt = await ReadCancelBillRecordAsync(connection, transaction, branch, device, employee, id, token) ?? throw new InvalidDataException("Missing cancelled subject proof.");
        _ = ReadCancelledBillLines(evidence, receipt.HistoricalLineCount);
        return new(kind, id, receipt.Command.TableSessionId, receipt.TableVersion, null);
    }
    private static async Task<TableChangeHistoryItem> ReadTableChangeItem(SqliteConnection connection, SqliteTransaction transaction, string branch, TableChangeRoot root, string id, CancellationToken token)
    {
        try { return await ReadTableChangeItemProof(connection, transaction, branch, root, id, token); }
        catch (ArgumentException error) { throw new InvalidDataException("Invalid stored table change proof.", error); }
    }
    private static async Task<TableChangeHistoryItem> ReadTableChangeItemProof(SqliteConnection connection, SqliteTransaction transaction, string branch, TableChangeRoot root, string id, CancellationToken token)
    {
        SqliteCommand Query(string sql) { var q = TransferItemsPlan.Command(connection, transaction, sql, branch); q.Parameters.AddWithValue("$id", id); return q; }
        string json; using (var read = Query("SELECT request_json FROM change_table_requests WHERE branch_id=$branch AND request_id=$id;")) json = (string?)await read.ExecuteScalarAsync(token) ?? throw new InvalidDataException("Missing change command.");
        if (Encoding.UTF8.GetByteCount(json) > 2_097_152) throw new InvalidDataException("Oversize change command.");
        using var document = JsonDocument.Parse(json); var r = document.RootElement; var m = r.GetProperty("Metadata");
        string Text(JsonElement e, string name) => e.GetProperty(name).GetString() ?? throw new InvalidDataException("Missing table change text.");
        var metadata = new BranchCommandMetadata(Text(m, "RequestId"), Text(m, "BranchId"), Text(m, "DeviceId"), Text(m, "EmployeeId"), TableSessionId.From(Text(m.GetProperty("TableSessionId"), "Value")), NoticeInspectionTime(Text(m, "ClientCreatedAt")));
        IReadOnlyList<TransferNotificationSelection>? selections = r.TryGetProperty("NotificationSelections", out var n) ? JsonSerializer.Deserialize<TransferNotificationSelection[]>(n) ?? throw new InvalidDataException() : null;
        var command = new ChangeTableCommand(metadata, r.GetProperty("ExpectedVersion").GetInt64(), TableId.From(Text(r.GetProperty("DestinationTableId"), "Value")), Text(r, "Reason"), selections);
        if (JsonSerializer.Serialize(command) != json || metadata.BranchId != branch || metadata.RequestId != id || metadata.TableSessionId.Value != root.Session ||
            new[] { id, metadata.DeviceId, metadata.EmployeeId, command.DestinationTableId.Value }.Any(v => !TableChangeId(v, 256)) ||
            command.ExpectedVersion < 1 || command.ExpectedVersion == long.MaxValue || command.ExpectedVersion + 1 >= root.Version || !TableChangeId(command.Reason, 500) ||
            selections is not null && (selections.Count > 1000 || selections.Any(s => s is null || !TableChangeId(s.OrderLineId, 1024) || s.Quantity < 0) || selections.Select(s => s.OrderLineId).Distinct(StringComparer.Ordinal).Count() != selections.Count)) throw new InvalidDataException("Invalid or unrelated change command.");
        var version = command.ExpectedVersion + 1; DateTimeOffset committed;
        using (var read = Query("SELECT device_id,employee_id,client_created_at,outcome,table_session_id,session_status,table_version,error_code,server_received_at,error_details_json FROM command_receipts WHERE branch_id=$branch AND request_id=$id;"))
        {
            await using var reader = await read.ExecuteReaderAsync(token);
            if (!await reader.ReadAsync(token) || reader.GetString(0) != metadata.DeviceId || reader.GetString(1) != metadata.EmployeeId || NoticeInspectionTime(reader.GetString(2)) != metadata.ClientCreatedAt || reader.GetString(3) != "BranchAccepted" || reader.GetString(4) != root.Session || reader.GetString(5) != "Ordering" || reader.GetInt64(6) != version || !reader.IsDBNull(7) || !reader.IsDBNull(9)) throw new InvalidDataException("Invalid change receipt.");
            committed = NoticeInspectionTime(reader.GetString(8));
        }
        string source;
        using (var read = Query("SELECT audit_id,table_session_id,previous_status,current_status,previous_table_id,current_table_id,table_version,employee_id,device_id,occurred_at,reason FROM table_session_audit WHERE branch_id=$branch AND request_id=$id AND action='ChangeTable';"))
        {
            await using var reader = await read.ExecuteReaderAsync(token);
            if (!await reader.ReadAsync(token) || reader.GetString(0) != branch + ":" + id + ":audit:1" || reader.GetString(1) != root.Session || reader.GetString(2) != "Ordering" || reader.GetString(3) != "Ordering" || reader.GetString(5) != command.DestinationTableId.Value || reader.GetInt64(6) != version || reader.GetString(7) != metadata.EmployeeId || reader.GetString(8) != metadata.DeviceId || NoticeInspectionTime(reader.GetString(9)) != committed || reader.GetString(10) != command.Reason) throw new InvalidDataException("Invalid change audit.");
            source = reader.GetString(4); if (!TableChangeId(source, 256) || source == command.DestinationTableId.Value || await reader.ReadAsync(token)) throw new InvalidDataException("Duplicate or contradictory change audit.");
        }
        using (var read = Query("SELECT outbox_id,table_session_id,table_version,created_at FROM cloud_sync_outbox WHERE branch_id=$branch AND request_id=$id AND action='ChangeTable';"))
        {
            await using var reader = await read.ExecuteReaderAsync(token); if (!await reader.ReadAsync(token) || reader.GetString(0) != branch + ":" + id + ":cloud:1" || reader.GetString(1) != root.Session || reader.GetInt64(2) != version || NoticeInspectionTime(reader.GetString(3)) != committed || await reader.ReadAsync(token)) throw new InvalidDataException("Invalid change outbox proof.");
        }
        TransferNoticeEvent captured; string eventId;
        using (var read = Query("SELECT transfer_event_id,table_session_id,source_table_id,destination_table_id,event_schema_version,event_json,created_at FROM transfer_notice_events WHERE branch_id=$branch AND request_id=$id;"))
        {
            await using var reader = await read.ExecuteReaderAsync(token); if (!await reader.ReadAsync(token)) throw new InvalidDataException("Missing change event.");
            eventId = reader.GetString(0); var eventJson = reader.GetString(5); if (Encoding.UTF8.GetByteCount(eventJson) > 2_097_152) throw new InvalidDataException("Oversize change event.");
            captured = JsonSerializer.Deserialize<TransferNoticeEvent>(eventJson) ?? throw new InvalidDataException("Missing change event body.");
            var context = new TransferNoticeContext(eventId, branch, "ChangeTable", root.Session, root.Session, source, command.DestinationTableId.Value, committed, command.Reason, metadata.EmployeeId, metadata.DeviceId);
            if (!System.Text.RegularExpressions.Regex.IsMatch(eventId, "^TRF-[0-9]{6,}$", System.Text.RegularExpressions.RegexOptions.CultureInvariant) || reader.GetString(1) != root.Session || reader.GetString(2) != source || reader.GetString(3) != command.DestinationTableId.Value || reader.GetInt32(4) != 1 || NoticeInspectionTime(reader.GetString(6)) != committed || captured.Context != context || captured.Lines is null || captured.Lines.Any(l => l is null)) throw new InvalidDataException("Uncorrelated change event.");
            var plan = TransferNoticeDocuments.Create(context, captured.Lines.Select(l => new TransferNoticeItem(l.OrderLineId, l.DisplayName, l.OriginalQuantity, l.MovedQuantity, l.Options, l.Comment, l.ProductionStationId, l.ProductionStationName, l.NotifyQuantity)).ToArray());
            if (JsonSerializer.Serialize(plan.Event) != eventJson) throw new InvalidDataException("Noncanonical change event.");
            await ValidateTableChangeDocuments(connection, transaction, branch, eventId, committed, plan.Documents, token);
        }
        foreach (var line in captured.Lines)
        {
            var selected = selections?.SingleOrDefault(s => s.OrderLineId == line.OrderLineId);
            var expected = selections is null ? (line.ProductionStationId is null ? 0 : line.OriginalQuantity) : selected?.Quantity ?? 0;
            if (line.OriginalQuantity != line.MovedQuantity || line.RemainingQuantity != 0 || line.NotifyQuantity != expected) throw new InvalidDataException("Contradictory change notification selection.");
        }
        if (selections is not null && selections.Any(s => !captured.Lines.Any(l => l.OrderLineId == s.OrderLineId))) throw new InvalidDataException("Detached change notification selection.");
        return new(id, eventId, source, command.DestinationTableId.Value, version, metadata.EmployeeId, metadata.DeviceId, committed, command.Reason,
            captured.Lines.Select(l => new TableChangeHistoryLine(l.OrderLineId, l.DisplayName, l.OriginalQuantity, l.NotifyQuantity, l.ProductionStationId, l.ProductionStationName, l.Comment, l.Options)).ToArray());
    }
    private static async Task ValidateTableChangeDocuments(SqliteConnection connection, SqliteTransaction transaction, string branch, string eventId, DateTimeOffset committed, IReadOnlyList<PlannedTransferNotice> documents, CancellationToken token)
    {
        using var read = TransferItemsPlan.Command(connection, transaction, "SELECT print_job_id,document_key,target_station_id,content_schema_version,content_json,content_sha256,created_at FROM transfer_notice_outbox o WHERE branch_id=$branch AND transfer_event_id=$event AND NOT EXISTS(SELECT 1 FROM transfer_notice_reprints r WHERE r.reprint_print_job_id=o.print_job_id) LIMIT 1002;", branch);
        read.Parameters.AddWithValue("$event", eventId); var targets = new HashSet<string?>(); await using var reader = await read.ExecuteReaderAsync(token);
        while (await reader.ReadAsync(token))
        {
            var station = reader.IsDBNull(2) ? null : reader.GetString(2); var expected = documents.SingleOrDefault(d => d.Content.TargetStationId == station);
            if (!TableChangeId(reader.GetString(0), 128) || !targets.Add(station) || expected is null || reader.GetString(1) != expected.DocumentKey || reader.GetInt32(3) != 1 || reader.GetString(4) != expected.ContentJson || reader.GetString(5) != expected.ContentSha256 || NoticeInspectionTime(reader.GetString(6)) != committed) throw new InvalidDataException("Invalid original change document.");
        }
        if (targets.Count != documents.Count) throw new InvalidDataException("Incomplete original change document set.");
    }
    private static bool TableChangeId(string? value, int max) => !string.IsNullOrWhiteSpace(value) && value == value.Trim() && value.Length <= max && !value.Any(char.IsControl);
    private static string EncodeTableChange(TableChangeCursor cursor) => Convert.ToBase64String(JsonSerializer.SerializeToUtf8Bytes(cursor)).TrimEnd('=').Replace('+', '-').Replace('/', '_');
}

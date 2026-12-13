using System.Globalization;
using System.Text.Json;
using Pos.Contracts.Ordering;

namespace Pos.Branch.Infrastructure.Sqlite;

public sealed record CancelledDraftPriceItem(string ActionRequestId, string? PreviousActionRequestId, string DraftLineId, string SellableItemId,
    string DeviceId, string RequesterEmployeeId, string ApproverEmployeeId, long TableVersion, DateTimeOffset CommittedAt,
    decimal MasterUnitPrice, decimal PreviousUnitPrice, decimal EffectiveUnitPrice, string? Reason);
public sealed record CancelledDraftPricePage(int SchemaVersion, string BranchId, DateTimeOffset AsOf, string CommandRequestId,
    string TableSessionId, IReadOnlyList<CancelledDraftPriceItem> Items, string? NextCursor);

public sealed partial class SqliteTableSessionCommandStore
{
    private sealed record CancelledDraftCursor(int Version, string BranchId, string CommandRequestId, string TableSessionId, int Limit, long Cookie, long High, long Before, string Anchor);
    public async Task<CancelledDraftPricePage?> ReadCancelledBillDraftPricesAsync(string branch, string id, DateTimeOffset now, int limit = 10, string? value = null, CancellationToken token = default)
    {
        ValidateCancelledBillCriteria(new(CommandRequestId: id)); if (limit is < 1 or > 20) throw new ArgumentException("Invalid draft history limit.");
        await using var connection = CancelledHistoryConnection(); await connection.OpenAsync(token); await using var transaction = connection.BeginTransaction(deferred: true);
        Microsoft.Data.Sqlite.SqliteCommand Query(string sql) => TransferItemsPlan.Command(connection, transaction, sql, branch);
        string device, requester, evidence;
        using (var subject = Query("SELECT device_id,requester_employee_id,evidence_json FROM cancel_bill_commands WHERE branch_id=$branch AND request_id=$id;"))
        {
            subject.Parameters.AddWithValue("$id", id); await using var reader = await subject.ExecuteReaderAsync(token);
            if (!await reader.ReadAsync(token)) return null; device = reader.GetString(0); requester = reader.GetString(1); evidence = reader.GetString(2);
        }
        var final = await ReadCancelBillRecordAsync(connection, transaction, branch, device, requester, id, token) ?? throw new InvalidDataException("Missing cancelled subject.");
        _ = ReadCancelledBillLines(evidence, final.HistoricalLineCount); var session = final.Command.TableSessionId;
        using var schema = Query("PRAGMA schema_version;"); var cookie = Convert.ToInt64(await schema.ExecuteScalarAsync(token), CultureInfo.InvariantCulture);
        CancelledDraftCursor? cursor = null;
        if (value is not null)
        {
            try
            {
                if (value.Length is 0 or > 4096 || value.Any(c => !char.IsAsciiLetterOrDigit(c) && c is not ('-' or '_'))) throw new ArgumentException();
                cursor = JsonSerializer.Deserialize<CancelledDraftCursor>(Convert.FromBase64String(value.Replace('-', '+').Replace('_', '/') + new string('=', (4 - value.Length % 4) % 4))) ?? throw new ArgumentException();
                if (EncodeCancelledDraft(cursor) != value || cursor.Version != 1 || cursor.BranchId != branch || cursor.CommandRequestId != id || cursor.TableSessionId != session || cursor.Limit != limit || cursor.Cookie != cookie || cursor.Before < 1 || cursor.High < cursor.Before || string.IsNullOrWhiteSpace(cursor.Anchor)) throw new ArgumentException();
            }
            catch (Exception error) when (error is JsonException or FormatException or ArgumentException) { throw new ArgumentException("Invalid draft history cursor.", error); }
        }
        const string scope = "entry.branch_id=$branch AND (entry.table_session_id=$session OR EXISTS(SELECT 1 FROM table_session_audit a WHERE a.branch_id=entry.branch_id AND a.request_id=entry.request_id AND a.table_session_id=$session AND a.action='OverrideItemPrice'))";
        Microsoft.Data.Sqlite.SqliteCommand Scoped(string sql) { var command = Query(sql); command.Parameters.AddWithValue("$session", session); return command; }
        long high;
        if (cursor is not null)
        {
            high = cursor.High; using var anchors = Scoped($"SELECT EXISTS(SELECT 1 FROM draft_price_authorizations entry WHERE {scope} AND entry.rowid=$before AND entry.request_id=$anchor)+EXISTS(SELECT 1 FROM draft_price_authorizations entry WHERE {scope} AND entry.rowid=$high);");
            anchors.Parameters.AddWithValue("$before", cursor.Before); anchors.Parameters.AddWithValue("$anchor", cursor.Anchor); anchors.Parameters.AddWithValue("$high", high);
            if (Convert.ToInt64(await anchors.ExecuteScalarAsync(token), CultureInfo.InvariantCulture) != 2) throw new ArgumentException("Missing draft history anchor.");
        }
        else { using var maximum = Scoped($"SELECT COALESCE(MAX(entry.rowid),0) FROM draft_price_authorizations entry WHERE {scope};"); high = Convert.ToInt64(await maximum.ExecuteScalarAsync(token), CultureInfo.InvariantCulture); }
        var rows = new List<(long Row, string Id, string Device, string Requester)>();
        using (var read = Scoped($"SELECT entry.rowid,entry.request_id,entry.device_id,entry.requester_employee_id FROM draft_price_authorizations entry WHERE {scope} AND entry.rowid<=$high AND ($before IS NULL OR entry.rowid<$before) ORDER BY entry.rowid DESC LIMIT $limit;"))
        {
            read.Parameters.AddWithValue("$high", high); read.Parameters.AddWithValue("$before", (object?)cursor?.Before ?? DBNull.Value); read.Parameters.AddWithValue("$limit", limit + 1);
            await using var reader = await read.ExecuteReaderAsync(token); while (await reader.ReadAsync(token)) rows.Add((reader.GetInt64(0), reader.GetString(1), reader.GetString(2), reader.GetString(3)));
        }
        void Bind(BranchDraftPriceReceipt saved)
        {
            if (new[] { saved.DeviceId, saved.RequesterEmployeeId, saved.ApproverEmployeeId }.Any(text => string.IsNullOrWhiteSpace(text) || text.Length > 128 || text != text.Trim() || text.Any(char.IsControl))) throw new InvalidDataException("Invalid recorded draft price actor.");
            if (saved.Command.TableSessionId != session || saved.TableVersion > final.Command.ExpectedVersion || saved.Command.PreviousAuthorizationId is null && saved.PreviousUnitPrice != saved.MasterUnitPrice) throw new InvalidDataException("Foreign, future or invalid draft price origin.");
        }
        var items = new List<CancelledDraftPriceItem>();
        foreach (var row in rows)
        {
            var saved = await ReadDraftPriceRecordAsync(connection, transaction, branch, row.Device, row.Requester, row.Id, token) ?? throw new InvalidDataException("Missing draft price evidence."); Bind(saved);
            if (saved.Command.PreviousAuthorizationId is string previous)
            {
                var parent = await ReadDraftPriceRecordAsync(connection, transaction, branch, row.Device, row.Requester, previous, token) ?? throw new InvalidDataException("Missing draft predecessor."); Bind(parent);
                if (parent.Command.DraftLineId != saved.Command.DraftLineId || parent.Command.SellableItemId != saved.Command.SellableItemId || parent.MasterUnitPrice != saved.MasterUnitPrice || parent.EffectiveUnitPrice != saved.PreviousUnitPrice || parent.TableVersion > saved.Command.ExpectedVersion) throw new InvalidDataException("Contradictory draft predecessor.");
            }
            items.Add(new(row.Id, saved.Command.PreviousAuthorizationId, saved.Command.DraftLineId, saved.Command.SellableItemId, row.Device, row.Requester, saved.ApproverEmployeeId, saved.TableVersion, saved.CommittedAt, saved.MasterUnitPrice, saved.PreviousUnitPrice, saved.EffectiveUnitPrice, saved.Command.Reason));
        }
        string? next = null;
        if (items.Count > limit) { items.RemoveAt(items.Count - 1); var last = rows[limit - 1]; next = EncodeCancelledDraft(new(1, branch, id, session, limit, cookie, high, last.Row, last.Id)); }
        return new(1, branch, now.ToUniversalTime(), id, session, items.ToArray(), next);
    }
    private static string EncodeCancelledDraft(CancelledDraftCursor value) => Convert.ToBase64String(JsonSerializer.SerializeToUtf8Bytes(value)).TrimEnd('=').Replace('+', '-').Replace('/', '_');
}

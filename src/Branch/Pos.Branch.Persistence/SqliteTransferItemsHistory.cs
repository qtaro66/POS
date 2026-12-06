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
    private sealed record TransferHistoryCursor(int Version, string Scope, int Limit, int Cookie, long High, long Before);
    private static readonly JsonSerializerOptions TransferHistoryCursorOptions = new()
    { UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow, RespectRequiredConstructorParameters = true };

    public async Task<BranchTransferItemsHistoryPage> ReadTransferItemsHistoryAsync(string branch, string device, string employee,
        BranchTransferItemsHistoryQuery query, CancellationToken token = default)
    {
        ArgumentNullException.ThrowIfNull(query);
        if (query.TableSessionId is not null && (string.IsNullOrWhiteSpace(query.TableSessionId) || query.TableSessionId.Length > 128 || query.TableSessionId != query.TableSessionId.Trim() || query.TableSessionId.Any(char.IsControl)) ||
            query.CommandRequestId is not null && (!Guid.TryParseExact(query.CommandRequestId, "D", out var commandId) || commandId.ToString("D") != query.CommandRequestId)) throw new ArgumentException("Invalid transfer history criteria.");
        if (query.Limit is < 1 or > 20 || query.Cursor is not null && (query.Cursor.Length is < 1 or > 4096 ||
            query.Cursor.Any(character => !char.IsAsciiLetterOrDigit(character) && character is not ('-' or '_')))) throw new ArgumentException("Invalid transfer history query.");
        await using var connection = new SqliteConnection(new SqliteConnectionStringBuilder
        { DataSource = _connections.DatabasePath, Mode = SqliteOpenMode.ReadOnly, Pooling = false, DefaultTimeout = 5 }.ToString());
        await connection.OpenAsync(token);
        await using var transaction = connection.BeginTransaction(deferred: true);
        SqliteCommand Command(string sql)
        {
            var command = connection.CreateCommand(); command.Transaction = transaction; command.CommandText = sql;
            command.Parameters.AddWithValue("$branch", branch); command.Parameters.AddWithValue("$device", device); command.Parameters.AddWithValue("$employee", employee);
            command.Parameters.AddWithValue("$session", (object?)query.TableSessionId ?? DBNull.Value); command.Parameters.AddWithValue("$request", (object?)query.CommandRequestId ?? DBNull.Value);
            return command;
        }
        using var cookieCommand = connection.CreateCommand(); cookieCommand.Transaction = transaction; cookieCommand.CommandText = "PRAGMA schema_version;";
        var cookie = Convert.ToInt32(await cookieCommand.ExecuteScalarAsync(token), CultureInfo.InvariantCulture);
        // Preserve the unfiltered cursor scope for existing clients; filtered cursors bind both criteria.
        var scopeValues = query.TableSessionId is null && query.CommandRequestId is null ? new[] { "TransferItemsHistory", branch, device, employee }
            : new[] { "TransferItemsHistoryFiltered", branch, device, employee, query.TableSessionId ?? "", query.CommandRequestId ?? "" };
        var scope = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(scopeValues))));
        const string predicate = "branch_id=$branch AND device_id=$device AND employee_id=$employee AND ($request IS NULL OR request_id=$request) AND ($session IS NULL OR json_extract(request_json,'$.SourceSessionId')=$session OR json_extract(request_json,'$.DestinationSessionId')=$session)";
        using var maximum = Command($"SELECT COALESCE(MAX(rowid),0) FROM transfer_items_commands WHERE {predicate};");
        var currentHigh = Convert.ToInt64(await maximum.ExecuteScalarAsync(token), CultureInfo.InvariantCulture);
        var cursor = query.Cursor is null ? null : DecodeTransferHistoryCursor(query.Cursor);
        if (cursor is not null)
        {
            if (cursor.Version != 1 || cursor.Scope != scope || cursor.Limit != query.Limit || cursor.Cookie != cookie ||
                cursor.High < 1 || cursor.High > currentHigh || cursor.Before < 1 || cursor.Before > cursor.High) throw new ArgumentException("Invalid transfer history cursor scope.");
            using var anchors = Command($"SELECT COUNT(*) FROM transfer_items_commands WHERE {predicate} AND rowid IN ($high,$before);");
            anchors.Parameters.AddWithValue("$high", cursor.High); anchors.Parameters.AddWithValue("$before", cursor.Before);
            if (Convert.ToInt64(await anchors.ExecuteScalarAsync(token), CultureInfo.InvariantCulture) != (cursor.High == cursor.Before ? 1 : 2)) throw new ArgumentException("Invalid transfer history cursor anchors.");
        }
        var high = cursor?.High ?? currentHigh;
        using var count = Command($"SELECT COUNT(*) FROM transfer_items_commands WHERE {predicate} AND rowid<=$high;");
        count.Parameters.AddWithValue("$high", high);
        var total = checked((int)Convert.ToInt64(await count.ExecuteScalarAsync(token), CultureInfo.InvariantCulture));
        using var page = Command($"SELECT rowid,request_id FROM transfer_items_commands WHERE {predicate} AND rowid<=$high AND ($before IS NULL OR rowid<$before) ORDER BY rowid DESC LIMIT $limit;");
        page.Parameters.AddWithValue("$high", high); page.Parameters.AddWithValue("$before", (object?)cursor?.Before ?? DBNull.Value); page.Parameters.AddWithValue("$limit", query.Limit + 1);
        var rows = new List<(long Sequence, string Request)>();
        await using (var reader = await page.ExecuteReaderAsync(token))
            while (await reader.ReadAsync(token)) rows.Add((reader.GetInt64(0), reader.GetString(1)));
        string? next = null;
        if (rows.Count > query.Limit)
        {
            rows.RemoveAt(rows.Count - 1);
            next = EncodeTransferHistoryCursor(new(1, scope, query.Limit, cookie, high, rows[^1].Sequence));
        }
        var entries = new List<BranchTransferItemsHistoryEntry>();
        foreach (var row in rows)
        {
            var record = await ReadTransferItemsRecordAsync(connection, transaction, branch, row.Request, token)
                ?? throw new InvalidDataException("Missing transfer history record.");
            if (row.Sequence < 1 || record.Device != device || record.Employee != employee) throw new InvalidDataException("Invalid transfer history owner.");
            var request = JsonSerializer.Deserialize<BranchTransferItemsRequest>(record.RequestJson) ?? throw new InvalidDataException("Missing transfer history request.");
            if (query.TableSessionId is not null && request.SourceSessionId != query.TableSessionId && request.DestinationSessionId != query.TableSessionId ||
                query.CommandRequestId is not null && request.CommandRequestId != query.CommandRequestId) throw new InvalidDataException("Invalid transfer history criteria binding.");
            entries.Add(new(row.Sequence, request, record.Receipt));
        }
        await transaction.CommitAsync(token);
        return new(1, branch, device, employee, high, total, entries.AsReadOnly(), next);
    }

    private static string EncodeTransferHistoryCursor(TransferHistoryCursor cursor) => Convert.ToBase64String(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(cursor)))
        .TrimEnd('=').Replace('+', '-').Replace('/', '_');
    private static TransferHistoryCursor DecodeTransferHistoryCursor(string text)
    {
        try
        {
            var base64 = text.Replace('-', '+').Replace('_', '/'); base64 = base64.PadRight(base64.Length + (4 - base64.Length % 4) % 4, '=');
            var cursor = JsonSerializer.Deserialize<TransferHistoryCursor>(new UTF8Encoding(false, true).GetString(Convert.FromBase64String(base64)), TransferHistoryCursorOptions);
            if (cursor is null || EncodeTransferHistoryCursor(cursor) != text) throw new ArgumentException("Invalid transfer history cursor.");
            return cursor;
        }
        catch (Exception error) when (error is FormatException or JsonException or DecoderFallbackException) { throw new ArgumentException("Invalid transfer history cursor.", error); }
    }
}

using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Pos.Branch.Infrastructure.Sqlite;

public sealed partial class SqliteTableSessionCommandStore
{
    public Task<KitchenReprintHistoryPage?> ReadKitchenReprintHistoryAsync(string branchId, string requestId,
        string snapshotId, DateTimeOffset now, KitchenReprintHistoryQuery query, CancellationToken token = default) =>
        ExecuteAtomicallyAsync((transaction, cancellation) => ((SqliteTableSessionCommandTransaction)transaction)
            .ReadKitchenReprintHistoryAsync(branchId, requestId, snapshotId, now, query, cancellation), token);
    public Task<KitchenReprintHistoryAttemptsPage?> ReadKitchenReprintHistoryAttemptsAsync(string branchId, string requestId,
        string snapshotId, string commandRequestId, DateTimeOffset now, KitchenReprintHistoryQuery query, CancellationToken token = default) =>
        ExecuteAtomicallyAsync((transaction, cancellation) => ((SqliteTableSessionCommandTransaction)transaction)
            .ReadKitchenReprintHistoryAttemptsAsync(branchId, requestId, snapshotId, commandRequestId, now, query, cancellation), token);
}

internal sealed partial class SqliteTableSessionCommandTransaction
{
    internal async Task<KitchenReprintHistoryPage?> ReadKitchenReprintHistoryAsync(string branchId, string requestId,
        string snapshotId, DateTimeOffset now, KitchenReprintHistoryQuery query, CancellationToken token)
    {
        ArgumentNullException.ThrowIfNull(query);
        ValidateHistoryPrintQuery(new(query.Limit, query.Cursor));
        var production = await ReadCashHistoryProductionOrderDetailAsync(branchId, requestId, snapshotId, now, token);
        if (production is null) { return null; }
        var cookie = await HistoryPrintSchemaCookie(token);
        var cursor = query.Cursor is null ? null : DecodeHistoryPrintCursor(query.Cursor, branchId, requestId,
            production.TableSessionId, snapshotId, "Reprints", null, query.Limit, cookie);
        const string scope = "branch_id=$branch AND cash_request_id=$cash AND original_snapshot_id=$snapshot";
        using var maximum = CreateCommand($"SELECT COALESCE(MAX(rowid),0) FROM kitchen_reprint_requests WHERE {scope};");
        maximum.Parameters.AddWithValue("$branch", branchId); maximum.Parameters.AddWithValue("$cash", requestId);
        maximum.Parameters.AddWithValue("$snapshot", snapshotId);
        var high = cursor?.HighWater ?? Convert.ToInt64(await maximum.ExecuteScalarAsync(token), CultureInfo.InvariantCulture);
        using var read = CreateCommand($"""
            SELECT rowid,request_id FROM kitchen_reprint_requests WHERE {scope}
                AND rowid<=$high AND ($before IS NULL OR rowid<$before) ORDER BY rowid DESC LIMIT $limit;
            """);
        read.Parameters.AddWithValue("$branch", branchId); read.Parameters.AddWithValue("$cash", requestId);
        read.Parameters.AddWithValue("$snapshot", snapshotId); BindHistoryPrintPage(read, query.Limit, high, cursor?.Before);
        var selected = new List<(long Row, string Request)>();
        await using (var reader = await read.ExecuteReaderAsync(token))
        {
            while (await reader.ReadAsync(token))
            {
                if (reader.GetValue(0) is not long row || row < 1 || reader.GetValue(1) is not string commandId ||
                    !Guid.TryParseExact(commandId, "D", out var guid) || guid.ToString("D") != commandId)
                { throw InvalidHistoryPrint(); }
                selected.Add((row, commandId));
            }
        }
        string? next = null;
        if (selected.Count > query.Limit)
        {
            selected.RemoveAt(selected.Count - 1);
            next = EncodeHistoryPrintCursor(new(1, HistoryPrintScopeHash(branchId, requestId, production.TableSessionId,
                snapshotId, "Reprints", null), query.Limit, cookie, high, selected[^1].Row));
        }
        var items = new List<KitchenReprintHistoryItem>();
        foreach (var (_, commandId) in selected)
        {
            items.Add(await ReadHistoryReprintItemAsync(branchId, requestId, production, commandId, now, token));
        }
        return new(1, branchId, now, requestId, production.TableSessionId, snapshotId, items, next);
    }

    private async Task<KitchenReprintHistoryItem> ReadHistoryReprintItemAsync(string branchId, string requestId,
        CashHistoryProductionDetail production, string commandId, DateTimeOffset now, CancellationToken token)
    {
        var snapshotId = production.Snapshot.SnapshotId;
        var recorded = await ReadRecordedReprintAsync(branchId, commandId, token) ?? throw InvalidHistoryPrint();
        var command = recorded.Command; var receipt = recorded.Receipt;
        if (receipt.CashRequestId != requestId || receipt.OriginalSnapshotId != snapshotId ||
            receipt.TableSessionId != production.TableSessionId || receipt.OrderBatchId != production.Snapshot.OrderBatchId ||
            receipt.ProductionStationId != production.Snapshot.ProductionStationId ||
            !production.Lines.Any(line => line.OrderLineId == receipt.OrderLineId)) { throw InvalidHistoryPrint(); }
        var original = await FindHistoryPrintJob(branchId, production, receipt.OriginalPrintJobId, token);
        if (original is null) { throw InvalidHistoryPrint(); }
        var status = await ReadKitchenReprintStatusAsync(branchId, command.RequesterEmployeeId, command.DeviceId,
            commandId, now, token) ?? throw InvalidHistoryPrint();
        await ValidateHistoryCopyAsync(branchId, receipt, token);
        return new(receipt, command.RequesterEmployeeId, command.ApproverEmployeeId, command.DeviceId,
            command.Reason, status.Status, status.AttemptCount);
    }

    internal async Task<KitchenReprintHistoryAttemptsPage?> ReadKitchenReprintHistoryAttemptsAsync(string branchId,
        string requestId, string snapshotId, string commandRequestId, DateTimeOffset now, KitchenReprintHistoryQuery query, CancellationToken token)
    {
        ArgumentNullException.ThrowIfNull(query); ValidateHistoryPrintQuery(new(query.Limit, query.Cursor));
        if (!Guid.TryParseExact(commandRequestId, "D", out var guid) || guid.ToString("D") != commandRequestId)
        { throw new ArgumentException("Invalid reprint command identity."); }
        var production = await ReadCashHistoryProductionOrderDetailAsync(branchId, requestId, snapshotId, now, token);
        if (production is null) { return null; }
        using (var subject = CreateCommand("""
            SELECT 1 FROM kitchen_reprint_requests WHERE branch_id=$branch AND request_id=$command
                AND cash_request_id=$cash AND original_snapshot_id=$snapshot;
            """))
        {
            subject.Parameters.AddWithValue("$branch", branchId); subject.Parameters.AddWithValue("$command", commandRequestId);
            subject.Parameters.AddWithValue("$cash", requestId); subject.Parameters.AddWithValue("$snapshot", snapshotId);
            if (await subject.ExecuteScalarAsync(token) is null) { throw new KitchenReprintHistoryNotFoundException(); }
        }
        var entry = await ReadHistoryReprintItemAsync(branchId, requestId, production, commandRequestId, now, token);
        var jobId = entry.Receipt.ReprintPrintJobId;
        var cookie = await HistoryPrintSchemaCookie(token);
        var cursor = query.Cursor is null ? null : DecodeHistoryPrintCursor(query.Cursor, branchId, requestId,
            production.TableSessionId, snapshotId, "ReprintAttempts", jobId, query.Limit, cookie);
        using var maximum = CreateCommand("SELECT COALESCE(MAX(rowid),0) FROM print_attempts WHERE print_job_id=$job;");
        maximum.Parameters.AddWithValue("$job", jobId);
        var high = cursor?.HighWater ?? Convert.ToInt64(await maximum.ExecuteScalarAsync(token), CultureInfo.InvariantCulture);
        using var read = CreateCommand("""
            SELECT rowid,print_attempt_id,attempt_number,status,automatic_retry_allowed,started_at,first_byte_at,finished_at
            FROM print_attempts WHERE print_job_id=$job AND rowid<=$high AND ($before IS NULL OR rowid<$before)
            ORDER BY rowid DESC LIMIT $limit;
            """);
        read.Parameters.AddWithValue("$job", jobId); BindHistoryPrintPage(read, query.Limit, high, cursor?.Before);
        var rows = new List<(long Row, CashHistoryPrintAttempt Item)>();
        await using (var reader = await read.ExecuteReaderAsync(token))
        {
            while (await reader.ReadAsync(token))
            {
                if (reader.GetValue(0) is not long row || row < 1) { throw InvalidHistoryPrint(); }
                rows.Add((row, ReadHistoryPrintAttempt(reader, entry.AttemptCount)));
            }
        }
        string? next = null;
        if (rows.Count > query.Limit)
        {
            rows.RemoveAt(rows.Count - 1);
            next = EncodeHistoryPrintCursor(new(1, HistoryPrintScopeHash(branchId, requestId, production.TableSessionId,
                snapshotId, "ReprintAttempts", jobId), query.Limit, cookie, high, rows[^1].Row));
        }
        return new(1, branchId, now, requestId, production.TableSessionId, snapshotId, entry,
            rows.Select(row => row.Item).ToArray(), next);
    }

    private async Task ValidateHistoryCopyAsync(string branchId, KitchenReprintReceipt receipt, CancellationToken token)
    {
        using var read = CreateCommand("""
            SELECT copy.content_schema_version,copy.content_json,copy.content_sha256,source.content_json,job.created_at
            FROM kitchen_reprint_snapshots copy
            JOIN production_order_snapshots source ON source.snapshot_id=copy.original_snapshot_id AND source.branch_id=copy.branch_id
            JOIN print_jobs job ON job.print_job_id=$job AND job.branch_id=copy.branch_id
            WHERE copy.snapshot_id=$snapshot AND copy.branch_id=$branch;
            """);
        read.Parameters.AddWithValue("$branch", branchId); read.Parameters.AddWithValue("$snapshot", receipt.ReprintSnapshotId);
        read.Parameters.AddWithValue("$job", receipt.ReprintPrintJobId);
        await using var reader = await read.ExecuteReaderAsync(token);
        if (!await reader.ReadAsync(token) || reader.GetValue(0) is not long schema || schema != 1 ||
            Enumerable.Range(1, 4).Any(index => reader.GetValue(index) is not string)) { throw InvalidHistoryPrint(); }
        var json = reader.GetString(1); var hash = reader.GetString(2);
        if (Encoding.UTF8.GetByteCount(json) > 1024 * 1024 ||
            hash != Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(json)))) { throw InvalidHistoryPrint(); }
        using var copy = JsonDocument.Parse(json); using var original = JsonDocument.Parse(reader.GetString(3));
        CashEvidenceObject(copy.RootElement);
        if (ProductionTimestamp(reader.GetString(4)) != receipt.QueuedAt ||
            copy.RootElement.EnumerateObject().Count() != original.RootElement.EnumerateObject().Count()) { throw InvalidHistoryPrint(); }
        foreach (var property in original.RootElement.EnumerateObject())
        {
            if (!copy.RootElement.TryGetProperty(property.Name, out var value)) { throw InvalidHistoryPrint(); }
            if (property.NameEquals("lines"))
            {
                if (value.ValueKind != JsonValueKind.Array || value.GetArrayLength() != 1) { throw InvalidHistoryPrint(); }
                var line = property.Value.EnumerateArray().SingleOrDefault(item => item.GetProperty("orderLineId").GetString() == receipt.OrderLineId);
                if (line.ValueKind == JsonValueKind.Undefined || !JsonElement.DeepEquals(value[0], line)) { throw InvalidHistoryPrint(); }
            }
            else if (!JsonElement.DeepEquals(value, property.Value)) { throw InvalidHistoryPrint(); }
        }
    }
}

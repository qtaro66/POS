using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Pos.Application.Printing;
using Pos.Application.TableSessions;
using Pos.Contracts.Ordering;
using Pos.Domain.Billing;
using Pos.Domain.TableSessions;
using Pos.Printing.Abstractions;

namespace Pos.Branch.Infrastructure.Sqlite;

public sealed class TransferItemsStateException(string code) : Exception(code) { public string Code { get; } = code; }

internal static class TransferItemsPlan
{
    internal sealed record Plan(BranchTransferItemsPreview Preview, IReadOnlyList<OrderLineSnapshot> Originals,
        IReadOnlyList<OrderLineSnapshot> Moved, IReadOnlyList<OrderLineSnapshot> Remaining, string EvidenceJson);
    internal static string LineId(string branch, string request, string line) => "transfer:" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new[] { branch, request, line }))));
    internal static SqliteCommand Command(SqliteConnection connection, SqliteTransaction transaction, string sql, string branch)
    {
        var command = connection.CreateCommand(); command.Transaction = transaction; command.CommandText = sql; command.Parameters.AddWithValue("$branch", branch); return command;
    }
    internal static void Validate(BranchTransferItemsRequest request)
    {
        ArgumentNullException.ThrowIfNull(request);
        bool Id(string? value) => !string.IsNullOrWhiteSpace(value) && value.Length <= 128 && value == value.Trim() && !value.Any(char.IsControl);
        if (request.SchemaVersion != 1 || !Guid.TryParseExact(request.CommandRequestId, "D", out var id) || id.ToString("D") != request.CommandRequestId ||
            !Id(request.SourceSessionId) || !Id(request.DestinationSessionId) || request.SourceSessionId == request.DestinationSessionId ||
            request.SourceVersion < 1 || request.DestinationVersion < 1 || string.IsNullOrWhiteSpace(request.Reason) || request.Reason.Length > 500 || request.Reason != request.Reason.Trim() || request.Reason.Any(char.IsControl) ||
            request.Items is null || request.Items.Count is < 1 or > 1000 || request.Items.Any(item => item is null || string.IsNullOrWhiteSpace(item.OrderLineId) || item.OrderLineId.Length > 1024 || item.OrderLineId != item.OrderLineId.Trim() || item.OrderLineId.Any(char.IsControl) || item.Quantity < 1 || item.NotifyQuantity < 0 || item.NotifyQuantity > item.Quantity) ||
            request.Items.Select(item => item.OrderLineId).Distinct(StringComparer.Ordinal).Count() != request.Items.Count ||
            request.PreviewToken is not null && (request.PreviewToken.Length != 64 || request.PreviewToken.Any(c => !char.IsAsciiHexDigitUpper(c)))) throw new ArgumentException("Invalid transfer items request.");
    }
    internal static async Task<Plan> BuildAsync(SqliteConnection connection, SqliteTransaction transaction, string branch, string device, string employee,
        BranchTransferItemsRequest request, DateTimeOffset now, CancellationToken token)
    {
        Validate(request);
        async Task<(string Table, BillPolicySnapshot Policy, OrderLineSnapshot[] Lines)> Read(string session, long expected)
        {
            string table;
            using (var query = Command(connection, transaction, """
                SELECT table_id,status,version,EXISTS(SELECT 1 FROM cancellation_requests c WHERE c.branch_id=s.branch_id AND c.table_session_id=s.table_session_id
                AND c.status IN ('CancellationRequested','ProductionStatusChecking','StatusRecorded')) FROM table_sessions s
                WHERE s.branch_id=$branch AND s.table_session_id=$session;
                """, branch))
            {
                query.Parameters.AddWithValue("$session", session); await using var reader = await query.ExecuteReaderAsync(token);
                if (!await reader.ReadAsync(token)) throw new TransferItemsStateException("TableSessionNotFound");
                if (reader.GetString(1) != "Ordering") throw new TransferItemsStateException("InvalidTableSessionState");
                if (reader.GetInt64(2) != expected) throw new TransferItemsStateException("TableVersionConflict");
                if (reader.GetBoolean(3)) throw new TransferItemsStateException("OpenCancellationRequest");
                table = reader.GetString(0);
            }
            var capture = new BillPreviewCaptureRequest(branch, request.CommandRequestId, TableSessionId.From(session), TableId.From(table), now);
            return (table, await SqliteBillPreviewContentSource.ReadPolicyAsync(connection, transaction, capture, token),
                (await SqliteBillPreviewContentSource.ReadLinesAsync(connection, transaction, capture, token)).Select(line => line.Snapshot).ToArray());
        }
        var source = await Read(request.SourceSessionId, request.SourceVersion); var destination = await Read(request.DestinationSessionId, request.DestinationVersion);
        if (source.Table == destination.Table) throw new InvalidDataException("Transfer sessions share a table.");
        var remaining = source.Lines.ToDictionary(line => line.OrderLineId, StringComparer.Ordinal); var moved = new List<OrderLineSnapshot>(); var originals = new List<OrderLineSnapshot>(); var lines = new List<BranchTransferItemsLine>();
        OrderLineSnapshot Copy(OrderLineSnapshot line, string id, int quantity, DiscountSnapshot? allocation) => new(id, line.SellableItemId, line.DisplayName, quantity, line.UnitPrice, line.FulfillmentType, line.Comment, line.Options, allocation);
        foreach (var selected in request.Items)
        {
            if (!remaining.TryGetValue(selected.OrderLineId, out var original) || selected.Quantity > original.Quantity) throw new TransferItemsStateException("InvalidTransferQuantity");
            using var station = Command(connection, transaction, "SELECT production_station_id FROM order_lines WHERE branch_id=$branch AND order_line_id=$line;", branch);
            station.Parameters.AddWithValue("$line", selected.OrderLineId);
            if (await station.ExecuteScalarAsync(token) is DBNull && selected.NotifyQuantity != 0) throw new TransferItemsStateException("InvalidTransferNotificationSelection");
            var parts = TransferDiscountAllocation.Split(original.Discount, original.Quantity, selected.Quantity);
            var id = LineId(branch, request.CommandRequestId, original.OrderLineId);
            originals.Add(original); moved.Add(Copy(original, id, selected.Quantity, parts.Moved)); remaining.Remove(original.OrderLineId);
            if (original.Quantity > selected.Quantity) remaining.Add(original.OrderLineId, Copy(original, original.OrderLineId, original.Quantity - selected.Quantity, parts.Remaining));
            lines.Add(new(original.OrderLineId, id, original.DisplayName, original.Quantity, selected.Quantity, original.Quantity - selected.Quantity,
                original.Discount?.RequestedValue, parts.Remaining?.RequestedValue, parts.Moved?.RequestedValue));
        }
        static BranchTransferItemsTotals Totals(BillCalculation bill) => new(bill.ItemGrossAmount, bill.LineDiscountAmount, bill.BillDiscount.AppliedAmount,
            bill.ServiceChargeAmount, bill.VatInclusiveAmount, bill.RoundingAdjustment, bill.AmountDue);
        BranchTransferItemsTotals Calculate(BillPolicySnapshot policy, IReadOnlyList<OrderLineSnapshot> rows) => rows.Count == 0 ? new(0, 0, 0, 0, 0, 0, 0) : Totals(BillCalculator.Calculate(policy, rows));
        var sourceAfter = remaining.Values.ToArray();
        var preview = new BranchTransferItemsPreview(1, branch, request.CommandRequestId, request.SourceSessionId, request.DestinationSessionId, source.Table, destination.Table,
            request.SourceVersion, request.DestinationVersion, Calculate(source.Policy, source.Lines), Calculate(source.Policy, sourceAfter),
            Calculate(destination.Policy, destination.Lines), Calculate(destination.Policy, destination.Lines.Concat(moved).ToArray()), lines.AsReadOnly(), "");
        var evidence = JsonSerializer.Serialize(new
        {
            branch,
            device,
            employee,
            Request = request with { PreviewToken = null },
            SourcePolicy = source.Policy,
            DestinationPolicy = destination.Policy,
            SourceLines = source.Lines,
            DestinationLines = destination.Lines,
            Preview = preview
        });
        var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(evidence)));
        return new(preview with { PreviewToken = hash }, originals.AsReadOnly(), moved.AsReadOnly(), Array.AsReadOnly(sourceAfter), evidence);
    }
}

public sealed partial class SqliteTableSessionCommandStore
{
    public async Task<BranchTransferItemsPreview> PreviewTransferItemsAsync(string branch, string device, string employee, BranchTransferItemsRequest request, DateTimeOffset now, CancellationToken token = default)
    {
        await using var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = _connections.DatabasePath, Mode = SqliteOpenMode.ReadOnly, Pooling = false }.ToString());
        await connection.OpenAsync(token); await using var transaction = connection.BeginTransaction(deferred: true);
        var plan = await TransferItemsPlan.BuildAsync(connection, transaction, branch, device, employee, request, now, token); await transaction.CommitAsync(token); return plan.Preview;
    }
    public Task<BranchTransferItemsReceipt> TransferItemsAsync(string branch, string device, string employee, BranchTransferItemsRequest request, DateTimeOffset now, CancellationToken token = default) =>
        ExecuteAtomicallyAsync((transaction, cancellation) => ((SqliteTableSessionCommandTransaction)transaction).TransferItemsAsync(branch, device, employee, request, now, cancellation), token);

    public async Task<BranchTransferItemsReceipt?> ReadTransferItemsAsync(string branch, string device, string employee, string request, CancellationToken token = default)
    {
        await using var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = _connections.DatabasePath, Mode = SqliteOpenMode.ReadOnly, Pooling = false }.ToString());
        await connection.OpenAsync(token); await using var transaction = connection.BeginTransaction(deferred: true);
        using var owner = TransferItemsPlan.Command(connection, transaction, "SELECT 1 FROM transfer_items_commands WHERE branch_id=$branch AND request_id=$request AND device_id=$device AND employee_id=$employee;", branch);
        owner.Parameters.AddWithValue("$request", request); owner.Parameters.AddWithValue("$device", device); owner.Parameters.AddWithValue("$employee", employee);
        if (await owner.ExecuteScalarAsync(token) is null) return null;
        var record = await ReadTransferItemsRecordAsync(connection, transaction, branch, request, token);
        return record is null || record.Value.Device != device || record.Value.Employee != employee ? null : record.Value.Receipt;
    }

    internal static async Task<(string Device, string Employee, string RequestJson, BranchTransferItemsReceipt Receipt)?> ReadTransferItemsRecordAsync(
        SqliteConnection connection, SqliteTransaction transaction, string branch, string request, CancellationToken token)
    {
        using var query = TransferItemsPlan.Command(connection, transaction, "SELECT device_id,employee_id,request_json,receipt_json,created_at,evidence_json FROM transfer_items_commands WHERE branch_id=$branch AND request_id=$request;", branch);
        query.Parameters.AddWithValue("$request", request); string device, employee, requestJson, receiptJson, at, evidenceJson;
        await using (var reader = await query.ExecuteReaderAsync(token))
        {
            if (!await reader.ReadAsync(token)) return null;
            device = reader.GetString(0); employee = reader.GetString(1); requestJson = reader.GetString(2); receiptJson = reader.GetString(3); at = reader.GetString(4); evidenceJson = reader.GetString(5);
        }
        var saved = JsonSerializer.Deserialize<BranchTransferItemsRequest>(requestJson) ?? throw new InvalidDataException("Missing transfer command.");
        var receipt = JsonSerializer.Deserialize<BranchTransferItemsReceipt>(receiptJson) ?? throw new InvalidDataException("Missing transfer receipt.");
        try { TransferItemsPlan.Validate(saved); } catch (ArgumentException error) { throw new InvalidDataException("Invalid saved transfer command.", error); }
        if (receipt.Preview is null || receipt.Preview.Lines is null || receipt.Preview.Lines.Any(line => line is null) || receipt.Preview.SchemaVersion != 1 || receipt.Preview.SourceVersion != saved.SourceVersion || receipt.Preview.DestinationVersion != saved.DestinationVersion ||
            receipt.Preview.SourceBefore is null || receipt.Preview.SourceAfter is null || receipt.Preview.DestinationBefore is null || receipt.Preview.DestinationAfter is null)
            throw new InvalidDataException("Incomplete transfer receipt.");
        using var evidenceDocument = JsonDocument.Parse(evidenceJson); var evidence = evidenceDocument.RootElement;
        var tokenHash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(evidenceJson)));
        var captured = evidence.GetProperty("Preview").Deserialize<BranchTransferItemsPreview>() ?? throw new InvalidDataException("Missing transfer preview evidence.");
        if (tokenHash != saved.PreviewToken || JsonSerializer.Serialize(captured with { PreviewToken = tokenHash }) != JsonSerializer.Serialize(receipt.Preview) ||
            evidence.GetProperty("branch").GetString() != branch || evidence.GetProperty("device").GetString() != device || evidence.GetProperty("employee").GetString() != employee ||
            JsonSerializer.Serialize(evidence.GetProperty("Request").Deserialize<BranchTransferItemsRequest>()) != JsonSerializer.Serialize(saved with { PreviewToken = null })) throw new InvalidDataException("Invalid transfer evidence binding.");
        using (var audits = TransferItemsPlan.Command(connection, transaction, """
            SELECT COUNT(*) FROM table_session_audit WHERE branch_id=$branch AND request_id=$request AND action='TransferItems' AND employee_id=$employee AND device_id=$device AND occurred_at=$at AND reason=$reason
              AND previous_status='Ordering' AND current_status='Ordering' AND
              ((table_session_id=$source AND table_version=$sourceVersion AND previous_table_id=$sourceTable AND current_table_id=$sourceTable)
                OR(table_session_id=$destination AND table_version=$destinationVersion AND previous_table_id=$destinationTable AND current_table_id=$destinationTable));
            """, branch))
        {
            foreach (var (key, value) in new (string, object)[] { ("$request", request), ("$employee", employee), ("$device", device), ("$at", at), ("$reason", saved.Reason),
                ("$source", saved.SourceSessionId), ("$sourceVersion", receipt.SourceVersion), ("$sourceTable", receipt.Preview.SourceTableId), ("$destination", saved.DestinationSessionId),
                ("$destinationVersion", receipt.DestinationVersion), ("$destinationTable", receipt.Preview.DestinationTableId) }) audits.Parameters.AddWithValue(key, value);
            if (Convert.ToInt64(await audits.ExecuteScalarAsync(token), CultureInfo.InvariantCulture) != 2) throw new InvalidDataException("Incomplete transfer actor audit.");
        }
        if (JsonSerializer.Serialize(saved) != requestJson || JsonSerializer.Serialize(receipt) != receiptJson || saved.CommandRequestId != request || receipt.SchemaVersion != 1 ||
            receipt.Preview.BranchId != branch || receipt.Preview.CommandRequestId != request || receipt.Preview.SourceSessionId != saved.SourceSessionId || receipt.Preview.DestinationSessionId != saved.DestinationSessionId ||
            receipt.Preview.PreviewToken != saved.PreviewToken || receipt.SourceVersion != saved.SourceVersion + 1 || receipt.DestinationVersion != saved.DestinationVersion + 1 ||
            receipt.CommittedAt.ToString("O", CultureInfo.InvariantCulture) != at || receipt.CommittedAt.Offset != TimeSpan.Zero || receipt.Preview.Lines.Count != saved.Items.Count)
            throw new InvalidDataException("Invalid transfer receipt binding.");
        using var audit = TransferItemsPlan.Command(connection, transaction, "SELECT source_line_id,destination_line_id,original_snapshot_json,allocation_json FROM transfer_items_lines WHERE branch_id=$branch AND request_id=$request;", branch);
        audit.Parameters.AddWithValue("$request", request); var count = 0;
        await using var records = await audit.ExecuteReaderAsync(token);
        while (await records.ReadAsync(token))
        {
            var line = receipt.Preview.Lines.SingleOrDefault(line => line.SourceOrderLineId == records.GetString(0));
            var original = JsonSerializer.Deserialize<OrderLineSnapshot>(records.GetString(2));
            var expectedOriginal = evidence.GetProperty("SourceLines").EnumerateArray().SingleOrDefault(value => value.GetProperty("OrderLineId").GetString() == records.GetString(0));
            var selection = saved.Items.SingleOrDefault(item => item.OrderLineId == records.GetString(0));
            if (line is null || original is null || original.OrderLineId != line.SourceOrderLineId || original.Quantity != line.AvailableQuantity ||
                selection is null || selection.Quantity != line.MovedQuantity || line.RemainingQuantity != line.AvailableQuantity - line.MovedQuantity || line.RemainingQuantity < 0 ||
                expectedOriginal.ValueKind == JsonValueKind.Undefined || JsonSerializer.Serialize(expectedOriginal.Deserialize<OrderLineSnapshot>()) != records.GetString(2) ||
                original.Discount?.RequestedValue != line.OriginalDiscountRequested || line.DestinationOrderLineId != records.GetString(1) ||
                line.DestinationOrderLineId != TransferItemsPlan.LineId(branch, request, line.SourceOrderLineId) || JsonSerializer.Serialize(line) != records.GetString(3)) throw new InvalidDataException("Invalid transfer lineage.");
            count++;
        }
        if (count != saved.Items.Count) throw new InvalidDataException("Incomplete transfer lineage.");
        return (device, employee, requestJson, receipt);
    }
}

internal sealed partial class SqliteTableSessionCommandTransaction
{
    internal async Task<BranchTransferItemsReceipt> TransferItemsAsync(string branch, string device, string employee, BranchTransferItemsRequest request, DateTimeOffset now, CancellationToken token)
    {
        TransferItemsPlan.Validate(request); RequireClosingReportUtc(now);
        var prior = await SqliteTableSessionCommandStore.ReadTransferItemsRecordAsync(_connection, _transaction, branch, request.CommandRequestId, token);
        if (prior is not null)
        {
            if (prior.Value.Device != device || prior.Value.Employee != employee || prior.Value.RequestJson != JsonSerializer.Serialize(request)) throw new BranchCommandRequestIdConflictException();
            return prior.Value.Receipt;
        }
        if (await FindReceiptAsync(branch, request.CommandRequestId, token) is not null) throw new BranchCommandRequestIdConflictException();
        using (var collision = CreateCommand("""
            SELECT 1 FROM kitchen_reprint_requests WHERE branch_id=$branch AND request_id=$request
            UNION ALL SELECT 1 FROM store_lifecycle_commands WHERE branch_id=$branch AND request_id=$request
            UNION ALL SELECT 1 FROM transfer_notice_reprints WHERE branch_id=$branch AND request_id=$request LIMIT 1;
            """))
        {
            collision.Parameters.AddWithValue("$branch", branch); collision.Parameters.AddWithValue("$request", request.CommandRequestId);
            if (await collision.ExecuteScalarAsync(token) is not null) throw new BranchCommandRequestIdConflictException();
        }
        var plan = await TransferItemsPlan.BuildAsync(_connection, _transaction, branch, device, employee, request, now, token);
        if (request.PreviewToken != plan.Preview.PreviewToken) throw new TransferItemsStateException("TransferPreviewChanged");
        var receipt = new BranchTransferItemsReceipt(1, plan.Preview, checked(request.SourceVersion + 1), checked(request.DestinationVersion + 1), now);
        using (var command = CreateCommand("""
            INSERT INTO transfer_items_commands VALUES($branch,$request,$device,$employee,$json,$receipt,$evidence,$now);
            INSERT INTO change_table_requests VALUES($branch,$request,$json);
            """))
        {
            command.Parameters.AddWithValue("$branch", branch); command.Parameters.AddWithValue("$request", request.CommandRequestId); command.Parameters.AddWithValue("$device", device); command.Parameters.AddWithValue("$employee", employee);
            command.Parameters.AddWithValue("$json", JsonSerializer.Serialize(request)); command.Parameters.AddWithValue("$receipt", JsonSerializer.Serialize(receipt)); command.Parameters.AddWithValue("$evidence", plan.EvidenceJson); command.Parameters.AddWithValue("$now", FormatTimestamp(now)); await command.ExecuteNonQueryAsync(token);
        }
        for (var index = 0; index < plan.Preview.Lines.Count; index++)
        {
            _ = await ReadCapturedMasterPriceAsync(branch, plan.Preview.Lines[index].SourceOrderLineId, token);
            var line = plan.Preview.Lines[index]; var original = plan.Originals[index]; var moved = plan.Moved[index];
            using var write = CreateCommand("""
                INSERT INTO order_lines(branch_id,order_line_id,order_batch_id,table_session_id,line_sequence,sellable_item_id,display_name,original_quantity,active_quantity,unit_price,
                    fulfillment_type,comment,discount_kind,discount_requested_value,status,created_at,production_station_id,master_unit_price)
                SELECT branch_id,$new,order_batch_id,$destination,(SELECT COALESCE(MAX(x.line_sequence),0)+1 FROM order_lines x WHERE x.branch_id=o.branch_id AND x.order_batch_id=o.order_batch_id),
                    sellable_item_id,display_name,$quantity,$quantity,unit_price,fulfillment_type,comment,discount_kind,$movedDiscount,'Active',created_at,production_station_id,master_unit_price
                FROM order_lines o WHERE branch_id=$branch AND order_line_id=$old;
                INSERT INTO order_line_options(branch_id,order_line_id,option_sequence,option_id,display_name,quantity_per_item,unit_price,option_group_id)
                SELECT branch_id,$new,option_sequence,option_id,display_name,quantity_per_item,unit_price,option_group_id FROM order_line_options WHERE branch_id=$branch AND order_line_id=$old;
                UPDATE order_lines SET active_quantity=active_quantity-$quantity,transferred_quantity=transferred_quantity+$quantity,
                    discount_requested_value=$remainingDiscount WHERE branch_id=$branch AND order_line_id=$old;
                INSERT INTO transfer_items_lines VALUES($branch,$request,$old,$new,$snapshot,$allocation);
                """);
            foreach (var (key, value) in new (string, object)[] { ("$branch", branch), ("$old", line.SourceOrderLineId), ("$new", line.DestinationOrderLineId), ("$destination", request.DestinationSessionId),
                ("$quantity", line.MovedQuantity), ("$movedDiscount", (object?)moved.Discount?.RequestedValue.ToString(CultureInfo.InvariantCulture) ?? DBNull.Value),
                ("$remainingDiscount", original.Discount is null ? DBNull.Value : (object)(line.RemainingDiscountAllocation ?? 0).ToString(CultureInfo.InvariantCulture)),
                ("$request", request.CommandRequestId), ("$snapshot", JsonSerializer.Serialize(original)), ("$allocation", JsonSerializer.Serialize(line)) }) write.Parameters.AddWithValue(key, value);
            await write.ExecuteNonQueryAsync(token);
        }
        await CaptureTransferItemsNoticesAsync(branch, device, employee, request, plan, now, token);
        foreach (var (session, version, table, suffix) in new[] { (request.SourceSessionId, request.SourceVersion, plan.Preview.SourceTableId, "source"), (request.DestinationSessionId, request.DestinationVersion, plan.Preview.DestinationTableId, "destination") })
        {
            using var update = CreateCommand("UPDATE table_sessions SET version=version+1 WHERE branch_id=$branch AND table_session_id=$session AND version=$version AND status='Ordering';");
            update.Parameters.AddWithValue("$branch", branch); update.Parameters.AddWithValue("$session", session); update.Parameters.AddWithValue("$version", version);
            if (await update.ExecuteNonQueryAsync(token) != 1) throw new InvalidDataException("Transfer session changed.");
            var transition = new TableSessionTransitioned(TableSessionId.From(session), TableSessionAction.TransferItems, TableSessionStatus.Ordering, TableSessionStatus.Ordering,
                TableId.From(table), TableId.From(table), version + 1, employee, device, now, request.Reason);
            await AddAuditAsync(new($"{branch}:{request.CommandRequestId}:transfer-audit:{suffix}", branch, request.CommandRequestId, transition), token);
            await AddCloudOutboxAsync(new($"{branch}:{request.CommandRequestId}:transfer-cloud:{suffix}", branch, request.CommandRequestId, TableSessionId.From(session), TableSessionAction.TransferItems, version + 1, now), token);
        }
        await AddReceiptAsync(new(request.CommandRequestId, branch, device, employee, now, BranchCommandOutcome.BranchAccepted,
            TableSessionId.From(request.SourceSessionId), TableSessionStatus.Ordering, receipt.SourceVersion, null, now), token);
        return receipt;
    }

    private async Task CaptureTransferItemsNoticesAsync(string branch, string device, string employee, BranchTransferItemsRequest request, TransferItemsPlan.Plan plan, DateTimeOffset now, CancellationToken token)
    {
        var items = new List<TransferNoticeItem>();
        for (var index = 0; index < request.Items.Count; index++)
        {
            var selected = request.Items[index]; var original = plan.Originals[index];
            using var query = CreateCommand("SELECT production_station_id,comment FROM order_lines WHERE branch_id=$branch AND order_line_id=$line;");
            query.Parameters.AddWithValue("$branch", branch); query.Parameters.AddWithValue("$line", selected.OrderLineId); await using var reader = await query.ExecuteReaderAsync(token);
            if (!await reader.ReadAsync(token)) throw new InvalidDataException("Missing transfer source.");
            var station = reader.IsDBNull(0) ? null : reader.GetString(0);
            items.Add(new(selected.OrderLineId, original.DisplayName, original.Quantity, selected.Quantity, original.Options.Select(option => new TransferNoticeOption(option.DisplayName, option.QuantityPerItem)).ToArray(),
                reader.IsDBNull(1) ? null : reader.GetString(1), station, station, selected.NotifyQuantity));
        }
        using var read = CreateCommand("SELECT next_sequence FROM transfer_notice_sequences WHERE branch_id=$branch;"); read.Parameters.AddWithValue("$branch", branch);
        var scalar = await read.ExecuteScalarAsync(token); var sequence = scalar is null ? 1L : Convert.ToInt64(scalar, CultureInfo.InvariantCulture);
        if (sequence < 1 || sequence == long.MaxValue) throw new InvalidDataException("Invalid transfer sequence.");
        var id = "TRF-" + sequence.ToString("D6", CultureInfo.InvariantCulture);
        var notices = TransferNoticeDocuments.Create(new(id, branch, "TransferItems", request.SourceSessionId, request.DestinationSessionId, plan.Preview.SourceTableId, plan.Preview.DestinationTableId, now, request.Reason, employee, device), items);
        using var capture = CreateCommand("""
            INSERT INTO transfer_notice_sequences VALUES($branch,$next) ON CONFLICT(branch_id) DO UPDATE SET next_sequence=excluded.next_sequence;
            INSERT INTO transfer_notice_events VALUES($branch,$event,$request,$session,$source,$destination,1,$json,$time);
            """);
        capture.Parameters.AddWithValue("$branch", branch); capture.Parameters.AddWithValue("$next", sequence + 1); capture.Parameters.AddWithValue("$event", id); capture.Parameters.AddWithValue("$request", request.CommandRequestId);
        capture.Parameters.AddWithValue("$session", request.SourceSessionId); capture.Parameters.AddWithValue("$source", plan.Preview.SourceTableId); capture.Parameters.AddWithValue("$destination", plan.Preview.DestinationTableId);
        capture.Parameters.AddWithValue("$json", JsonSerializer.Serialize(notices.Event)); capture.Parameters.AddWithValue("$time", FormatTimestamp(now)); await capture.ExecuteNonQueryAsync(token);
        foreach (var document in notices.Documents)
        {
            using var job = CreateCommand("INSERT INTO transfer_notice_outbox(print_job_id,branch_id,transfer_event_id,document_key,target_station_id,content_schema_version,content_json,content_sha256,status,created_at) VALUES($job,$branch,$event,$key,$station,1,$json,$hash,'PrintQueued',$time);");
            job.Parameters.AddWithValue("$job", Guid.NewGuid().ToString("N")); job.Parameters.AddWithValue("$branch", branch); job.Parameters.AddWithValue("$event", id); job.Parameters.AddWithValue("$key", document.DocumentKey);
            job.Parameters.AddWithValue("$station", (object?)document.Content.TargetStationId ?? DBNull.Value); job.Parameters.AddWithValue("$json", document.ContentJson); job.Parameters.AddWithValue("$hash", document.ContentSha256);
            job.Parameters.AddWithValue("$time", FormatTimestamp(now)); await job.ExecuteNonQueryAsync(token);
        }
    }
}

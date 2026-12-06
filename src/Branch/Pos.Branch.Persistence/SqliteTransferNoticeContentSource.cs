using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.Data.Sqlite;
using Pos.Printing.Abstractions;

namespace Pos.Branch.Infrastructure.Sqlite;

/// <summary>Read-only source preparation, not a dispatch authorization or lease.</summary>
public sealed class SqliteTransferNoticeContentSource(string databasePath)
{
    private static readonly JsonSerializerOptions EventOptions = new()
    {
        PropertyNameCaseInsensitive = false,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        RespectRequiredConstructorParameters = true,
        RespectNullableAnnotations = true
    };

    public async Task<PrintSourceDocument?> ReadAsync(string branchId, string printJobId, CancellationToken token = default)
    {
        RequireIdentifier(branchId); RequireIdentifier(printJobId);
        var copy = await NoticeReprintRecords.ReadAsync(databasePath, branchId, null, printJobId, token);
        if (copy is not null)
        {
            var original = await ReadAsync(branchId, copy.Value.Command.OriginalPrintJobId, token)
                ?? throw new InvalidDataException("Missing original notice source.");
            return original with { DocumentId = copy.Value.Receipt.ReprintPrintJobId, Kind = PrintDocumentKind.TransferNoticeReprint };
        }
        await using var connection = new SqliteConnection(new SqliteConnectionStringBuilder
        { DataSource = databasePath, Mode = SqliteOpenMode.ReadOnly, Pooling = false, DefaultTimeout = 5 }.ToString());
        await connection.OpenAsync(token);
        using var query = connection.CreateCommand();
        query.CommandText = """
            SELECT o.document_key,o.target_station_id,o.content_schema_version,o.content_json,o.content_sha256,
                   o.transfer_event_id,o.created_at,e.table_session_id,e.source_table_id,e.destination_table_id,
                   e.event_schema_version,e.event_json,e.created_at,t.request_json
            FROM transfer_notice_outbox o
            LEFT JOIN transfer_notice_events e USING(branch_id,transfer_event_id)
            LEFT JOIN transfer_items_commands t ON t.branch_id=e.branch_id AND t.request_id=e.request_id
            WHERE o.branch_id=$branch AND o.print_job_id=$job;
            """;
        query.Parameters.AddWithValue("$branch", branchId); query.Parameters.AddWithValue("$job", printJobId);
        await using var reader = await query.ExecuteReaderAsync(token);
        if (!await reader.ReadAsync(token)) return null;
        if (reader.IsDBNull(7) || reader.GetInt32(2) != 1 || reader.GetInt32(10) != 1)
            throw new InvalidDataException("Missing or unsupported transfer source.");
        var eventJson = reader.GetString(11);
        if (Encoding.UTF8.GetByteCount(eventJson) > 2_097_152) throw new InvalidDataException("Transfer event exceeds source limit.");
        TransferNoticeEvent captured;
        try { captured = JsonSerializer.Deserialize<TransferNoticeEvent>(eventJson, EventOptions) ?? throw new InvalidDataException("Missing transfer event."); }
        catch (JsonException error) { throw new InvalidDataException("Invalid transfer event.", error); }
        if (captured.Context is null || captured.Lines is null || captured.Lines.Any(line => line is null))
            throw new InvalidDataException("Incomplete transfer event.");
        var context = captured.Context;
        var destination = reader.GetString(7);
        if (context.MovementKind == "TransferItems")
        {
            if (reader.IsDBNull(13)) throw new InvalidDataException("Missing transfer command source.");
            var request = System.Text.Json.JsonSerializer.Deserialize<Pos.Contracts.Ordering.BranchTransferItemsRequest>(reader.GetString(13))
                ?? throw new InvalidDataException("Missing transfer source.");
            if (request.SourceSessionId != context.SourceSessionId) throw new InvalidDataException("Invalid transfer source session.");
            Pos.Contracts.Ordering.BranchTransferItemsReceipt? receipt;
            try { receipt = await new SqliteTableSessionCommandStore(databasePath).ReadTransferItemsAsync(branchId, context.DeviceId, context.EmployeeId, request.CommandRequestId, token); }
            catch (Exception error) when (error is ArgumentException or InvalidOperationException or KeyNotFoundException or JsonException or FormatException)
            { throw new InvalidDataException("Invalid transfer source evidence.", error); }
            if (receipt is null || receipt.Preview.SourceTableId != context.SourceTableId || receipt.Preview.DestinationTableId != context.DestinationTableId ||
                request.Reason != context.Reason || receipt.CommittedAt != context.OccurredAt || captured.Lines.Count != request.Items.Count ||
                captured.Lines.Any(line => !request.Items.Any(item => item.OrderLineId == line.OrderLineId && item.Quantity == line.MovedQuantity && item.NotifyQuantity == line.NotifyQuantity)))
                throw new InvalidDataException("Transfer notice command mismatch.");
            destination = request.DestinationSessionId;
        }
        else if (context.MovementKind != "ChangeTable") throw new InvalidDataException("Unsupported transfer movement.");
        if (context.BranchId != branchId || context.TransferEventId != reader.GetString(5) ||
            context.SourceSessionId != reader.GetString(7) || context.DestinationSessionId != destination ||
            context.SourceTableId != reader.GetString(8) || context.DestinationTableId != reader.GetString(9) ||
            !MatchesTime(reader.GetString(6), context.OccurredAt) || !MatchesTime(reader.GetString(12), context.OccurredAt))
            throw new InvalidDataException("Transfer source context mismatch.");
        var plan = TransferNoticeDocuments.Create(context, captured.Lines.Select(line => new TransferNoticeItem(
            line.OrderLineId, line.DisplayName, line.OriginalQuantity, line.MovedQuantity, line.Options, line.Comment,
            line.ProductionStationId, line.ProductionStationName, line.NotifyQuantity)).ToArray());
        // Replanning uses only immutable event data, never current menu/table state.
        // Canonical equality also rejects duplicate JSON members and inconsistent remaining quantities.
        if (JsonSerializer.Serialize(plan.Event) != eventJson) throw new InvalidDataException("Noncanonical transfer event.");
        var station = reader.IsDBNull(1) ? null : reader.GetString(1);
        var expected = plan.Documents.SingleOrDefault(document => document.Content.TargetStationId == station);
        if (expected is null || expected.DocumentKey != reader.GetString(0) || expected.ContentJson != reader.GetString(3) ||
            expected.ContentSha256 != reader.GetString(4)) throw new InvalidDataException("Transfer document binding or hash mismatch.");
        // Status is deliberately not a send gate: historical/Unknown content may be inspected safely.
        return expected.ToPrintSource();
    }

    private static bool MatchesTime(string text, DateTimeOffset expected) =>
        DateTimeOffset.TryParse(text, CultureInfo.InvariantCulture, DateTimeStyles.None, out var time) && time == expected;

    private static void RequireIdentifier(string value)
    {
        if (string.IsNullOrWhiteSpace(value) || value.Length > 128 || value != value.Trim() || value.Any(char.IsControl))
            throw new ArgumentException("Invalid transfer source identifier.");
    }
}

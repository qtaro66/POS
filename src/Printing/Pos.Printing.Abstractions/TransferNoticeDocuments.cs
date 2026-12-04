using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Pos.Printing.Abstractions;

public sealed record TransferNoticeContext(string TransferEventId, string BranchId, string MovementKind,
    string SourceSessionId, string DestinationSessionId, string SourceTableId, string DestinationTableId,
    DateTimeOffset OccurredAt, string Reason, string EmployeeId, string DeviceId);
public sealed record TransferNoticeOption(string DisplayName, int QuantityPerItem);
public sealed record TransferNoticeItem(string OrderLineId, string DisplayName, int OriginalQuantity, int MovedQuantity,
    IReadOnlyList<TransferNoticeOption> Options, string? Comment, string? ProductionStationId,
    string? ProductionStationName, int? NotifyQuantity = null);
public sealed record TransferNoticeLine(string OrderLineId, string DisplayName, int OriginalQuantity, int MovedQuantity,
    int RemainingQuantity, IReadOnlyList<TransferNoticeOption> Options, string? Comment,
    string? ProductionStationId, string? ProductionStationName, int NotifyQuantity);
public sealed record TransferNoticeEvent(TransferNoticeContext Context, IReadOnlyList<TransferNoticeLine> Lines);

// Printable content deliberately has no operator/account or session identity fields.
public sealed record TransferNoticeDocument(int SchemaVersion, string TransferEventId, string MovementKind,
    string SourceTableId, string DestinationTableId, DateTimeOffset OccurredAt, string Reason,
    string? TargetStationId, string? TargetStationName, IReadOnlyList<TransferNoticeLine> Lines);
public sealed record PlannedTransferNotice(string DocumentKey, TransferNoticeDocument Content, string ContentJson, string ContentSha256)
{
    public PrintSourceDocument ToPrintSource() => new(DocumentKey, PrintDocumentKind.TransferNotice, 1, ContentJson, ContentSha256);
}
public sealed record TransferNoticePlan(TransferNoticeEvent Event, IReadOnlyList<PlannedTransferNotice> Documents);

/// <summary>Pure document planning. Event IDs must be durably allocated by the caller's command/outbox transaction.</summary>
public static class TransferNoticeDocuments
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        PropertyNameCaseInsensitive = false,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        RespectRequiredConstructorParameters = true,
        RespectNullableAnnotations = true
    };

    public static TransferNoticePlan Create(TransferNoticeContext context, IReadOnlyList<TransferNoticeItem> items)
    {
        ArgumentNullException.ThrowIfNull(context); ArgumentNullException.ThrowIfNull(items);
        Identifier(context.TransferEventId); Identifier(context.BranchId); Identifier(context.SourceSessionId);
        Identifier(context.DestinationSessionId); Identifier(context.EmployeeId); Identifier(context.DeviceId);
        if ((context.MovementKind == "ChangeTable") != (context.SourceSessionId == context.DestinationSessionId))
            throw new InvalidDataException("Movement/session identity mismatch.");
        if (items.Count > 1000) throw new InvalidDataException("Too many transfer lines.");
        var lines = new List<TransferNoticeLine>();
        foreach (var item in items)
        {
            if (item is null || item.Options is null) throw new InvalidDataException("Missing transfer line/options.");
            if (item.OriginalQuantity < 1 || item.MovedQuantity < 1 || item.MovedQuantity > item.OriginalQuantity) throw new InvalidDataException("Invalid transfer quantities.");
            var notify = item.NotifyQuantity ?? (item.ProductionStationId is null ? 0 : item.MovedQuantity);
            lines.Add(new(item.OrderLineId, item.DisplayName, item.OriginalQuantity, item.MovedQuantity,
                item.OriginalQuantity - item.MovedQuantity, FreezeOptions(item.Options), item.Comment,
                item.ProductionStationId, item.ProductionStationName, notify));
        }
        var frozen = Array.AsReadOnly(lines.ToArray());
        var cashier = new TransferNoticeDocument(1, context.TransferEventId, context.MovementKind,
            context.SourceTableId, context.DestinationTableId, context.OccurredAt.ToUniversalTime(), context.Reason,
            null, null, frozen);
        Validate(cashier);
        var documents = new List<PlannedTransferNotice> { Snapshot(DocumentKey(context, null), cashier) };
        foreach (var station in frozen.Where(line => line.NotifyQuantity > 0).GroupBy(line => line.ProductionStationId!, StringComparer.Ordinal).OrderBy(group => group.Key, StringComparer.Ordinal))
        {
            var names = station.Select(line => line.ProductionStationName).Distinct(StringComparer.Ordinal).ToArray();
            if (names.Length != 1) throw new InvalidDataException("Station snapshot names must agree.");
            var document = cashier with { TargetStationId = station.Key, TargetStationName = names[0], Lines = Array.AsReadOnly(station.ToArray()) };
            documents.Add(Snapshot(DocumentKey(context, station.Key), document));
        }
        return new(new(context with { OccurredAt = cashier.OccurredAt }, frozen), Array.AsReadOnly(documents.ToArray()));
    }

    public static TransferNoticeDocument Parse(string json)
    {
        if (json is null || Encoding.UTF8.GetByteCount(json) > 1_048_576) throw new InvalidDataException("Invalid document size.");
        try
        {
            // Reject duplicate members rather than allowing a later field to silently replace the snapshot.
            using var tree = JsonDocument.Parse(json);
            UniqueMembers(tree.RootElement);
            var document = JsonSerializer.Deserialize<TransferNoticeDocument>(json, JsonOptions) ?? throw new InvalidDataException("Missing transfer document.");
            Validate(document);
            return document with { Lines = Array.AsReadOnly(document.Lines.Select(line => line with { Options = FreezeOptions(line.Options) }).ToArray()) };
        }
        catch (JsonException exception) { throw new InvalidDataException("Invalid transfer document.", exception); }
    }

    private static string DocumentKey(TransferNoticeContext context, string? station) => "transfer-notice:" +
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new[] { context.BranchId, context.TransferEventId, station })))).ToLowerInvariant();

    private static PlannedTransferNotice Snapshot(string key, TransferNoticeDocument document)
    {
        Validate(document);
        var json = JsonSerializer.Serialize(document, JsonOptions);
        if (Encoding.UTF8.GetByteCount(json) > 1_048_576) throw new InvalidDataException("Transfer document exceeds render limit.");
        return new(key, document, json, Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(json))));
    }

    private static void Validate(TransferNoticeDocument document)
    {
        if (document.SchemaVersion != 1 || document.MovementKind is not ("ChangeTable" or "TransferItems")) throw new InvalidDataException("Unsupported transfer document.");
        Identifier(document.TransferEventId); Identifier(document.SourceTableId); Identifier(document.DestinationTableId);
        if (document.SourceTableId == document.DestinationTableId || document.OccurredAt == default || document.OccurredAt.UtcDateTime > DateTime.MaxValue.AddHours(-7)) throw new InvalidDataException("Invalid transfer context.");
        Text(document.Reason, 500, false);
        if ((document.TargetStationId is null) != (document.TargetStationName is null)) throw new InvalidDataException("Incomplete target station.");
        if (document.TargetStationId is not null) { Identifier(document.TargetStationId); Text(document.TargetStationName, 256, false); }
        if (document.Lines is null || document.Lines.Count > 1000 || document.MovementKind == "TransferItems" && document.Lines.Count == 0 || document.TargetStationId is not null && document.Lines.Count == 0) throw new InvalidDataException("Invalid transfer lines.");
        var ids = new HashSet<string>(StringComparer.Ordinal);
        var stationNames = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var line in document.Lines)
        {
            if (line is null) throw new InvalidDataException("Missing line.");
            Identifier(line.OrderLineId); Text(line.DisplayName, 256, false);
            if (!ids.Add(line.OrderLineId) || line.OriginalQuantity < 1 || line.MovedQuantity < 1 || line.MovedQuantity > line.OriginalQuantity || line.RemainingQuantity != line.OriginalQuantity - line.MovedQuantity ||
                line.NotifyQuantity < 0 || line.NotifyQuantity > line.MovedQuantity || document.MovementKind == "ChangeTable" && line.MovedQuantity != line.OriginalQuantity) throw new InvalidDataException("Invalid transfer quantities/identity.");
            if ((line.ProductionStationId is null) != (line.ProductionStationName is null)) throw new InvalidDataException("Incomplete line station.");
            if (line.ProductionStationId is null && line.NotifyQuantity != 0) throw new InvalidDataException("Notification has no station.");
            if (line.ProductionStationId is not null) { Identifier(line.ProductionStationId); Text(line.ProductionStationName, 256, false); }
            if (line.NotifyQuantity > 0)
            {
                if (stationNames.TryGetValue(line.ProductionStationId!, out var name) && name != line.ProductionStationName) throw new InvalidDataException("Station snapshot names must agree.");
                stationNames[line.ProductionStationId!] = line.ProductionStationName!;
            }
            if (document.TargetStationId is not null && (line.ProductionStationId != document.TargetStationId || line.ProductionStationName != document.TargetStationName || line.NotifyQuantity == 0)) throw new InvalidDataException("Station document has unselected/foreign lines.");
            if (line.Comment is not null) Text(line.Comment, 1000, true);
            _ = FreezeOptions(line.Options);
        }
    }

    private static IReadOnlyList<TransferNoticeOption> FreezeOptions(IReadOnlyList<TransferNoticeOption> options)
    {
        if (options is null || options.Count > 100) throw new InvalidDataException("Invalid transfer options.");
        var copied = new List<TransferNoticeOption>();
        foreach (var option in options)
        {
            if (option is null || option.QuantityPerItem < 1) throw new InvalidDataException("Invalid option quantity.");
            Text(option.DisplayName, 256, false); copied.Add(option with { });
        }
        return Array.AsReadOnly(copied.ToArray());
    }

    private static void Identifier(string? value)
    {
        Text(value, 1024, false);
        if (value != value!.Trim()) throw new InvalidDataException("Noncanonical identifier.");
    }
    private static void Text(string? value, int limit, bool multiline)
    {
        if (string.IsNullOrWhiteSpace(value) || value.Length > limit || value.Any(c => char.IsControl(c) && !(multiline && c == '\n'))) throw new InvalidDataException("Invalid transfer text.");
    }
    private static void UniqueMembers(JsonElement element)
    {
        if (element.ValueKind == JsonValueKind.Object)
        {
            var names = new HashSet<string>(StringComparer.Ordinal);
            foreach (var property in element.EnumerateObject()) { if (!names.Add(property.Name)) throw new InvalidDataException("Duplicate transfer document member."); UniqueMembers(property.Value); }
        }
        else if (element.ValueKind == JsonValueKind.Array) foreach (var item in element.EnumerateArray()) UniqueMembers(item);
    }
}

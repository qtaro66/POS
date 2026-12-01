using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Pos.Application.Synchronization;

public enum ManualDrawerAuditPersistenceResult { Accepted, AlreadyAccepted, Conflict }
public interface IManualDrawerAuditIngestionStore
{
    Task<ManualDrawerAuditPersistenceResult> PersistAsync(ManualDrawerAuditEnvelope audit, CancellationToken token = default);
}
public sealed class ManualDrawerAuditStoreUnavailableException(Exception inner)
    : Exception("Manual drawer audit storage is unavailable.", inner);

public sealed record ManualDrawerAuditEnvelope
{
    private ManualDrawerAuditEnvelope(string branchId, string auditId, string contentJson, string contentSha256)
    { BranchId = branchId; AuditId = auditId; ContentJson = contentJson; ContentSha256 = contentSha256; }
    public int SchemaVersion => 1;
    public string BranchId { get; }
    public string AuditId { get; }
    public string ContentJson { get; }
    public string ContentSha256 { get; }
    public string ToJson() => JsonSerializer.Serialize(new { schemaVersion = 1, branchId = BranchId, auditId = AuditId, contentJson = ContentJson, contentSha256 = ContentSha256 });

    public static ManualDrawerAuditEnvelope Create(string branchId, string auditId, string contentJson, string contentSha256) =>
        Parse(JsonSerializer.Serialize(new { schemaVersion = 1, branchId, auditId, contentJson, contentSha256 }));

    public static ManualDrawerAuditEnvelope Parse(string json)
    {
        if (json is null || Encoding.UTF8.GetByteCount(json) > 65536) { throw Invalid(); }
        using var document = JsonDocument.Parse(json, new JsonDocumentOptions { MaxDepth = 16 });
        var root = document.RootElement;
        Exact(root, "schemaVersion", "branchId", "auditId", "contentJson", "contentSha256");
        Version(root, "schemaVersion");
        var branch = Id(root, "branchId"); var audit = Text(root, "auditId");
        var content = Text(root, "contentJson"); var hash = Text(root, "contentSha256");
        if (hash.Length != 64 || hash != Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(content)))) { throw Invalid(); }
        using var payload = JsonDocument.Parse(content, new JsonDocumentOptions { MaxDepth = 8 });
        var saved = payload.RootElement;
        Exact(saved, "SchemaVersion", "Kind", "Receipt", "RequesterEmployeeId", "ApproverEmployeeId", "DeviceId", "Status", "AttemptCount", "OccurredAt");
        Version(saved, "SchemaVersion");
        if (Text(saved, "Kind") != "ManualOpen") { throw Invalid(); }
        var receipt = saved.GetProperty("Receipt");
        Exact(receipt, "SchemaVersion", "BranchId", "RequestId", "DrawerEventId", "StoreSessionId", "ShiftId", "QueuedAt");
        Version(receipt, "SchemaVersion");
        var request = Text(receipt, "RequestId"); var drawer = Text(receipt, "DrawerEventId");
        if (!Guid.TryParseExact(request, "D", out var guid) || request != guid.ToString("D") ||
            Id(receipt, "BranchId") != branch || drawer != $"{branch}:{request}:drawer-event:1") { throw Invalid(); }
        _ = Id(receipt, "StoreSessionId"); _ = Id(receipt, "ShiftId");
        _ = Id(saved, "RequesterEmployeeId"); _ = Id(saved, "ApproverEmployeeId"); _ = Id(saved, "DeviceId");
        var queued = Utc(receipt, "QueuedAt"); var occurred = Utc(saved, "OccurredAt");
        var status = Text(saved, "Status");
        if (status is not ("Pending" or "Dispatching" or "Dispatched" or "Failed" or "Unknown") ||
            saved.GetProperty("AttemptCount").ValueKind != JsonValueKind.Number || !saved.GetProperty("AttemptCount").TryGetInt32(out var count) ||
            count != (status is "Pending" or "Failed" ? 0 : 1) || audit != drawer + ":" + status ||
            status == "Pending" && queued != occurred) { throw Invalid(); }
        return new(branch, audit, content, hash);
    }
    private static void Exact(JsonElement value, params string[] names)
    {
        if (value.ValueKind != JsonValueKind.Object) { throw Invalid(); }
        var fields = value.EnumerateObject().Select(p => p.Name).ToArray();
        if (fields.Length != names.Length || fields.Distinct(StringComparer.OrdinalIgnoreCase).Count() != fields.Length ||
            fields.Any(name => !names.Contains(name, StringComparer.Ordinal))) { throw Invalid(); }
    }
    private static void Version(JsonElement value, string name)
    {
        var field = value.GetProperty(name);
        if (field.ValueKind != JsonValueKind.Number || !field.TryGetInt32(out var version) || version != 1) { throw Invalid(); }
    }
    private static string Text(JsonElement value, string name) => value.GetProperty(name).ValueKind == JsonValueKind.String
        ? value.GetProperty(name).GetString()! : throw Invalid();
    private static string Id(JsonElement value, string name)
    {
        var id = Text(value, name);
        if (string.IsNullOrWhiteSpace(id) || id.Length > 256 || id != id.Trim() || id.Any(char.IsControl)) { throw Invalid(); }
        return id;
    }
    private static DateTimeOffset Utc(JsonElement value, string name)
    {
        var text = Text(value, name);
        if (!Regex.IsMatch(text, @"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,7})?(?:Z|\+00:00)$", RegexOptions.CultureInvariant) ||
            !DateTimeOffset.TryParse(text, CultureInfo.InvariantCulture, DateTimeStyles.None, out var date) || date.Offset != TimeSpan.Zero)
        { throw Invalid(); }
        return date;
    }
    private static ArgumentException Invalid() => new("Invalid manual drawer audit.");
}

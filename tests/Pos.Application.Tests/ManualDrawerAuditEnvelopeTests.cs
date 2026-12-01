using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Pos.Application.Synchronization;

namespace Pos.Application.Tests;

public sealed class ManualDrawerAuditEnvelopeTests
{
    private static string Content(string status = "Pending", int count = 0) => JsonSerializer.Serialize(new
    {
        SchemaVersion = 1,
        Kind = "ManualOpen",
        Receipt = new
        {
            SchemaVersion = 1,
            BranchId = "branch",
            RequestId = "00000000-0000-4000-8000-000000000001",
            DrawerEventId = "branch:00000000-0000-4000-8000-000000000001:drawer-event:1",
            StoreSessionId = "store",
            ShiftId = "shift",
            QueuedAt = "2026-12-01T03:00:00.1234567Z"
        },
        RequesterEmployeeId = "requester",
        ApproverEmployeeId = "approver",
        DeviceId = "device",
        Status = status,
        AttemptCount = count,
        OccurredAt = "2026-12-01T03:00:00.1234567Z"
    });
    private static ManualDrawerAuditEnvelope Wrap(string content, string status = "Pending", string branch = "branch") =>
        ManualDrawerAuditEnvelope.Create(branch, $"branch:00000000-0000-4000-8000-000000000001:drawer-event:1:{status}", content,
            Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(content))));

    [Theory]
    [InlineData("Pending", 0)]
    [InlineData("Dispatching", 1)]
    [InlineData("Dispatched", 1)]
    [InlineData("Failed", 0)]
    [InlineData("Unknown", 1)]
    public void Exact_payload_roundtrips_without_timestamp_or_hash_rewriting(string status, int count)
    {
        var content = Content(status, count); var audit = Wrap(content, status);
        Assert.Equal(audit, ManualDrawerAuditEnvelope.Parse(audit.ToJson()));
        Assert.Equal(content, audit.ContentJson); Assert.Contains("1234567", audit.ContentJson);
        Assert.Equal(5, JsonDocument.Parse(audit.ToJson()).RootElement.EnumerateObject().Count());
    }
    [Theory]
    [InlineData("kind")]
    [InlineData("missing")]
    [InlineData("pin")]
    [InlineData("duplicate")]
    [InlineData("alias")]
    [InlineData("branch")]
    [InlineData("uuid")]
    [InlineData("event")]
    [InlineData("status")]
    [InlineData("count")]
    [InlineData("utc")]
    [InlineData("date")]
    [InlineData("time")]
    [InlineData("queued")]
    public void Rejects_malformed_or_private_nested_evidence_even_with_a_matching_hash(string fault)
    {
        var content = Content();
        content = fault switch
        {
            "kind" => content.Replace("ManualOpen", "CashPayment"),
            "missing" => content.Replace("\"Kind\":\"ManualOpen\",", ""),
            "pin" => content.Replace("\"Kind\":", "\"Pin\":\"secret\",\"Kind\":"),
            "duplicate" => content.Replace("\"Kind\":", "\"Kind\":\"ManualOpen\",\"Kind\":"),
            "alias" => content.Replace("\"Kind\":", "\"kind\":"),
            "branch" => content.Replace("\"BranchId\":\"branch\"", "\"BranchId\":\"foreign\""),
            "uuid" => content.Replace("00000000-0000-4000-8000-000000000001", "not-a-uuid"),
            "event" => content.Replace(":drawer-event:1", ":drawer-event:2"),
            "status" => content.Replace("\"Status\":\"Pending\"", "\"Status\":\"Sent\""),
            "count" => content.Replace("\"AttemptCount\":0", "\"AttemptCount\":1"),
            "utc" => content.Replace(".1234567Z", ".1234567+01:00"),
            "date" => content.Replace("2026-12-01", "2026-02-30"),
            "time" => content.Replace("2026-12-01T03:00:00.1234567Z", "December 1 2026 03:00Z"),
            _ => content.Replace("\"OccurredAt\":\"2026-12-01T03:00:00.1234567Z\"", "\"OccurredAt\":\"2026-12-01T03:00:01Z\"")
        };
        Assert.Throws<ArgumentException>(() => Wrap(content));
    }
    [Fact]
    public void Wrapper_is_strict_and_rejects_hash_or_identity_changes()
    {
        var audit = Wrap(Content()); var json = audit.ToJson();
        foreach (var changed in new[] { json.Replace("\"schemaVersion\":1", "\"schemaVersion\":2"),
            json.Replace("\"schemaVersion\":1", "\"schemaVersion\":1,\"SchemaVersion\":1"),
            json.Replace("\"branchId\":\"branch\"", "\"branchId\":\"foreign\""),
            json.Replace(audit.ContentSha256, audit.ContentSha256.ToLowerInvariant()),
            json.Replace("\"contentJson\":", "\"host\":\"private\",\"contentJson\":"), json.Replace(":Pending\"", ":Failed\"") })
        { Assert.Throws<ArgumentException>(() => ManualDrawerAuditEnvelope.Parse(changed)); }
        Assert.Throws<ArgumentException>(() => ManualDrawerAuditEnvelope.Parse(new string('x', 65537)));
    }
}

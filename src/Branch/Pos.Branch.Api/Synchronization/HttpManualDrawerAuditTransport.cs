using System.Net;
using System.Text;
using System.Text.Json;
using Pos.Application.Synchronization;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Api.Synchronization;

public interface IManualDrawerAuditTransport
{
    Task<ManualDrawerAuditDeliveryFailure?> SendAsync(ManualDrawerAuditLease audit, CancellationToken token);
}

public sealed class HttpManualDrawerAuditTransport : IManualDrawerAuditTransport
{
    public const string Route = "/api/v1/manual-drawer-audits";
    private const int MaximumAcknowledgementBytes = 4096;
    private readonly HttpClient _client;
    private readonly Uri _endpoint;
    private readonly TimeSpan _timeout;
    private readonly TimeProvider _time;

    public HttpManualDrawerAuditTransport(HttpClient client, Uri endpoint, TimeSpan timeout, TimeProvider time)
    {
        _client = client ?? throw new ArgumentNullException(nameof(client));
        _time = time ?? throw new ArgumentNullException(nameof(time));
        if (endpoint is null || !endpoint.IsAbsoluteUri || endpoint.Scheme != Uri.UriSchemeHttps ||
            endpoint.AbsolutePath != Route || endpoint.UserInfo.Length != 0 || endpoint.Query.Length != 0 || endpoint.Fragment.Length != 0)
        { throw new ArgumentException("Drawer audit delivery requires its exact Central HTTPS endpoint.", nameof(endpoint)); }
        if (timeout <= TimeSpan.Zero || timeout > TimeSpan.FromMinutes(2)) { throw new ArgumentOutOfRangeException(nameof(timeout)); }
        _endpoint = endpoint; _timeout = timeout;
    }

    public async Task<ManualDrawerAuditDeliveryFailure?> SendAsync(ManualDrawerAuditLease audit, CancellationToken token)
    {
        token.ThrowIfCancellationRequested();
        var payload = ManualDrawerAuditEnvelope.Create(audit.BranchId, audit.AuditId, audit.PayloadJson, audit.PayloadSha256).ToJson();
        using var deadline = new CancellationTokenSource(_timeout, _time);
        using var linked = CancellationTokenSource.CreateLinkedTokenSource(token, deadline.Token);
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, _endpoint)
            { Content = new StringContent(payload, Encoding.UTF8, "application/json") };
            using var response = await _client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, linked.Token);
            if (response.StatusCode != HttpStatusCode.OK) { return ManualDrawerAuditDeliveryFailure.CentralRejected; }
            if (!string.Equals(response.Content.Headers.ContentType?.MediaType, "application/json", StringComparison.OrdinalIgnoreCase) ||
                response.Content.Headers.ContentLength > MaximumAcknowledgementBytes)
            { return ManualDrawerAuditDeliveryFailure.AcknowledgmentUnavailable; }
            await using var stream = await response.Content.ReadAsStreamAsync(linked.Token);
            var bytes = new byte[MaximumAcknowledgementBytes + 1]; var length = 0;
            while (length < bytes.Length)
            {
                var read = await stream.ReadAsync(bytes.AsMemory(length), linked.Token);
                if (read == 0) { break; }
                length += read;
            }
            if (length > MaximumAcknowledgementBytes) { return ManualDrawerAuditDeliveryFailure.AcknowledgmentUnavailable; }
            return ReadAcknowledgement(bytes.AsMemory(0, length), audit);
        }
        catch (OperationCanceledException) when (!token.IsCancellationRequested) { return ManualDrawerAuditDeliveryFailure.TransportUnavailable; }
        catch (HttpRequestException) { return ManualDrawerAuditDeliveryFailure.TransportUnavailable; }
        catch (IOException) { return ManualDrawerAuditDeliveryFailure.TransportUnavailable; }
        catch (JsonException) { return ManualDrawerAuditDeliveryFailure.AcknowledgmentUnavailable; }
    }

    private static ManualDrawerAuditDeliveryFailure? ReadAcknowledgement(ReadOnlyMemory<byte> bytes, ManualDrawerAuditLease audit)
    {
        try
        {
            using var document = JsonDocument.Parse(bytes);
            var root = document.RootElement;
            var expected = new HashSet<string>(["schemaVersion", "branchId", "auditId", "contentSha256", "status"], StringComparer.Ordinal);
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            if (root.ValueKind != JsonValueKind.Object || root.EnumerateObject().Any(property => !expected.Contains(property.Name) || !seen.Add(property.Name)) ||
                seen.Count != expected.Count || root.GetProperty("schemaVersion").ValueKind != JsonValueKind.Number ||
                !root.GetProperty("schemaVersion").TryGetInt32(out var version) || version != 1 ||
                !Matches(root, "branchId", audit.BranchId) || !Matches(root, "auditId", audit.AuditId) ||
                !Matches(root, "contentSha256", audit.PayloadSha256) ||
                !(Matches(root, "status", "Accepted") || Matches(root, "status", "AlreadyAccepted")))
            { return ManualDrawerAuditDeliveryFailure.AcknowledgmentUnavailable; }
            return null;
        }
        catch (Exception error) when (error is JsonException or InvalidOperationException or KeyNotFoundException)
        { return ManualDrawerAuditDeliveryFailure.AcknowledgmentUnavailable; }
    }

    private static bool Matches(JsonElement root, string name, string expected) =>
        root.TryGetProperty(name, out var property) && property.ValueKind == JsonValueKind.String &&
        string.Equals(property.GetString(), expected, StringComparison.Ordinal);
}

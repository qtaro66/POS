using System.Security.Claims;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.Sqlite;
using Pos.Application.Security;
using Pos.Branch.Api.Security;
using Pos.Branch.Api.Synchronization;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Api.Ordering;

public static class ManualDrawerQueueEndpoints
{
    [JsonConverter(typeof(RequestConverter))]
    public sealed record Request(int SchemaVersion, string CommandRequestId, string StoreSessionId, string ShiftId, string Pin)
    {
        public override string ToString() => nameof(Request);
    }

    public sealed class RequestConverter : JsonConverter<Request>
    {
        public override Request Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
        {
            try
            {
                using var document = JsonDocument.ParseValue(ref reader);
                var root = document.RootElement;
                var allowed = new HashSet<string>(["schemaVersion", "commandRequestId", "storeSessionId", "shiftId", "pin"], StringComparer.Ordinal);
                var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                if (root.ValueKind != JsonValueKind.Object || root.EnumerateObject().Any(property =>
                    !allowed.Contains(property.Name) || !seen.Add(property.Name)) || seen.Count != allowed.Count)
                { throw new JsonException("Invalid manual drawer request."); }
                string Text(string name) => root.GetProperty(name).ValueKind == JsonValueKind.String
                    ? root.GetProperty(name).GetString()! : throw new JsonException("Invalid manual drawer request.");
                return new(root.GetProperty("schemaVersion").GetInt32(), Text("commandRequestId"), Text("storeSessionId"), Text("shiftId"), Text("pin"));
            }
            catch (Exception error) when (error is InvalidOperationException or KeyNotFoundException or FormatException or OverflowException)
            { throw new JsonException("Invalid manual drawer request."); }
        }

        public override void Write(Utf8JsonWriter writer, Request value, JsonSerializerOptions options)
        {
            writer.WriteStartObject();
            writer.WriteNumber("schemaVersion", value.SchemaVersion);
            writer.WriteString("commandRequestId", value.CommandRequestId);
            writer.WriteString("storeSessionId", value.StoreSessionId);
            writer.WriteString("shiftId", value.ShiftId);
            writer.WriteString("pin", value.Pin);
            writer.WriteEndObject();
        }
    }

    public static async Task<IResult> QueueAsync(ClaimsPrincipal principal, Request? request,
        BranchOrderingRuntime runtime, [FromServices] BranchEmployeePinAuthenticationService pins, HttpContext context,
        CancellationToken token, IConfiguration configuration, [FromServices] BranchEmployeePermissionCache? permissions = null)
    {
        context.Response.Headers.CacheControl = "no-store";
        if (!TryIdentity(principal, out _)) { return TypedResults.StatusCode(403); }
        // Explicit opt-in enables queue acceptance only; no device worker is registered by this endpoint.
        if (!bool.TryParse(configuration["BranchOrdering:EnableManualDrawerQueue"] ?? "false", out var enabled) || !enabled)
        { return TypedResults.Json(new { error = "ManualDrawerCommandUnavailable" }, statusCode: 503); }
        if (context.Request.Query.Count != 0 || request is null || request.SchemaVersion != 1 ||
            !Guid.TryParseExact(request.CommandRequestId, "D", out var commandId))
        { return TypedResults.BadRequest(new { error = "InvalidManualDrawerRequest" }); }
        var canonical = commandId.ToString("D");
        var decision = await new ManualDrawerAuthorizationService(pins, permissions).AuthorizeAsync(principal,
            request.Pin.AsMemory(), new(canonical, request.StoreSessionId, request.ShiftId), token);
        if (decision.Outcome != ManualDrawerAuthorizationOutcome.Authorized || decision.Operator is null)
        {
            return decision.Outcome switch
            {
                ManualDrawerAuthorizationOutcome.Forbidden => TypedResults.StatusCode(403),
                ManualDrawerAuthorizationOutcome.PinRejected => TypedResults.Unauthorized(),
                ManualDrawerAuthorizationOutcome.Unavailable => TypedResults.StatusCode(503),
                _ => TypedResults.BadRequest(new { error = "InvalidManualDrawerRequest" })
            };
        }
        var actor = decision.Operator;
        try
        {
            var receipt = await runtime.TableCommands.QueueManualDrawerAsync(actor.Requester.BranchId,
                new(canonical, request.StoreSessionId, request.ShiftId, actor.Requester.DeviceId,
                    actor.Requester.EmployeeId, actor.ApproverEmployeeId, runtime.Time.GetUtcNow()), token);
            return TypedResults.Ok(receipt);
        }
        catch (ManualDrawerConflictException) { return TypedResults.Conflict(new { error = "ManualDrawerConflict" }); }
        catch (ManualDrawerNotReadyException) { return TypedResults.Conflict(new { error = "ManualDrawerNotReady" }); }
        catch (ArgumentException) { return TypedResults.BadRequest(new { error = "InvalidManualDrawerRequest" }); }
        catch (Exception error) when (Unavailable(error)) { return TypedResults.StatusCode(503); }
    }

    public static async Task<IResult> StatusAsync(ClaimsPrincipal principal, string commandRequestId,
        BranchOrderingRuntime runtime, HttpContext context, CancellationToken token)
    {
        context.Response.Headers.CacheControl = "no-store";
        if (!TryIdentity(principal, out var identity)) { return TypedResults.StatusCode(403); }
        if (!Guid.TryParseExact(commandRequestId, "D", out var commandId) || context.Request.Query.Count != 0 ||
            context.Request.ContentLength is > 0 || context.Features.Get<IHttpRequestBodyDetectionFeature>()?.CanHaveBody == true)
        { return TypedResults.BadRequest(new { error = "InvalidManualDrawerRequest" }); }
        try
        {
            var status = await runtime.TableCommands.ReadManualDrawerStatusAsync(identity!.BranchId, identity.EmployeeId,
                identity.DeviceId, commandId.ToString("D"), runtime.Time.GetUtcNow(), token);
            return status is null ? TypedResults.NotFound(new { error = "ManualDrawerRequestNotFound" }) : TypedResults.Ok(status);
        }
        catch (Exception error) when (Unavailable(error) || error is ArgumentException) { return TypedResults.StatusCode(503); }
    }

    private static bool TryIdentity(ClaimsPrincipal principal, out AuthenticatedBranchRequestIdentity? identity) =>
        AuthenticatedBranchRequestIdentityResolver.TryResolve(principal, out identity) &&
        AuthenticatedBranchRequestIdentityResolver.TryGetProvisionedDeviceRole(principal, out var role) && role == "PcPos";
    private static bool Unavailable(Exception error) => error is SqliteException or JsonException or InvalidDataException or
        InvalidOperationException or IOException or FormatException or OverflowException;
}

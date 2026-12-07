using System.Security.Claims;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.Sqlite;
using Pos.Application.Security;
using Pos.Application.TableSessions;
using Pos.Branch.Api.Security;
using Pos.Branch.Api.Synchronization;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Contracts.Ordering;

namespace Pos.Branch.Api.Ordering;

public static class DraftPriceEndpoints
{
    // Optional grant references are a PC-only extension of the shared submission contract.
    public sealed class SubmissionFilter : IEndpointFilter
    {
        public ValueTask<object?> InvokeAsync(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
        {
            var request = context.Arguments.OfType<BranchSubmitOrderRequest>().SingleOrDefault();
            if (request?.Lines?.Any(line => line?.PriceAuthorizationId is not null) == true &&
                (!AuthenticatedBranchRequestIdentityResolver.TryGetProvisionedDeviceRole(context.HttpContext.User, out var role) || role != "PcPos"))
                return ValueTask.FromResult<object?>(TypedResults.StatusCode(403));
            return next(context);
        }
    }

    [JsonConverter(typeof(RequestConverter))]
    public sealed record Request(BranchDraftPriceCommand Command, string Pin)
    { public override string ToString() => nameof(Request); }
    public sealed class RequestConverter : JsonConverter<Request>
    {
        public override Request Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
        {
            try
            {
                using var document = JsonDocument.ParseValue(ref reader); var root = document.RootElement;
                static void Fields(JsonElement value, string[] expected)
                {
                    if (value.ValueKind != JsonValueKind.Object) throw new JsonException("Invalid price override request.");
                    var seen = new HashSet<string>(StringComparer.Ordinal);
                    if (value.EnumerateObject().Any(property => !expected.Contains(property.Name, StringComparer.Ordinal) || !seen.Add(property.Name)) || seen.Count != expected.Length) throw new JsonException("Invalid price override request.");
                }
                Fields(root, ["command", "pin"]); var command = root.GetProperty("command");
                Fields(command, ["schemaVersion", "commandRequestId", "tableSessionId", "expectedVersion", "draftLineId", "sellableItemId", "previousAuthorizationId", "newUnitPrice", "reason"]);
                string? NullableText(string name) => command.GetProperty(name).ValueKind == JsonValueKind.Null ? null : command.GetProperty(name).GetString();
                return new(new(command.GetProperty("schemaVersion").GetInt32(), command.GetProperty("commandRequestId").GetString()!, command.GetProperty("tableSessionId").GetString()!,
                    command.GetProperty("expectedVersion").GetInt64(), command.GetProperty("draftLineId").GetString()!, command.GetProperty("sellableItemId").GetString()!, NullableText("previousAuthorizationId"), command.GetProperty("newUnitPrice").GetDecimal(), NullableText("reason")), root.GetProperty("pin").GetString()!);
            }
            catch (Exception error) when (error is InvalidOperationException or KeyNotFoundException or FormatException or OverflowException)
            { throw new JsonException("Invalid price override request.", error); }
        }
        public override void Write(Utf8JsonWriter writer, Request value, JsonSerializerOptions options)
        { writer.WriteStartObject(); writer.WritePropertyName("command"); JsonSerializer.Serialize(writer, value.Command, options); writer.WriteString("pin", value.Pin); writer.WriteEndObject(); }
    }
    // Structural HTTP validation is separate from fresh command authorization.
    public sealed class RequestFilter : IEndpointFilter
    {
        public ValueTask<object?> InvokeAsync(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
        {
            if (!AuthenticatedBranchRequestIdentityResolver.TryResolve(context.HttpContext.User, out _)) return ValueTask.FromResult<object?>(TypedResults.Unauthorized());
            var request = context.Arguments.OfType<Request>().SingleOrDefault();
            try
            {
                if (request is null || context.HttpContext.Request.Query.Count != 0 || string.IsNullOrEmpty(request.Pin) || request.Pin.Length > 128) throw new ArgumentException();
                DraftPriceRules.Validate(request.Command);
            }
            catch (ArgumentException) { return ValueTask.FromResult<object?>(Error(400, "InvalidDraftPriceRequest")); }
            return next(context);
        }
    }
    public static async Task<IResult> Apply(ClaimsPrincipal principal, Request request, HttpContext context, BranchOrderingRuntime runtime,
        [FromServices] BranchEmployeePinAuthenticationService pins, CancellationToken token, [FromServices] BranchEmployeePermissionCache? permissions = null)
    {
        if (!AuthenticatedBranchRequestIdentityResolver.TryResolve(principal, out var identity)) return TypedResults.Unauthorized();
        if (!AuthenticatedBranchRequestIdentityResolver.TryGetProvisionedDeviceRole(principal, out var role) || role != "PcPos" || permissions is null || !permissions.IsForBranch(identity.BranchId)) return TypedResults.StatusCode(403);
        try
        {
            var approver = await pins.AuthenticateAsync(identity.BranchId, request.Pin.AsMemory(), token);
            if (approver is null || approver.BranchId != identity.BranchId) return TypedResults.Unauthorized();
            bool Authorized() => permissions.CanOverrideItemPrice(identity.BranchId, approver.EmployeeId);
            if (!Authorized()) return TypedResults.StatusCode(403);
            return TypedResults.Ok(await runtime.TableCommands.AuthorizeDraftPriceAsync(identity.BranchId, identity.DeviceId, identity.EmployeeId, approver.EmployeeId, request.Command, runtime.Time.GetUtcNow(), Authorized, token));
        }
        catch (UnauthorizedAccessException) { return TypedResults.StatusCode(403); }
        catch (PriceOverrideStateException error) { return Error(409, error.Code); }
        catch (BranchCommandRequestIdConflictException) { return Error(409, "RequestIdConflict"); }
        catch (ArgumentException) { return Error(400, "InvalidDraftPriceRequest"); }
        catch (Exception error) when (Unavailable(error)) { return Error(503, "DraftPriceUnavailable"); }
    }
    public static async Task<IResult> Read(ClaimsPrincipal principal, string commandRequestId, HttpContext context, BranchOrderingRuntime runtime, CancellationToken token)
    {
        if (!AuthenticatedBranchRequestIdentityResolver.TryResolve(principal, out var identity)) return TypedResults.Unauthorized();
        if (!AuthenticatedBranchRequestIdentityResolver.TryGetProvisionedDeviceRole(principal, out var role) || role != "PcPos") return TypedResults.StatusCode(403);
        if (context.Request.Query.Count != 0 || !Guid.TryParseExact(commandRequestId, "D", out var id) || id.ToString("D") != commandRequestId) return Error(400, "InvalidDraftPriceRequest");
        try
        {
            var receipt = await runtime.TableCommands.ReadDraftPriceAsync(identity.BranchId, identity.DeviceId, identity.EmployeeId, commandRequestId, token);
            return receipt is null ? Error(404, "DraftPriceNotFound") : TypedResults.Ok(receipt);
        }
        catch (Exception error) when (Unavailable(error) || error is ArgumentException) { return Error(503, "DraftPriceUnavailable"); }
    }
    public static async Task<IResult> Head(ClaimsPrincipal principal, string tableSessionId, string draftLineId, HttpContext context, BranchOrderingRuntime runtime, CancellationToken token)
    {
        if (!AuthenticatedBranchRequestIdentityResolver.TryResolve(principal, out var identity)) return TypedResults.Unauthorized();
        if (!AuthenticatedBranchRequestIdentityResolver.TryGetProvisionedDeviceRole(principal, out var role) || role != "PcPos") return TypedResults.StatusCode(403);
        if (context.Request.Query.Count != 0 || !DraftPriceRules.CommandId(draftLineId) || string.IsNullOrWhiteSpace(tableSessionId) || tableSessionId.Length > 128 || tableSessionId != tableSessionId.Trim() || tableSessionId.Any(char.IsControl)) return Error(400, "InvalidDraftPriceRequest");
        try
        {
            var head = await runtime.TableCommands.ReadDraftPriceHeadAsync(identity.BranchId, identity.DeviceId, identity.EmployeeId, tableSessionId, draftLineId, runtime.Time.GetUtcNow(), token);
            return head is null ? Error(404, "DraftPriceHeadNotFound") : TypedResults.Ok(head);
        }
        catch (Exception error) when (Unavailable(error) || error is ArgumentException) { return Error(503, "DraftPriceUnavailable"); }
    }
    private static bool Unavailable(Exception error) => error is SqliteException or IOException or InvalidDataException or JsonException or InvalidOperationException or FormatException or OverflowException or CryptographicException or KeyNotFoundException;
    private static IResult Error(int status, string code) => TypedResults.Json(new BranchOrderingError(1, code), statusCode: status);
}

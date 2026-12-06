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

public static class DiscountEndpoints
{
    [JsonConverter(typeof(RequestConverter))]
    public sealed record Request(BranchDiscountCommand Command, string Pin)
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
                    if (value.ValueKind != JsonValueKind.Object) throw new JsonException("Invalid discount request.");
                    var seen = new HashSet<string>(StringComparer.Ordinal);
                    if (value.EnumerateObject().Any(property => !expected.Contains(property.Name, StringComparer.Ordinal) || !seen.Add(property.Name)) || seen.Count != expected.Length) throw new JsonException("Invalid discount request.");
                }
                Fields(root, ["command", "pin"]); var command = root.GetProperty("command");
                Fields(command, ["schemaVersion", "commandRequestId", "tableSessionId", "expectedVersion", "orderLineId", "discountKind", "requestedValue"]);
                string? NullableText(string name) => command.GetProperty(name).ValueKind == JsonValueKind.Null ? null : command.GetProperty(name).GetString();
                return new(new(command.GetProperty("schemaVersion").GetInt32(), command.GetProperty("commandRequestId").GetString()!, command.GetProperty("tableSessionId").GetString()!,
                    command.GetProperty("expectedVersion").GetInt64(), NullableText("orderLineId"), NullableText("discountKind"), command.GetProperty("requestedValue").ValueKind == JsonValueKind.Null ? null : command.GetProperty("requestedValue").GetDecimal()), root.GetProperty("pin").GetString()!);
            }
            catch (Exception error) when (error is InvalidOperationException or KeyNotFoundException or FormatException or OverflowException)
            { throw new JsonException("Invalid discount request.", error); }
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
                DiscountCommandRules.Validate(request.Command);
            }
            catch (ArgumentException) { return ValueTask.FromResult<object?>(Error(400, "InvalidDiscountRequest")); }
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
            bool Authorized() => permissions.CanApplyDiscount(identity.BranchId, approver.EmployeeId);
            if (!Authorized()) return TypedResults.StatusCode(403);
            return TypedResults.Ok(await runtime.TableCommands.ApplyDiscountAsync(identity.BranchId, identity.DeviceId, identity.EmployeeId, approver.EmployeeId, request.Command, runtime.Time.GetUtcNow(), Authorized, token));
        }
        catch (UnauthorizedAccessException) { return TypedResults.StatusCode(403); }
        catch (DiscountStateException error) { return Error(409, error.Code); }
        catch (BranchCommandRequestIdConflictException) { return Error(409, "RequestIdConflict"); }
        catch (ArgumentException) { return Error(400, "InvalidDiscountRequest"); }
        catch (Exception error) when (Unavailable(error)) { return Error(503, "DiscountUnavailable"); }
    }
    public static async Task<IResult> Read(ClaimsPrincipal principal, string commandRequestId, HttpContext context, BranchOrderingRuntime runtime, CancellationToken token)
    {
        if (!AuthenticatedBranchRequestIdentityResolver.TryResolve(principal, out var identity)) return TypedResults.Unauthorized();
        if (!AuthenticatedBranchRequestIdentityResolver.TryGetProvisionedDeviceRole(principal, out var role) || role != "PcPos") return TypedResults.StatusCode(403);
        if (context.Request.Query.Count != 0 || !Guid.TryParseExact(commandRequestId, "D", out var id) || id.ToString("D") != commandRequestId) return Error(400, "InvalidDiscountRequest");
        try
        {
            var receipt = await runtime.TableCommands.ReadDiscountAsync(identity.BranchId, identity.DeviceId, identity.EmployeeId, commandRequestId, token);
            return receipt is null ? Error(404, "DiscountNotFound") : TypedResults.Ok(receipt);
        }
        catch (Exception error) when (Unavailable(error) || error is ArgumentException) { return Error(503, "DiscountUnavailable"); }
    }
    private static bool Unavailable(Exception error) => error is SqliteException or IOException or InvalidDataException or JsonException or InvalidOperationException or FormatException or OverflowException or CryptographicException or KeyNotFoundException;
    private static IResult Error(int status, string code) => TypedResults.Json(new BranchOrderingError(1, code), statusCode: status);
}

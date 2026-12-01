using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.Data.Sqlite;
using Pos.Branch.Api.Security;

namespace Pos.Branch.Api.Ordering;

public static class ManualDrawerAuditRequestDeliveryEndpoints
{
    public static async Task<IResult> ReadAsync(ClaimsPrincipal principal, string commandRequestId,
        BranchOrderingRuntime runtime, HttpContext context, CancellationToken token)
    {
        context.Response.Headers.CacheControl = "no-store";
        if (!AuthenticatedBranchRequestIdentityResolver.TryResolve(principal, out var identity) ||
            !AuthenticatedBranchRequestIdentityResolver.TryGetProvisionedDeviceRole(principal, out var role) || role != "PcPos")
        { return TypedResults.StatusCode(403); }
        if (commandRequestId.Length != 36 || !Guid.TryParseExact(commandRequestId, "D", out var requestId) || context.Request.Query.Count != 0 ||
            context.Request.ContentLength is > 0 || context.Features.Get<IHttpRequestBodyDetectionFeature>()?.CanHaveBody == true)
        { return InvalidQuery(); }
        try
        {
            var detail = await runtime.TableCommands.ReadManualDrawerAuditRequestDeliveryAsync(identity.BranchId,
                identity.EmployeeId, identity.DeviceId, requestId.ToString("D"), runtime.Time.GetUtcNow(), token);
            return detail is null ? TypedResults.NotFound(new { error = "ManualDrawerAuditRequestNotFound" }) : TypedResults.Ok(detail);
        }
        catch (Exception error) when (error is SqliteException or JsonException or InvalidDataException or
            InvalidOperationException or IOException or FormatException or OverflowException or ArgumentException)
        { return TypedResults.StatusCode(503); }
    }
    private static IResult InvalidQuery() => TypedResults.BadRequest(new { error = "InvalidManualDrawerAuditRequestQuery" });
}

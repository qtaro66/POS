using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.Data.Sqlite;
using Pos.Branch.Api.Security;

namespace Pos.Branch.Api.Ordering;

public static class ManualDrawerReadinessEndpoints
{
    public static async Task<IResult> ReadAsync(ClaimsPrincipal principal, BranchOrderingRuntime runtime,
        HttpContext context, CancellationToken token)
    {
        context.Response.Headers.CacheControl = "no-store";
        if (!AuthenticatedBranchRequestIdentityResolver.TryResolve(principal, out var identity) ||
            !AuthenticatedBranchRequestIdentityResolver.TryGetProvisionedDeviceRole(principal, out var role) || role != "PcPos")
        { return TypedResults.StatusCode(403); }
        if (context.Request.Query.Count != 0 || context.Request.ContentLength is > 0 ||
            context.Features.Get<IHttpRequestBodyDetectionFeature>()?.CanHaveBody == true)
        { return TypedResults.BadRequest(new { error = "InvalidManualDrawerReadinessQuery" }); }
        try { return TypedResults.Ok(await runtime.TableCommands.ReadManualDrawerReadinessAsync(identity.BranchId, runtime.Time.GetUtcNow(), token)); }
        catch (Exception error) when (error is SqliteException or InvalidDataException or JsonException or InvalidOperationException or ArgumentException or IOException or FormatException or OverflowException)
        { return TypedResults.StatusCode(503); }
    }
}

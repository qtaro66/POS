using System.Security.Claims;
using Microsoft.AspNetCore.Http.Features;

namespace Pos.Branch.Api.Ordering;

public static partial class CashHistoryEndpoints
{
    public static async Task<IResult> HomeOperationalTotalsAsync(ClaimsPrincipal principal, BranchOrderingRuntime runtime,
        HttpContext context, CancellationToken token)
    {
        context.Response.Headers.CacheControl = "no-store";
        if (!TryIdentity(principal, out var identity)) return TypedResults.StatusCode(403);
        if (context.Request.Query.Count != 0 || context.Request.ContentLength is > 0 || context.Request.Headers.ContainsKey("Transfer-Encoding") || context.Features.Get<IHttpRequestBodyDetectionFeature>()?.CanHaveBody == true)
            return TypedResults.BadRequest(new { error = "InvalidHomeOperationalTotalsQuery" });
        try { return TypedResults.Ok(await runtime.TableCommands.ReadHomeOperationalTotalsAsync(identity!.BranchId, runtime.Time.GetUtcNow(), token)); }
        catch (Exception error) when (Unavailable(error) || error is KeyNotFoundException or ArgumentException) { return TypedResults.StatusCode(503); }
    }
    public static async Task<IResult> HomeCashSummaryAsync(ClaimsPrincipal principal, BranchOrderingRuntime runtime,
        HttpContext context, CancellationToken token)
    {
        context.Response.Headers.CacheControl = "no-store";
        if (!TryIdentity(principal, out var identity)) return TypedResults.StatusCode(403);
        if (context.Request.Query.Count != 0 || context.Request.ContentLength is > 0 || context.Request.Headers.ContainsKey("Transfer-Encoding") || context.Features.Get<IHttpRequestBodyDetectionFeature>()?.CanHaveBody == true)
            return TypedResults.BadRequest(new { error = "InvalidHomeCashSummaryQuery" });
        try { return TypedResults.Ok(await runtime.TableCommands.ReadHomeCashSummaryAsync(identity!.BranchId, runtime.Time.GetUtcNow(), token)); }
        catch (Exception error) when (Unavailable(error)) { return TypedResults.StatusCode(503); }
    }
}

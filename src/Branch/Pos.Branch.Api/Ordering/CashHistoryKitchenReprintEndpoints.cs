using System.Security.Claims;
using Microsoft.AspNetCore.Http.Features;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Api.Ordering;

public static partial class CashHistoryEndpoints
{
    public static async Task<IResult> KitchenReprintAttemptsAsync(ClaimsPrincipal principal, string requestId, string snapshotId,
        string commandRequestId, BranchOrderingRuntime runtime, HttpContext context, CancellationToken token)
    {
        context.Response.Headers.CacheControl = "no-store";
        if (!TryIdentity(principal, out var identity)) { return TypedResults.StatusCode(403); }
        if (!Identifier(requestId) || !ProductionSnapshotIdentifier(snapshotId) ||
            !Guid.TryParseExact(commandRequestId, "D", out var command) || command.ToString("D") != commandRequestId)
        { return TypedResults.BadRequest(new { error = "InvalidCashHistoryIdentity" }); }
        KitchenReprintHistoryQuery query;
        try { query = ReadKitchenReprintHistoryQuery(context); }
        catch (ArgumentException) { return TypedResults.BadRequest(new { error = "InvalidKitchenReprintHistoryQuery" }); }
        try
        {
            var page = await runtime.TableCommands.ReadKitchenReprintHistoryAttemptsAsync(identity!.BranchId, requestId,
                snapshotId, commandRequestId, runtime.Time.GetUtcNow(), query, token);
            return page is null ? TypedResults.NotFound(new { error = "CashHistoryNotFound" }) : TypedResults.Ok(page);
        }
        catch (KitchenReprintHistoryNotFoundException) { return TypedResults.NotFound(new { error = "KitchenReprintHistoryNotFound" }); }
        catch (KeyNotFoundException) { return TypedResults.NotFound(new { error = "CashHistoryProductionSnapshotNotFound" }); }
        catch (ArgumentException) { return TypedResults.BadRequest(new { error = "InvalidKitchenReprintHistoryQuery" }); }
        catch (Exception error) when (Unavailable(error)) { return TypedResults.StatusCode(503); }
    }

    public static async Task<IResult> KitchenReprintsAsync(ClaimsPrincipal principal, string requestId, string snapshotId,
        BranchOrderingRuntime runtime, HttpContext context, CancellationToken token)
    {
        context.Response.Headers.CacheControl = "no-store";
        if (!TryIdentity(principal, out var identity)) { return TypedResults.StatusCode(403); }
        if (!Identifier(requestId) || !ProductionSnapshotIdentifier(snapshotId))
        { return TypedResults.BadRequest(new { error = "InvalidCashHistoryIdentity" }); }
        KitchenReprintHistoryQuery query;
        try { query = ReadKitchenReprintHistoryQuery(context); }
        catch (ArgumentException) { return TypedResults.BadRequest(new { error = "InvalidKitchenReprintHistoryQuery" }); }
        try
        {
            var page = await runtime.TableCommands.ReadKitchenReprintHistoryAsync(identity!.BranchId, requestId,
                snapshotId, runtime.Time.GetUtcNow(), query, token);
            return page is null ? TypedResults.NotFound(new { error = "CashHistoryNotFound" }) : TypedResults.Ok(page);
        }
        catch (KeyNotFoundException) { return TypedResults.NotFound(new { error = "CashHistoryProductionSnapshotNotFound" }); }
        catch (ArgumentException) { return TypedResults.BadRequest(new { error = "InvalidKitchenReprintHistoryQuery" }); }
        catch (Exception error) when (Unavailable(error)) { return TypedResults.StatusCode(503); }
    }

    private static KitchenReprintHistoryQuery ReadKitchenReprintHistoryQuery(HttpContext context)
    {
        if (context.Request.ContentLength is > 0 || context.Features.Get<IHttpRequestBodyDetectionFeature>()?.CanHaveBody == true)
        { throw new ArgumentException("History reads do not accept a request body."); }
        var parsed = ReadPrintQuery(context.Request.Query);
        return new(parsed.Limit, parsed.Cursor);
    }
}

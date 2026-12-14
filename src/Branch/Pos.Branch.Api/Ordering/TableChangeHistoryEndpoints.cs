using System.Globalization;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Pos.Branch.Api.Security;

namespace Pos.Branch.Api.Ordering;

public static class TableChangeHistoryEndpoints
{
    public static Task<IResult> Cash(ClaimsPrincipal principal, string requestId, BranchOrderingRuntime runtime, HttpContext context, CancellationToken token) =>
        Read(principal, requestId, "CashSale", runtime, context, token);
    public static Task<IResult> Cancelled(ClaimsPrincipal principal, string commandRequestId, BranchOrderingRuntime runtime, HttpContext context, CancellationToken token) =>
        Read(principal, commandRequestId, "CancelledBill", runtime, context, token);
    private static async Task<IResult> Read(ClaimsPrincipal principal, string id, string kind, BranchOrderingRuntime runtime, HttpContext context, CancellationToken token)
    {
        context.Response.Headers.CacheControl = "no-store";
        if (!AuthenticatedBranchRequestIdentityResolver.TryResolve(principal, out var identity)) return TypedResults.StatusCode(kind == "CancelledBill" ? 401 : 403);
        if (!AuthenticatedBranchRequestIdentityResolver.TryGetProvisionedDeviceRole(principal, out var role) || role != "PcPos") return TypedResults.StatusCode(403);
        IResult Error(int status, string code) => Results.Json(new { schemaVersion = 1, errorCode = code }, statusCode: status);
        try
        {
            var values = context.Request.Query;
            if (values.Any(p => p.Key is not ("limit" or "cursor") || p.Value.Count != 1 || string.IsNullOrEmpty(p.Value[0]))) throw new ArgumentException();
            var limit = 10;
            if (values.TryGetValue("limit", out var text) && !int.TryParse(text[0], NumberStyles.None, CultureInfo.InvariantCulture, out limit)) throw new ArgumentException();
            var page = await runtime.TableCommands.ReadTableChangeHistoryAsync(identity.BranchId, kind, id, runtime.Time.GetUtcNow(), limit, values.TryGetValue("cursor", out var cursor) ? cursor[0] : null, token);
            return page is null ? Error(404, "TableChangeHistoryNotFound") : TypedResults.Ok(page);
        }
        catch (ArgumentException) { return Error(400, "InvalidTableChangeHistoryQuery"); }
        catch (Exception error) when (error is SqliteException or IOException or InvalidDataException or JsonException or InvalidOperationException or KeyNotFoundException or OverflowException or FormatException)
        { return Error(503, "TableChangeHistoryUnavailable"); }
    }
}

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
    public static Task<IResult> CashPrint(ClaimsPrincipal principal, string requestId, string changeRequestId, BranchOrderingRuntime runtime, HttpContext context, CancellationToken token) =>
        Print(principal, requestId, "CashSale", changeRequestId, null, runtime, context, token);
    public static Task<IResult> CancelledPrint(ClaimsPrincipal principal, string commandRequestId, string changeRequestId, BranchOrderingRuntime runtime, HttpContext context, CancellationToken token) =>
        Print(principal, commandRequestId, "CancelledBill", changeRequestId, null, runtime, context, token);
    public static Task<IResult> CashAttempts(ClaimsPrincipal principal, string requestId, string changeRequestId, string printJobId, BranchOrderingRuntime runtime, HttpContext context, CancellationToken token) =>
        Print(principal, requestId, "CashSale", changeRequestId, printJobId, runtime, context, token);
    public static Task<IResult> CancelledAttempts(ClaimsPrincipal principal, string commandRequestId, string changeRequestId, string printJobId, BranchOrderingRuntime runtime, HttpContext context, CancellationToken token) =>
        Print(principal, commandRequestId, "CancelledBill", changeRequestId, printJobId, runtime, context, token);
    public static Task<IResult> CashCopies(ClaimsPrincipal principal, string requestId, string changeRequestId, string printJobId, BranchOrderingRuntime runtime, HttpContext context, CancellationToken token) =>
        Copies(principal, requestId, "CashSale", changeRequestId, printJobId, null, runtime, context, token);
    public static Task<IResult> CancelledCopies(ClaimsPrincipal principal, string commandRequestId, string changeRequestId, string printJobId, BranchOrderingRuntime runtime, HttpContext context, CancellationToken token) =>
        Copies(principal, commandRequestId, "CancelledBill", changeRequestId, printJobId, null, runtime, context, token);
    public static Task<IResult> CashCopyAttempts(ClaimsPrincipal principal, string requestId, string changeRequestId, string printJobId, string copyPrintJobId, BranchOrderingRuntime runtime, HttpContext context, CancellationToken token) =>
        Copies(principal, requestId, "CashSale", changeRequestId, printJobId, copyPrintJobId, runtime, context, token);
    public static Task<IResult> CancelledCopyAttempts(ClaimsPrincipal principal, string commandRequestId, string changeRequestId, string printJobId, string copyPrintJobId, BranchOrderingRuntime runtime, HttpContext context, CancellationToken token) =>
        Copies(principal, commandRequestId, "CancelledBill", changeRequestId, printJobId, copyPrintJobId, runtime, context, token);
    private static async Task<IResult> Copies(ClaimsPrincipal principal, string id, string kind, string change, string job, string? copy, BranchOrderingRuntime runtime, HttpContext context, CancellationToken token)
    {
        context.Response.Headers.CacheControl = "no-store";
        if (!AuthenticatedBranchRequestIdentityResolver.TryResolve(principal, out var identity)) return TypedResults.StatusCode(kind == "CancelledBill" ? 401 : 403);
        if (!AuthenticatedBranchRequestIdentityResolver.TryGetProvisionedDeviceRole(principal, out var role) || role != "PcPos") return TypedResults.StatusCode(403);
        IResult Error(int status, string code) => Results.Json(new { schemaVersion = 1, errorCode = code }, statusCode: status);
        try
        {
            var values = context.Request.Query;
            if (values.Any(p => p.Key is not ("limit" or "cursor") || p.Value.Count != 1 || string.IsNullOrEmpty(p.Value[0]))) throw new ArgumentException();
            var limit = 20;
            if (values.TryGetValue("limit", out var text) && !int.TryParse(text[0], NumberStyles.None, CultureInfo.InvariantCulture, out limit)) throw new ArgumentException();
            var cursor = values.TryGetValue("cursor", out var raw) ? raw[0] : null;
            if (copy is null)
            {
                var page = await runtime.TableCommands.ReadTableChangeCopiesAsync(identity.BranchId, kind, id, change, job, runtime.Time.GetUtcNow(), limit, cursor, token);
                return page is null ? Error(404, "TableChangeCopyNotFound") : TypedResults.Ok(page);
            }
            var attempts = await runtime.TableCommands.ReadTableChangeCopyAttemptsAsync(identity.BranchId, kind, id, change, job, copy, runtime.Time.GetUtcNow(), limit, cursor, token);
            return attempts is null ? Error(404, "TableChangeCopyNotFound") : TypedResults.Ok(attempts);
        }
        catch (ArgumentException) { return Error(400, "InvalidTableChangeCopyQuery"); }
        catch (Exception error) when (error is SqliteException or IOException or InvalidDataException or JsonException or InvalidOperationException or KeyNotFoundException or OverflowException or FormatException)
        { return Error(503, "TableChangeCopyUnavailable"); }
    }
    private static async Task<IResult> Print(ClaimsPrincipal principal, string id, string kind, string change, string? job, BranchOrderingRuntime runtime, HttpContext context, CancellationToken token)
    {
        context.Response.Headers.CacheControl = "no-store";
        if (!AuthenticatedBranchRequestIdentityResolver.TryResolve(principal, out var identity)) return TypedResults.StatusCode(kind == "CancelledBill" ? 401 : 403);
        if (!AuthenticatedBranchRequestIdentityResolver.TryGetProvisionedDeviceRole(principal, out var role) || role != "PcPos") return TypedResults.StatusCode(403);
        IResult Error(int status, string code) => Results.Json(new { schemaVersion = 1, errorCode = code }, statusCode: status);
        try
        {
            var values = context.Request.Query;
            if (values.Any(p => job is null || p.Key is not ("limit" or "cursor") || p.Value.Count != 1 || string.IsNullOrEmpty(p.Value[0]))) throw new ArgumentException();
            var limit = 20;
            if (values.TryGetValue("limit", out var text) && !int.TryParse(text[0], NumberStyles.None, CultureInfo.InvariantCulture, out limit)) throw new ArgumentException();
            if (job is null)
            {
                var proof = await runtime.TableCommands.ReadTableChangePrintAsync(identity.BranchId, kind, id, change, runtime.Time.GetUtcNow(), token);
                return proof is null ? Error(404, "TableChangePrintNotFound") : TypedResults.Ok(proof);
            }
            var page = await runtime.TableCommands.ReadTableChangePrintAttemptsAsync(identity.BranchId, kind, id, change, job, runtime.Time.GetUtcNow(), limit, values.TryGetValue("cursor", out var cursor) ? cursor[0] : null, token);
            return page is null ? Error(404, "TableChangePrintNotFound") : TypedResults.Ok(page);
        }
        catch (ArgumentException) { return Error(400, "InvalidTableChangePrintQuery"); }
        catch (Exception error) when (error is SqliteException or IOException or InvalidDataException or JsonException or InvalidOperationException or KeyNotFoundException or OverflowException or FormatException)
        { return Error(503, "TableChangePrintUnavailable"); }
    }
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

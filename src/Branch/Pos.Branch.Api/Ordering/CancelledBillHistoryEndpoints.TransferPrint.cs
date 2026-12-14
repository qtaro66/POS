using System.Globalization;
using System.Security.Claims;
using Pos.Branch.Api.Security;

namespace Pos.Branch.Api.Ordering;

public static partial class CancelledBillHistoryEndpoints
{
    public static async Task<IResult> TransferPrint(ClaimsPrincipal principal, string commandRequestId, string transferRequestId, BranchOrderingRuntime runtime, HttpContext context, CancellationToken token)
    {
        context.Response.Headers.CacheControl = "no-store";
        if (!AuthenticatedBranchRequestIdentityResolver.TryResolve(principal, out var identity)) return TypedResults.Unauthorized();
        if (!AuthenticatedBranchRequestIdentityResolver.TryGetProvisionedDeviceRole(principal, out var role) || role != "PcPos") return TypedResults.StatusCode(403);
        try
        {
            if (context.Request.Query.Count != 0) throw new ArgumentException();
            var result = await runtime.TableCommands.ReadCancelledTransferPrintAsync(identity.BranchId, commandRequestId, transferRequestId, runtime.Time.GetUtcNow(), token);
            return result is null ? Error(404, "CancelledTransferHistoryNotFound") : TypedResults.Ok(result);
        }
        catch (ArgumentException) { return Error(400, "InvalidCancelledTransferHistoryQuery"); }
        catch (Exception error) when (Unavailable(error)) { return Error(503, "CancelledTransferHistoryUnavailable"); }
    }
    public static async Task<IResult> TransferAttempts(ClaimsPrincipal principal, string commandRequestId, string transferRequestId, string printJobId, BranchOrderingRuntime runtime, HttpContext context, CancellationToken token)
    {
        context.Response.Headers.CacheControl = "no-store";
        if (!AuthenticatedBranchRequestIdentityResolver.TryResolve(principal, out var identity)) return TypedResults.Unauthorized();
        if (!AuthenticatedBranchRequestIdentityResolver.TryGetProvisionedDeviceRole(principal, out var role) || role != "PcPos") return TypedResults.StatusCode(403);
        try
        {
            var values = context.Request.Query;
            if (values.Any(pair => pair.Key is not ("limit" or "cursor") || pair.Value.Count != 1 || string.IsNullOrEmpty(pair.Value[0]))) throw new ArgumentException();
            string? Read(string key) => values.TryGetValue(key, out var value) ? value[0] : null;
            var limit = 20; if (Read("limit") is string text && !int.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out limit)) throw new ArgumentException();
            var result = await runtime.TableCommands.ReadCancelledTransferPrintAttemptsAsync(identity.BranchId, commandRequestId, transferRequestId, printJobId, runtime.Time.GetUtcNow(), limit, Read("cursor"), token);
            return result is null ? Error(404, "CancelledTransferHistoryNotFound") : TypedResults.Ok(result);
        }
        catch (ArgumentException) { return Error(400, "InvalidCancelledTransferHistoryQuery"); }
        catch (Exception error) when (Unavailable(error)) { return Error(503, "CancelledTransferHistoryUnavailable"); }
    }
    public static async Task<IResult> TransferCopies(ClaimsPrincipal principal, string commandRequestId, string transferRequestId, string printJobId, BranchOrderingRuntime runtime, HttpContext context, CancellationToken token)
    {
        context.Response.Headers.CacheControl = "no-store";
        if (!AuthenticatedBranchRequestIdentityResolver.TryResolve(principal, out var identity)) return TypedResults.Unauthorized();
        if (!AuthenticatedBranchRequestIdentityResolver.TryGetProvisionedDeviceRole(principal, out var role) || role != "PcPos") return TypedResults.StatusCode(403);
        try
        {
            var values = context.Request.Query;
            if (values.Any(pair => pair.Key is not ("limit" or "cursor") || pair.Value.Count != 1 || string.IsNullOrEmpty(pair.Value[0]))) throw new ArgumentException();
            string? Read(string key) => values.TryGetValue(key, out var value) ? value[0] : null;
            var limit = 20; if (Read("limit") is string text && !int.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out limit)) throw new ArgumentException();
            var result = await runtime.TableCommands.ReadCancelledTransferCopiesAsync(identity.BranchId, commandRequestId, transferRequestId, printJobId, runtime.Time.GetUtcNow(), limit, Read("cursor"), token);
            return result is null ? Error(404, "CancelledTransferHistoryNotFound") : TypedResults.Ok(result);
        }
        catch (ArgumentException) { return Error(400, "InvalidCancelledTransferHistoryQuery"); }
        catch (Exception error) when (Unavailable(error)) { return Error(503, "CancelledTransferHistoryUnavailable"); }
    }
    public static async Task<IResult> TransferCopyAttempts(ClaimsPrincipal principal, string commandRequestId, string transferRequestId, string printJobId, string copyPrintJobId, BranchOrderingRuntime runtime, HttpContext context, CancellationToken token)
    {
        context.Response.Headers.CacheControl = "no-store";
        if (!AuthenticatedBranchRequestIdentityResolver.TryResolve(principal, out var identity)) return TypedResults.Unauthorized();
        if (!AuthenticatedBranchRequestIdentityResolver.TryGetProvisionedDeviceRole(principal, out var role) || role != "PcPos") return TypedResults.StatusCode(403);
        try
        {
            var values = context.Request.Query;
            if (values.Any(pair => pair.Key is not ("limit" or "cursor") || pair.Value.Count != 1 || string.IsNullOrEmpty(pair.Value[0]))) throw new ArgumentException();
            string? Read(string key) => values.TryGetValue(key, out var value) ? value[0] : null;
            var limit = 20; if (Read("limit") is string text && !int.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out limit)) throw new ArgumentException();
            var result = await runtime.TableCommands.ReadCancelledTransferCopyAttemptsAsync(identity.BranchId, commandRequestId, transferRequestId, printJobId, copyPrintJobId, runtime.Time.GetUtcNow(), limit, Read("cursor"), token);
            return result is null ? Error(404, "CancelledTransferHistoryNotFound") : TypedResults.Ok(result);
        }
        catch (ArgumentException) { return Error(400, "InvalidCancelledTransferHistoryQuery"); }
        catch (Exception error) when (Unavailable(error)) { return Error(503, "CancelledTransferHistoryUnavailable"); }
    }
}

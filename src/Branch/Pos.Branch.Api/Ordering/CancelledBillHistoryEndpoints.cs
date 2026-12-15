using System.Globalization;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Pos.Branch.Api.Security;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Contracts.Ordering;

namespace Pos.Branch.Api.Ordering;

public static partial class CancelledBillHistoryEndpoints
{
    public static async Task<IResult> DraftPrices(ClaimsPrincipal principal, string commandRequestId, BranchOrderingRuntime runtime, HttpContext context, CancellationToken token)
    {
        if (!AuthenticatedBranchRequestIdentityResolver.TryResolve(principal, out var identity)) return TypedResults.Unauthorized();
        if (!AuthenticatedBranchRequestIdentityResolver.TryGetProvisionedDeviceRole(principal, out var role) || role != "PcPos") return TypedResults.StatusCode(403);
        try
        {
            var values = context.Request.Query;
            if (values.Any(pair => pair.Key is not ("limit" or "cursor") || pair.Value.Count != 1 || string.IsNullOrEmpty(pair.Value[0]))) throw new ArgumentException();
            string? Read(string key) => values.TryGetValue(key, out var value) ? value[0] : null;
            var limit = 10; if (Read("limit") is string text && !int.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out limit)) throw new ArgumentException();
            var page = await runtime.TableCommands.ReadCancelledBillDraftPricesAsync(identity.BranchId, commandRequestId, runtime.Time.GetUtcNow(), limit, Read("cursor"), token);
            return page is null ? Error(404, "CancelledBillHistoryNotFound") : TypedResults.Ok(page);
        }
        catch (ArgumentException) { return Error(400, "InvalidCancelledBillHistoryQuery"); }
        catch (Exception error) when (Unavailable(error)) { return Error(503, "CancelledBillHistoryUnavailable"); }
    }
    public static async Task<IResult> Adjustments(ClaimsPrincipal principal, string commandRequestId, BranchOrderingRuntime runtime, HttpContext context, CancellationToken token)
    {
        if (!AuthenticatedBranchRequestIdentityResolver.TryResolve(principal, out var identity)) return TypedResults.Unauthorized();
        if (!AuthenticatedBranchRequestIdentityResolver.TryGetProvisionedDeviceRole(principal, out var role) || role != "PcPos") return TypedResults.StatusCode(403);
        try
        {
            var values = context.Request.Query;
            if (values.Any(pair => pair.Key is not ("source" or "limit" or "cursor") || pair.Value.Count != 1 || string.IsNullOrEmpty(pair.Value[0]))) throw new ArgumentException();
            string? Read(string key) => values.TryGetValue(key, out var value) ? value[0] : null;
            var limit = 10; if (Read("limit") is string text && !int.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out limit)) throw new ArgumentException();
            var page = await runtime.TableCommands.ReadCancelledBillAdjustmentsAsync(identity.BranchId, commandRequestId, runtime.Time.GetUtcNow(), Read("source") ?? "Discount", limit, Read("cursor"), token);
            return page is null ? Error(404, "CancelledBillHistoryNotFound") : TypedResults.Ok(page);
        }
        catch (ArgumentException) { return Error(400, "InvalidCancelledBillHistoryQuery"); }
        catch (Exception error) when (Unavailable(error)) { return Error(503, "CancelledBillHistoryUnavailable"); }
    }
    public static async Task<IResult> Transfers(ClaimsPrincipal principal, string commandRequestId, BranchOrderingRuntime runtime, HttpContext context, CancellationToken token)
    {
        if (!AuthenticatedBranchRequestIdentityResolver.TryResolve(principal, out var identity)) return TypedResults.Unauthorized();
        if (!AuthenticatedBranchRequestIdentityResolver.TryGetProvisionedDeviceRole(principal, out var role) || role != "PcPos") return TypedResults.StatusCode(403);
        try
        {
            var values = context.Request.Query;
            if (values.Any(pair => pair.Key is not ("limit" or "cursor") || pair.Value.Count != 1 || string.IsNullOrEmpty(pair.Value[0]))) throw new ArgumentException();
            string? Read(string key) => values.TryGetValue(key, out var value) ? value[0] : null;
            var limit = 10; if (Read("limit") is string text && !int.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out limit)) throw new ArgumentException();
            var page = await runtime.TableCommands.ReadCancelledBillTransfersAsync(identity.BranchId, commandRequestId, runtime.Time.GetUtcNow(), limit, Read("cursor"), token);
            return page is null ? Error(404, "CancelledBillHistoryNotFound") : TypedResults.Ok(page);
        }
        catch (ArgumentException) { return Error(400, "InvalidCancelledBillHistoryQuery"); }
        catch (Exception error) when (Unavailable(error)) { return Error(503, "CancelledBillHistoryUnavailable"); }
    }
    public static async Task<IResult> PrintEvidence(ClaimsPrincipal principal, string commandRequestId, string snapshotId, BranchOrderingRuntime runtime, HttpContext context, CancellationToken token) =>
        await ReadPrint(principal, commandRequestId, snapshotId, null, runtime, context, token);
    public static async Task<IResult> PrintAttempts(ClaimsPrincipal principal, string commandRequestId, string snapshotId, string printJobId, BranchOrderingRuntime runtime, HttpContext context, CancellationToken token) =>
        await ReadPrint(principal, commandRequestId, snapshotId, printJobId, runtime, context, token);
    private static async Task<IResult> ReadPrint(ClaimsPrincipal principal, string commandRequestId, string snapshotId, string? printJobId, BranchOrderingRuntime runtime, HttpContext context, CancellationToken token)
    {
        if (!AuthenticatedBranchRequestIdentityResolver.TryResolve(principal, out var identity)) return TypedResults.Unauthorized();
        if (!AuthenticatedBranchRequestIdentityResolver.TryGetProvisionedDeviceRole(principal, out var role) || role != "PcPos") return TypedResults.StatusCode(403);
        try
        {
            var values = context.Request.Query;
            if (values.Any(pair => printJobId is null || pair.Key is not ("limit" or "cursor") || pair.Value.Count != 1 || string.IsNullOrEmpty(pair.Value[0]))) throw new ArgumentException();
            string? Read(string key) => values.TryGetValue(key, out var value) ? value[0] : null;
            if (printJobId is null)
            {
                var evidence = await runtime.TableCommands.ReadCancelledBillPrintAsync(identity.BranchId, commandRequestId, snapshotId, runtime.Time.GetUtcNow(), token);
                return evidence is null ? Error(404, "CancelledBillHistoryNotFound") : TypedResults.Ok(evidence);
            }
            var limit = 20; if (Read("limit") is string text && !int.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out limit)) throw new ArgumentException();
            var page = await runtime.TableCommands.ReadCancelledBillPrintAttemptsAsync(identity.BranchId, commandRequestId, snapshotId, printJobId, runtime.Time.GetUtcNow(), limit, Read("cursor"), token);
            return page is null ? Error(404, "CancelledBillHistoryNotFound") : TypedResults.Ok(page);
        }
        catch (CashHistoryPrintJobNotFoundException) { return Error(404, "CancelledBillHistoryNotFound"); }
        catch (ArgumentException) { return Error(400, "InvalidCancelledBillHistoryQuery"); }
        catch (Exception error) when (Unavailable(error)) { return Error(503, "CancelledBillHistoryUnavailable"); }
    }
    public static async Task<IResult> Orders(ClaimsPrincipal principal, string commandRequestId, BranchOrderingRuntime runtime, HttpContext context, CancellationToken token) =>
        await ReadOrders(principal, commandRequestId, null, runtime, context, token);
    public static async Task<IResult> OrderDetail(ClaimsPrincipal principal, string commandRequestId, string snapshotId, BranchOrderingRuntime runtime, HttpContext context, CancellationToken token) =>
        await ReadOrders(principal, commandRequestId, snapshotId, runtime, context, token);
    private static async Task<IResult> ReadOrders(ClaimsPrincipal principal, string commandRequestId, string? snapshotId, BranchOrderingRuntime runtime, HttpContext context, CancellationToken token)
    {
        if (!AuthenticatedBranchRequestIdentityResolver.TryResolve(principal, out var identity)) return TypedResults.Unauthorized();
        if (!AuthenticatedBranchRequestIdentityResolver.TryGetProvisionedDeviceRole(principal, out var role) || role != "PcPos") return TypedResults.StatusCode(403);
        try
        {
            var values = context.Request.Query;
            if (values.Any(pair => snapshotId is not null || pair.Key is not ("limit" or "cursor" or "orderBatchId" or "orderLineId" or "productionStationId") || pair.Value.Count != 1 || string.IsNullOrEmpty(pair.Value[0]))) throw new ArgumentException();
            string? Read(string key) => values.TryGetValue(key, out var value) ? value[0] : null;
            var limit = 20; if (Read("limit") is string text && !int.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out limit)) throw new ArgumentException();
            if (snapshotId is not null)
            {
                var detail = await runtime.TableCommands.ReadCancelledBillOrderAsync(identity.BranchId, commandRequestId, snapshotId, runtime.Time.GetUtcNow(), token);
                return detail is null ? Error(404, "CancelledBillHistoryNotFound") : TypedResults.Ok(detail);
            }
            var page = await runtime.TableCommands.ReadCancelledBillOrdersAsync(identity.BranchId, commandRequestId, runtime.Time.GetUtcNow(), limit, Read("cursor"), token, new(Read("orderBatchId"), Read("orderLineId"), Read("productionStationId")));
            return page is null ? Error(404, "CancelledBillHistoryNotFound") : TypedResults.Ok(page);
        }
        catch (ArgumentException) { return Error(400, "InvalidCancelledBillHistoryQuery"); }
        catch (Exception error) when (Unavailable(error)) { return Error(503, "CancelledBillHistoryUnavailable"); }
    }
    public static async Task<IResult> Events(ClaimsPrincipal principal, string commandRequestId, BranchOrderingRuntime runtime, HttpContext context, CancellationToken token)
    {
        if (!AuthenticatedBranchRequestIdentityResolver.TryResolve(principal, out var identity)) return TypedResults.Unauthorized();
        if (!AuthenticatedBranchRequestIdentityResolver.TryGetProvisionedDeviceRole(principal, out var role) || role != "PcPos") return TypedResults.StatusCode(403);
        try
        {
            var values = context.Request.Query;
            if (values.Any(pair => pair.Key is not ("source" or "limit" or "cursor") || pair.Value.Count != 1 || string.IsNullOrEmpty(pair.Value[0]))) throw new ArgumentException();
            string? Read(string key) => values.TryGetValue(key, out var value) ? value[0] : null;
            var limit = 20; if (Read("limit") is string text && !int.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out limit)) throw new ArgumentException();
            var page = await runtime.TableCommands.ReadCancelledBillEventsAsync(identity.BranchId, commandRequestId, runtime.Time.GetUtcNow(), new(Read("source") ?? "Session", limit, Read("cursor")), token);
            return page is null ? Error(404, "CancelledBillHistoryNotFound") : TypedResults.Ok(page);
        }
        catch (ArgumentException) { return Error(400, "InvalidCancelledBillHistoryQuery"); }
        catch (Exception error) when (Unavailable(error)) { return Error(503, "CancelledBillHistoryUnavailable"); }
    }
    public static async Task<IResult> List(ClaimsPrincipal principal, BranchOrderingRuntime runtime, HttpContext context, CancellationToken token)
    {
        context.Response.Headers.CacheControl = "no-store";
        if (!AuthenticatedBranchRequestIdentityResolver.TryResolve(principal, out var identity)) return TypedResults.Unauthorized();
        if (!AuthenticatedBranchRequestIdentityResolver.TryGetProvisionedDeviceRole(principal, out var role) || role != "PcPos") return TypedResults.StatusCode(403);
        try
        {
            var values = context.Request.Query;
            if (values.Any(pair => pair.Key is not ("tableId" or "tableSessionId" or "commandRequestId" or "businessDate" or "requesterEmployeeId" or "approverEmployeeId" or "reasonContains" or "limit" or "cursor") || pair.Value.Count != 1 || string.IsNullOrEmpty(pair.Value[0]))) throw new ArgumentException();
            string? Read(string key) => values.TryGetValue(key, out var value) ? value[0] : null;
            var limit = 20;
            if (Read("limit") is string text && !int.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out limit)) throw new ArgumentException();
            return TypedResults.Ok(await runtime.TableCommands.ReadCancelledBillsAsync(identity.BranchId, new(Read("tableId"), Read("tableSessionId"), Read("commandRequestId"), limit, Read("businessDate"), Read("requesterEmployeeId"), Read("approverEmployeeId"), Read("reasonContains")), Read("cursor"), runtime.Time.GetUtcNow(), token));
        }
        catch (ArgumentException) { return Error(400, "InvalidCancelledBillHistoryQuery"); }
        catch (Exception error) when (Unavailable(error)) { return Error(503, "CancelledBillHistoryUnavailable"); }
    }
    public static async Task<IResult> Detail(ClaimsPrincipal principal, string commandRequestId, BranchOrderingRuntime runtime, HttpContext context, CancellationToken token)
    {
        if (!AuthenticatedBranchRequestIdentityResolver.TryResolve(principal, out var identity)) return TypedResults.Unauthorized();
        if (!AuthenticatedBranchRequestIdentityResolver.TryGetProvisionedDeviceRole(principal, out var role) || role != "PcPos") return TypedResults.StatusCode(403);
        if (context.Request.Query.Count != 0) return Error(400, "InvalidCancelledBillHistoryQuery");
        try
        {
            var value = await runtime.TableCommands.ReadCancelledBillDetailAsync(identity.BranchId, commandRequestId, runtime.Time.GetUtcNow(), token);
            return value is null ? Error(404, "CancelledBillHistoryNotFound") : TypedResults.Ok(value);
        }
        catch (ArgumentException) { return Error(400, "InvalidCancelledBillHistoryQuery"); }
        catch (Exception error) when (Unavailable(error)) { return Error(503, "CancelledBillHistoryUnavailable"); }
    }
    private static bool Unavailable(Exception error) => error is SqliteException or IOException or InvalidDataException or JsonException or InvalidOperationException or FormatException or OverflowException or CryptographicException or KeyNotFoundException;
    private static IResult Error(int status, string code) => TypedResults.Json(new BranchOrderingError(1, code), statusCode: status);
}

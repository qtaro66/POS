using System.Security.Claims;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Pos.Application.TableSessions;
using Pos.Branch.Api.Security;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Contracts.Ordering;

namespace Pos.Branch.Api.Ordering;

public static class TransferItemsEndpoints
{
    public static async Task<IResult> Details(ClaimsPrincipal principal, string commandRequestId, HttpContext context, BranchOrderingRuntime runtime, CancellationToken token)
    {
        if (!AuthenticatedBranchRequestIdentityResolver.TryResolve(principal, out var identity)) return TypedResults.Unauthorized();
        if (!AuthenticatedBranchRequestIdentityResolver.TryGetProvisionedDeviceRole(principal, out var role) || role != "PcPos") return TypedResults.StatusCode(403);
        if (context.Request.Query.Count != 0 || !Guid.TryParseExact(commandRequestId, "D", out var id) || id.ToString("D") != commandRequestId) return Error(400, "InvalidTransferDetailsRequest");
        try
        {
            var details = await runtime.TableCommands.ReadTransferItemDetailsAsync(identity.BranchId, identity.DeviceId, identity.EmployeeId, commandRequestId, token);
            return details is null ? Error(404, "TransferDetailsNotFound") : TypedResults.Ok(details);
        }
        catch (Exception error) when (error is SqliteException or InvalidDataException or JsonException or InvalidOperationException or ArgumentException or FormatException or OverflowException or KeyNotFoundException)
        { return Error(503, "TransferDetailsUnavailable"); }
    }
    public static async Task<IResult> History(ClaimsPrincipal principal, HttpContext context, BranchOrderingRuntime runtime, CancellationToken token)
    {
        if (!AuthenticatedBranchRequestIdentityResolver.TryResolve(principal, out var identity)) return TypedResults.Unauthorized();
        if (!AuthenticatedBranchRequestIdentityResolver.TryGetProvisionedDeviceRole(principal, out var role) || role != "PcPos") return TypedResults.StatusCode(403);
        try
        {
            var values = context.Request.Query;
            if (values.Keys.Any(key => key is not ("limit" or "cursor" or "tableSessionId" or "commandRequestId")) || values.Any(pair => pair.Value.Count != 1)) throw new ArgumentException();
            var limit = 10;
            if (values.TryGetValue("limit", out var raw) && (!int.TryParse(raw.ToString(), System.Globalization.NumberStyles.None,
                System.Globalization.CultureInfo.InvariantCulture, out limit) || limit is < 1 or > 20 || raw.ToString() != limit.ToString(System.Globalization.CultureInfo.InvariantCulture))) throw new ArgumentException();
            var cursor = values.TryGetValue("cursor", out var text) ? text.ToString() : null;
            var session = values.TryGetValue("tableSessionId", out var rawSession) ? rawSession.ToString() : null;
            var request = values.TryGetValue("commandRequestId", out var rawRequest) ? rawRequest.ToString() : null;
            return TypedResults.Ok(await runtime.TableCommands.ReadTransferItemsHistoryAsync(identity.BranchId, identity.DeviceId, identity.EmployeeId, new(limit, cursor, session, request), token));
        }
        catch (ArgumentException) { return Error(400, "InvalidTransferHistoryRequest"); }
        catch (Exception error) when (error is SqliteException or InvalidDataException or JsonException or InvalidOperationException or FormatException or OverflowException or KeyNotFoundException)
        { return Error(503, "TransferHistoryUnavailable"); }
    }
    public static Task<IResult> Preview(ClaimsPrincipal principal, BranchTransferItemsRequest request, HttpContext context, BranchOrderingRuntime runtime, CancellationToken token) => Execute(principal, request, context, runtime, false, token);
    public static Task<IResult> Commit(ClaimsPrincipal principal, BranchTransferItemsRequest request, HttpContext context, BranchOrderingRuntime runtime, CancellationToken token) => Execute(principal, request, context, runtime, true, token);
    private static async Task<IResult> Execute(ClaimsPrincipal principal, BranchTransferItemsRequest request, HttpContext context, BranchOrderingRuntime runtime, bool commit, CancellationToken token)
    {
        if (!AuthenticatedBranchRequestIdentityResolver.TryResolve(principal, out var identity)) return TypedResults.Unauthorized();
        if (!AuthenticatedBranchRequestIdentityResolver.TryGetProvisionedDeviceRole(principal, out var role) || role != "PcPos") return TypedResults.StatusCode(403);
        if (context.Request.Query.Count != 0) return Error(400, "InvalidTransferItemsRequest");
        try
        {
            if (commit) return TypedResults.Ok(await runtime.TableCommands.TransferItemsAsync(identity.BranchId, identity.DeviceId, identity.EmployeeId, request, runtime.Time.GetUtcNow(), token));
            return TypedResults.Ok(await runtime.TableCommands.PreviewTransferItemsAsync(identity.BranchId, identity.DeviceId, identity.EmployeeId, request, runtime.Time.GetUtcNow(), token));
        }
        catch (TransferItemsStateException error) { return Error(409, error.Code); }
        catch (BranchCommandRequestIdConflictException) { return Error(409, "RequestIdConflict"); }
        catch (ArgumentException) { return Error(400, "InvalidTransferItemsRequest"); }
        catch (Exception error) when (error is SqliteException or InvalidDataException or JsonException or InvalidOperationException or FormatException or OverflowException or KeyNotFoundException)
        { return Error(503, "TransferItemsUnavailable"); }
    }
    public static async Task<IResult> Read(ClaimsPrincipal principal, string commandRequestId, HttpContext context, BranchOrderingRuntime runtime, CancellationToken token)
    {
        if (!AuthenticatedBranchRequestIdentityResolver.TryResolve(principal, out var identity)) return TypedResults.Unauthorized();
        if (!AuthenticatedBranchRequestIdentityResolver.TryGetProvisionedDeviceRole(principal, out var role) || role != "PcPos") return TypedResults.StatusCode(403);
        if (context.Request.Query.Count != 0 || !Guid.TryParseExact(commandRequestId, "D", out var id)) return Error(400, "InvalidTransferItemsRequest");
        try
        {
            var result = await runtime.TableCommands.ReadTransferItemsAsync(identity.BranchId, identity.DeviceId, identity.EmployeeId, id.ToString("D"), token);
            return result is null ? Error(404, "TransferItemsNotFound") : TypedResults.Ok(result);
        }
        catch (Exception error) when (error is SqliteException or InvalidDataException or JsonException or InvalidOperationException or FormatException or OverflowException or ArgumentException or KeyNotFoundException)
        { return Error(503, "TransferItemsUnavailable"); }
    }
    private static IResult Error(int status, string code) => TypedResults.Json(new BranchOrderingError(1, code), statusCode: status);
}

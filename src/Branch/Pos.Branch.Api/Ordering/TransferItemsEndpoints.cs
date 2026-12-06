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

using System.Security.Claims;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Pos.Branch.Api.Security;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Contracts.Ordering;

namespace Pos.Branch.Api.Ordering;

public static class TransferNoticeReprintEndpoints
{
    public static async Task<IResult> Queue(ClaimsPrincipal principal, string requestId, string printJobId, JsonElement request,
        HttpContext context, BranchOrderingRuntime runtime, CancellationToken cancellationToken)
    {
        if (!AuthenticatedBranchRequestIdentityResolver.TryResolve(principal, out var identity)) return TypedResults.Unauthorized();
        if (!AuthenticatedBranchRequestIdentityResolver.TryGetProvisionedDeviceRole(principal, out var role) || role != "PcPos") return TypedResults.StatusCode(403);
        if (context.Request.Query.Count != 0) return Invalid();
        try
        {
            var names = new HashSet<string>(StringComparer.Ordinal);
            if (request.ValueKind != JsonValueKind.Object || request.EnumerateObject().Any(property => !names.Add(property.Name)) ||
                !names.SetEquals(new[] { "schemaVersion", "commandRequestId", "reason", "printerInspected", "duplicateRiskAccepted" }) ||
                request.GetProperty("schemaVersion").GetInt32() != 1 || !Guid.TryParseExact(request.GetProperty("commandRequestId").GetString(), "D", out var id)) return Invalid();
            var command = new NoticeReprintCommand(id.ToString("D"), requestId, printJobId, identity.DeviceId, identity.EmployeeId,
                request.GetProperty("reason").GetString()!, request.GetProperty("printerInspected").GetBoolean(), request.GetProperty("duplicateRiskAccepted").GetBoolean(), runtime.Time.GetUtcNow());
            var receipt = await runtime.TableCommands.WriteNoticeReprintAsync(identity.BranchId, command, cancellationToken);
            return receipt is null ? TypedResults.NotFound(new BranchOrderingError(1, "NoticeReprintSourceNotFound")) : TypedResults.Ok(receipt);
        }
        catch (NoticeReprintConflictException) { return TypedResults.Conflict(new BranchOrderingError(1, "NoticeReprintConflict")); }
        catch (NoticeReprintStateException) { return TypedResults.Conflict(new BranchOrderingError(1, "NoticeReprintRequiresUnknown")); }
        catch (Exception error) when (error is ArgumentException or InvalidOperationException or FormatException or OverflowException) { return Invalid(); }
        catch (Exception error) when (error is SqliteException or InvalidDataException or JsonException)
        { return TypedResults.Json(new BranchOrderingError(1, "NoticeReprintUnavailable"), statusCode: 503); }
    }

    public static async Task<IResult> Read(ClaimsPrincipal principal, string commandRequestId, HttpContext context, BranchOrderingRuntime runtime, CancellationToken cancellationToken)
    {
        if (!AuthenticatedBranchRequestIdentityResolver.TryResolve(principal, out var identity)) return TypedResults.Unauthorized();
        if (!AuthenticatedBranchRequestIdentityResolver.TryGetProvisionedDeviceRole(principal, out var role) || role != "PcPos") return TypedResults.StatusCode(403);
        if (context.Request.Query.Count != 0 || !Guid.TryParseExact(commandRequestId, "D", out var id)) return Invalid();
        try
        {
            var status = await runtime.TableCommands.ReadNoticeReprintAsync(identity.BranchId, id.ToString("D"), identity.EmployeeId, identity.DeviceId, cancellationToken);
            return status is null ? TypedResults.NotFound(new BranchOrderingError(1, "NoticeReprintNotFound")) : TypedResults.Ok(status);
        }
        catch (Exception error) when (error is SqliteException or InvalidDataException or JsonException or FormatException)
        { return TypedResults.Json(new BranchOrderingError(1, "NoticeReprintUnavailable"), statusCode: 503); }
    }

    public static async Task<IResult> History(ClaimsPrincipal principal, string requestId, string printJobId, HttpContext context,
        BranchOrderingRuntime runtime, CancellationToken cancellationToken)
    {
        if (!AuthenticatedBranchRequestIdentityResolver.TryResolve(principal, out var identity)) return TypedResults.Unauthorized();
        if (!AuthenticatedBranchRequestIdentityResolver.TryGetProvisionedDeviceRole(principal, out var role) || role != "PcPos") return TypedResults.StatusCode(403);
        try
        {
            if (string.IsNullOrWhiteSpace(requestId) || requestId.Length > 128 || requestId != requestId.Trim() || requestId.Any(char.IsControl) ||
                string.IsNullOrWhiteSpace(printJobId) || printJobId.Length > 1024 || printJobId != printJobId.Trim() || printJobId.Any(char.IsControl)) throw new ArgumentException();
            var values = context.Request.Query;
            if (values.Keys.Any(key => key is not ("limit" or "cursor")) || values.Any(pair => pair.Value.Count != 1)) throw new ArgumentException();
            var limit = 20;
            if (values.TryGetValue("limit", out var rawLimit) &&
                (!int.TryParse(rawLimit.ToString(), System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out limit) ||
                    limit is < 1 or > 50 || rawLimit.ToString() != limit.ToString(System.Globalization.CultureInfo.InvariantCulture))) throw new ArgumentException();
            var cursor = values.TryGetValue("cursor", out var rawCursor) ? rawCursor.ToString() : null;
            var page = await runtime.TableCommands.ReadTransferNoticeCopiesAsync(identity.BranchId, requestId, printJobId, new(limit, cursor), cancellationToken);
            return page is null ? TypedResults.NotFound(new BranchOrderingError(1, "NoticeCopiesNotFound")) : TypedResults.Ok(page);
        }
        catch (ArgumentException) { return TypedResults.BadRequest(new BranchOrderingError(1, "InvalidNoticeCopiesRequest")); }
        catch (Exception error) when (error is SqliteException or InvalidDataException or JsonException or FormatException or OverflowException)
        { return TypedResults.Json(new BranchOrderingError(1, "NoticeCopiesUnavailable"), statusCode: 503); }
    }

    private static IResult Invalid() => TypedResults.BadRequest(new BranchOrderingError(1, "InvalidNoticeReprintRequest"));
}

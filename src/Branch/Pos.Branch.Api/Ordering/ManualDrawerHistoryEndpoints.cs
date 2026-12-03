using System.Globalization;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.Data.Sqlite;
using Pos.Branch.Api.Security;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Api.Ordering;

public static class ManualDrawerHistoryEndpoints
{
    public static async Task<IResult> ReadAsync(ClaimsPrincipal principal, BranchOrderingRuntime runtime,
        HttpContext context, CancellationToken token)
    {
        context.Response.Headers.CacheControl = "no-store";
        if (!AuthenticatedBranchRequestIdentityResolver.TryResolve(principal, out var identity) ||
            !AuthenticatedBranchRequestIdentityResolver.TryGetProvisionedDeviceRole(principal, out var role) || role != "PcPos")
        { return TypedResults.StatusCode(403); }
        var limit = 20;
        string? cursor = null;
        string? publication = null;
        string? status = null;
        if (context.Request.ContentLength is > 0 || context.Features.Get<IHttpRequestBodyDetectionFeature>()?.CanHaveBody == true)
        { return InvalidQuery(); }
        foreach (var pair in context.Request.Query)
        {
            if (pair.Value.Count != 1) { return InvalidQuery(); }
            var value = pair.Value[0];
            if (pair.Key == "limit")
            {
                if (!int.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out limit) || limit is < 1 or > 50 ||
                    value != limit.ToString(CultureInfo.InvariantCulture)) { return InvalidQuery(); }
            }
            else if (pair.Key == "cursor")
            {
                if (string.IsNullOrEmpty(value) || value.Length > 2048 || value.Any(char.IsControl)) { return InvalidQuery(); }
                cursor = value;
            }
            else if (pair.Key == "publication")
            {
                if (value is not ("Pending" or "Delivered")) { return InvalidQuery(); }
                publication = value;
            }
            else if (pair.Key == "status")
            {
                if (value is not ("Pending" or "Dispatching" or "Dispatched" or "Failed" or "Unknown")) { return InvalidQuery(); }
                status = value;
            }
            else { return InvalidQuery(); }
        }
        try
        {
            var page = await runtime.TableCommands.ReadManualDrawerHistoryAsync(identity.BranchId, identity.EmployeeId,
                identity.DeviceId, runtime.Time.GetUtcNow(), new(limit, cursor, publication, status), token);
            return TypedResults.Ok(page);
        }
        catch (ArgumentException) { return InvalidQuery(); }
        catch (Exception error) when (error is SqliteException or JsonException or InvalidDataException or
            InvalidOperationException or IOException or FormatException or OverflowException)
        { return TypedResults.StatusCode(503); }
    }

    private static IResult InvalidQuery() => TypedResults.BadRequest(new { error = "InvalidManualDrawerHistoryQuery" });
}

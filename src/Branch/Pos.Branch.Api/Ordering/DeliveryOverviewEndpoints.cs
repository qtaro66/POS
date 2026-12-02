using System.Security.Claims;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Options;
using Pos.Branch.Api.Synchronization;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Api.Ordering;

public static partial class StoreLifecycleEndpoints
{
    public sealed record DeliveryOverviewResponse(int SchemaVersion, BranchDeliverySnapshot Snapshot,
        bool TableDeliveryEnabled, bool ReportDeliveryEnabled, bool LifecycleDeliveryEnabled,
        bool DrawerAuditDeliveryEnabled);

    public static async Task<IResult> DeliveryOverviewAsync(ClaimsPrincipal principal, BranchOrderingRuntime runtime,
        HttpContext context, CancellationToken token,
        [FromServices] IOptions<BranchCloudOutboxDeliveryOptions>? tableDelivery = null,
        [FromServices] IOptions<ClosingReportDeliveryOptions>? reportDelivery = null,
        [FromServices] IOptions<ManualDrawerAuditDeliveryOptions>? drawerAuditDelivery = null)
    {
        context.Response.Headers.CacheControl = "no-store";
        if (!TryIdentity(principal, out var identity)) { return TypedResults.StatusCode(403); }
        if (context.Request.Query.Count != 0 || context.Request.ContentLength is > 0 ||
            context.Features.Get<IHttpRequestBodyDetectionFeature>()?.CanHaveBody == true)
        { return TypedResults.BadRequest(new { error = "InvalidDeliveryOverviewQuery" }); }
        try
        {
            var snapshot = await runtime.DeliveryOverview.ReadAsync(identity!.BranchId, runtime.Time.GetUtcNow(), token);
            var table = tableDelivery?.Value;
            var reports = reportDelivery?.Value;
            var tableEnabled = table?.Enabled == true && table.BranchId == identity.BranchId &&
                DeliveryDatabaseMatches(table.DatabasePath, runtime.DatabasePath);
            var reportsEnabled = reports?.Enabled == true && reports.BranchId == identity.BranchId;
            var drawer = drawerAuditDelivery?.Value;
            var drawerEnabled = drawer?.Enabled == true && drawer.BranchId == identity.BranchId;
            return TypedResults.Ok(new DeliveryOverviewResponse(3, snapshot, tableEnabled, reportsEnabled,
                reportsEnabled && reports!.LifecycleEnabled, drawerEnabled));
        }
        catch (InvalidDataException) { return TypedResults.StatusCode(503); }
        catch (FormatException) { return TypedResults.StatusCode(503); }
        catch (InvalidOperationException) { return TypedResults.StatusCode(503); }
        catch (SqliteException) { return TypedResults.StatusCode(503); }
    }

    private static bool DeliveryDatabaseMatches(string candidate, string orderingPath)
    {
        if (string.IsNullOrWhiteSpace(candidate) || !Path.IsPathFullyQualified(candidate)) { return false; }
        try
        {
            return string.Equals(Path.GetFullPath(candidate), orderingPath,
                OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal);
        }
        catch (ArgumentException) { return false; }
        catch (NotSupportedException) { return false; }
        catch (PathTooLongException) { return false; }
    }
}

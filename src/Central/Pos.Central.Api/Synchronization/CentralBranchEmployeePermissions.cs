using System.Globalization;
using System.Security.Claims;
using Pos.Contracts.Security;

namespace Pos.Central.Api.Synchronization;

public static class CentralBranchEmployeePermissions
{
    public const string Policy = "ReadBranchEmployeePermissions";
    public const string Route = "/api/v1/branch-employee-permissions";
    public const string Source = "CentralEmployeePermissions:Branches";

    public static IResult Read(HttpContext context, ClaimsPrincipal principal, IConfiguration configuration)
    {
        context.Response.Headers.CacheControl = "no-store";
        if (!context.Request.IsHttps || !AuthenticatedCentralBranchIdentityResolver.TryResolve(principal, out var identity))
        {
            return TypedResults.Unauthorized();
        }

        var entries = configuration.GetSection(Source).GetChildren()
            .Where(entry => string.Equals(entry["BranchId"], identity.BranchId, StringComparison.Ordinal))
            .Take(2).ToArray();
        if (entries.Length != 1 || !long.TryParse(entries[0]["Revision"], NumberStyles.None, CultureInfo.InvariantCulture, out var revision)
            || revision < 1)
        {
            return TypedResults.StatusCode(503);
        }

        var employees = new List<BranchEmployeePermissionEntry>();
        var ids = new HashSet<string>(StringComparer.Ordinal);
        foreach (var employee in entries[0].GetSection("Employees").GetChildren())
        {
            if (employees.Count == 10000 || employee["EmployeeId"] is not { Length: > 0 and <= 128 } id
                || id != id.Trim() || id.Any(char.IsControl) || !ids.Add(id)
                || !bool.TryParse(employee["Active"], out var active)
                || !bool.TryParse(employee["SetSoldOut"], out var setSoldOut))
            {
                return TypedResults.StatusCode(503);
            }

            var openStore = false;
            if (employee["OpenStore"] is string openingPermission && !bool.TryParse(openingPermission, out openStore))
            {
                return TypedResults.StatusCode(503);
            }
            var reprintKitchenOrder = false;
            if (employee["ReprintKitchenOrder"] is string reprintPermission && !bool.TryParse(reprintPermission, out reprintKitchenOrder))
            {
                return TypedResults.StatusCode(503);
            }
            var manualDrawerOpen = false;
            if (employee["ManualDrawerOpen"] is string drawerPermission && !bool.TryParse(drawerPermission, out manualDrawerOpen))
            {
                return TypedResults.StatusCode(503);
            }
            var applyDiscount = false;
            if (employee["ApplyDiscount"] is string discountPermission && !bool.TryParse(discountPermission, out applyDiscount))
            {
                return TypedResults.StatusCode(503);
            }
            var overrideItemPrice = false;
            if (employee["OverrideItemPrice"] is string pricePermission && !bool.TryParse(pricePermission, out overrideItemPrice))
            {
                return TypedResults.StatusCode(503);
            }
            var cancelBill = false;
            if (employee["CancelBill"] is string cancellationPermission && !bool.TryParse(cancellationPermission, out cancelBill))
            {
                return TypedResults.StatusCode(503);
            }
            employees.Add(new(id, active, active && setSoldOut, active && openStore, active && reprintKitchenOrder, active && manualDrawerOpen, active && applyDiscount, active && overrideItemPrice, active && cancelBill));
        }

        return TypedResults.Ok(new BranchEmployeePermissionSnapshot(1, identity.BranchId, revision, employees));
    }
}

using System.Globalization;
using System.Security.Claims;

namespace Pos.Branch.Api.Ordering;

public static partial class CashHistoryEndpoints
{
    public static async Task<IResult> PricesAsync(ClaimsPrincipal principal, string requestId, BranchOrderingRuntime runtime, HttpContext context, CancellationToken token)
    {
        context.Response.Headers.CacheControl = "no-store";
        if (!TryIdentity(principal, out var identity)) return TypedResults.StatusCode(403);
        if (!Identifier(requestId)) return TypedResults.BadRequest(new { error = "InvalidCashHistoryIdentity" });
        try
        {
            var values = context.Request.Query;
            if (values.Any(pair => pair.Key is not ("source" or "limit" or "cursor") || pair.Value.Count != 1 || string.IsNullOrEmpty(pair.Value[0]))) throw new ArgumentException();
            string? Read(string key) => values.TryGetValue(key, out var value) ? value[0] : null;
            var limit = 10; if (Read("limit") is string text && !int.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out limit)) throw new ArgumentException();
            var page = await runtime.TableCommands.ReadCashPriceHistoryAsync(identity!.BranchId, requestId, runtime.Time.GetUtcNow(), Read("source") ?? "Discount", limit, Read("cursor"), token);
            return page is null ? TypedResults.NotFound(new { error = "CashHistoryNotFound" }) : TypedResults.Ok(page);
        }
        catch (ArgumentException) { return TypedResults.BadRequest(new { error = "InvalidCashPriceHistoryQuery" }); }
        catch (Exception error) when (Unavailable(error) || error is IOException or KeyNotFoundException or System.Security.Cryptography.CryptographicException) { return TypedResults.StatusCode(503); }
    }
}

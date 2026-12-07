namespace Pos.Application.Orders;

public sealed class DraftPriceAuthorizationException : Exception
{
    public DraftPriceAuthorizationException() : base("Invalid draft price authorization.") { }
}

public sealed record AuthorizedDraftPrice(decimal MasterUnitPrice, decimal EffectiveUnitPrice);

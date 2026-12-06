namespace Pos.Domain.Billing;

public sealed record TransferDiscountParts(DiscountSnapshot? Remaining, DiscountSnapshot? Moved);

public static class TransferDiscountAllocation
{
    public static TransferDiscountParts Split(DiscountSnapshot? allocation, int availableQuantity, int movedQuantity)
    {
        ArgumentOutOfRangeException.ThrowIfLessThan(availableQuantity, 1);
        if (movedQuantity < 1 || movedQuantity > availableQuantity) throw new ArgumentOutOfRangeException(nameof(movedQuantity));
        if (allocation is null) return new(null, null);
        if (allocation.Kind == DiscountKind.Percentage) return new(movedQuantity == availableQuantity ? null : allocation, allocation);
        var moved = movedQuantity == availableQuantity ? allocation.RequestedValue :
            Math.Min(allocation.RequestedValue, decimal.Round(allocation.RequestedValue / availableQuantity * movedQuantity, 2, MidpointRounding.AwayFromZero));
        return new(movedQuantity == availableQuantity ? null : new(DiscountKind.FixedAmount, allocation.RequestedValue - moved), new(DiscountKind.FixedAmount, moved));
    }
}

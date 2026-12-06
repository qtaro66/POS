using Pos.Domain.Billing;

namespace Pos.Domain.Tests;

public sealed class TransferDiscountAllocationTests
{
    [Fact]
    public void Repeated_splits_conserve_requested_instruction_and_last_move_takes_residual()
    {
        var original = new DiscountSnapshot(DiscountKind.FixedAmount, 1m);
        var first = TransferDiscountAllocation.Split(original, 3, 1);
        Assert.Equal(.33m, first.Moved!.RequestedValue); Assert.Equal(.67m, first.Remaining!.RequestedValue);
        var second = TransferDiscountAllocation.Split(first.Remaining, 2, 1);
        Assert.Equal(.34m, second.Moved!.RequestedValue); Assert.Equal(.33m, second.Remaining!.RequestedValue);
        var last = TransferDiscountAllocation.Split(second.Remaining, 1, 1);
        Assert.Null(last.Remaining); Assert.Equal(1m, original.RequestedValue);
        Assert.Equal(original.RequestedValue, first.Moved.RequestedValue + second.Moved.RequestedValue + last.Moved!.RequestedValue);
    }

    [Theory]
    [InlineData("0.01", 3, 2, "0.01")]
    [InlineData("0.009", 4, 3, "0.009")]
    [InlineData("1000", 3, 1, "333.33")]
    public void Allocation_is_nonnegative_conserved_and_does_not_duplicate_requested_amount(string value, int quantity, int moved, string expected)
    {
        var amount = decimal.Parse(value, System.Globalization.CultureInfo.InvariantCulture);
        var parts = TransferDiscountAllocation.Split(new(DiscountKind.FixedAmount, amount), quantity, moved);
        Assert.Equal(decimal.Parse(expected, System.Globalization.CultureInfo.InvariantCulture), parts.Moved!.RequestedValue);
        Assert.True(parts.Remaining!.RequestedValue >= 0); Assert.Equal(amount, parts.Remaining.RequestedValue + parts.Moved.RequestedValue);
    }

    [Fact]
    public void Percentage_preserves_rate_and_null_remains_null()
    {
        var parts = TransferDiscountAllocation.Split(new(DiscountKind.Percentage, 15), 4, 2);
        Assert.Equal(15, parts.Remaining!.RequestedValue); Assert.Equal(15, parts.Moved!.RequestedValue);
        Assert.Equal(new(null, null), TransferDiscountAllocation.Split(null, 3, 1));
        Assert.Throws<ArgumentOutOfRangeException>(() => TransferDiscountAllocation.Split(null, 3, 4));
    }
}

namespace Pos.Contracts.Ordering;

public sealed record BranchTransferItemOption(string OptionId, string DisplayName, int QuantityPerItem, decimal UnitPrice);
public sealed record BranchTransferItemDetail(BranchTransferItemsLine Allocation, string SellableItemId, decimal UnitPrice,
    string FulfillmentType, string? Comment, IReadOnlyList<BranchTransferItemOption> Options, string? DiscountKind);
public sealed record BranchTransferItemDetails(int SchemaVersion, string BranchId, string DeviceId, string EmployeeId,
    string CommandRequestId, string SourceSessionId, string DestinationSessionId, DateTimeOffset CommittedAt,
    IReadOnlyList<BranchTransferItemDetail> Lines);

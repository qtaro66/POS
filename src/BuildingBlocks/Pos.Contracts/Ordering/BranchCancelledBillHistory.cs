using System.Text.Json.Serialization;

namespace Pos.Contracts.Ordering;

public sealed record BranchCancelledBillCriteria(string? TableId = null, string? TableSessionId = null, string? CommandRequestId = null, int Limit = 20,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? BusinessDate = null);
public sealed record BranchCancelledBillPage(int SchemaVersion, string BranchId, BranchCancelledBillCriteria Criteria,
    IReadOnlyList<BranchCancelBillReceipt> Items, string? NextCursor, DateTimeOffset ObservedAt);
public sealed record BranchCancelledBillLine(string OrderLineId, string SellableItemId, string DisplayName, int OriginalQuantity,
    int ActiveQuantity, string Status, decimal UnitPrice, decimal MasterUnitPrice, string FulfillmentType, string? Comment);
public sealed record BranchCancelledBillDetail(int SchemaVersion, string BranchId, BranchCancelBillReceipt Receipt,
    IReadOnlyList<BranchCancelledBillLine> Lines, DateTimeOffset ObservedAt);

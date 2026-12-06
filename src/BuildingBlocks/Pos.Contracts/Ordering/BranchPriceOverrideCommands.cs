using System.Text.Json.Serialization;

namespace Pos.Contracts.Ordering;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record BranchPriceOverrideCommand(int SchemaVersion, string CommandRequestId, string TableSessionId,
    long ExpectedVersion, string OrderLineId, decimal NewUnitPrice, string? Reason);
public sealed record BranchPriceOverrideReceipt(int SchemaVersion, string BranchId, string DeviceId, string RequesterEmployeeId,
    string InitiatorEmployeeId, string ApproverEmployeeId, BranchPriceOverrideCommand Command, decimal MasterUnitPrice,
    decimal PreviousUnitPrice, decimal EffectiveUnitPrice, BranchDiscountState BeforeLineDiscount, BranchDiscountState AfterLineDiscount,
    BranchDiscountState BeforeBillDiscount, BranchDiscountState AfterBillDiscount, BranchTransferItemsTotals BeforeTotals,
    BranchTransferItemsTotals AfterTotals, long TableVersion, DateTimeOffset CommittedAt);

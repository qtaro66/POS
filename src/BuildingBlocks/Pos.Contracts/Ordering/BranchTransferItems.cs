using System.Text.Json.Serialization;

namespace Pos.Contracts.Ordering;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record BranchTransferItemSelection(string OrderLineId, int Quantity, int NotifyQuantity);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record BranchTransferItemsRequest(int SchemaVersion, string CommandRequestId, string SourceSessionId, long SourceVersion,
    string DestinationSessionId, long DestinationVersion, string Reason, IReadOnlyList<BranchTransferItemSelection> Items, string? PreviewToken);
public sealed record BranchTransferItemsTotals(decimal ItemGrossAmount, decimal LineDiscountAmount, decimal BillDiscountAmount,
    decimal ServiceChargeAmount, decimal VatInclusiveAmount, decimal RoundingAdjustment, decimal AmountDue);
public sealed record BranchTransferItemsLine(string SourceOrderLineId, string DestinationOrderLineId, string DisplayName, int AvailableQuantity,
    int MovedQuantity, int RemainingQuantity, decimal? OriginalDiscountRequested, decimal? RemainingDiscountAllocation, decimal? MovedDiscountAllocation);
public sealed record BranchTransferItemsPreview(int SchemaVersion, string BranchId, string CommandRequestId, string SourceSessionId,
    string DestinationSessionId, string SourceTableId, string DestinationTableId, long SourceVersion, long DestinationVersion,
    BranchTransferItemsTotals SourceBefore, BranchTransferItemsTotals SourceAfter, BranchTransferItemsTotals DestinationBefore,
    BranchTransferItemsTotals DestinationAfter, IReadOnlyList<BranchTransferItemsLine> Lines, string PreviewToken);
public sealed record BranchTransferItemsReceipt(int SchemaVersion, BranchTransferItemsPreview Preview, long SourceVersion, long DestinationVersion, DateTimeOffset CommittedAt);

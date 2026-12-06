using System.Text.Json.Serialization;

namespace Pos.Contracts.Ordering;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record BranchDiscountCommand(int SchemaVersion, string CommandRequestId, string TableSessionId, long ExpectedVersion,
    string? OrderLineId, string? DiscountKind, decimal? RequestedValue);
public sealed record BranchDiscountState(string? Kind, decimal? RequestedValue, decimal EligibleBase, decimal RequestedAmount, decimal AppliedAmount);
public sealed record BranchDiscountReceipt(int SchemaVersion, string BranchId, string DeviceId, string RequesterEmployeeId, string InitiatorEmployeeId,
    string ApproverEmployeeId, BranchDiscountCommand Command, BranchDiscountState Before, BranchDiscountState After,
    BranchTransferItemsTotals BeforeTotals, BranchTransferItemsTotals AfterTotals, long TableVersion, DateTimeOffset CommittedAt);

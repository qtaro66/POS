using System.Text.Json.Serialization;

namespace Pos.Contracts.Ordering;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record BranchDraftPriceCommand(int SchemaVersion, string CommandRequestId, string TableSessionId,
    long ExpectedVersion, string DraftLineId, string SellableItemId, string? PreviousAuthorizationId, decimal NewUnitPrice, string? Reason);

public sealed record BranchDraftPriceReceipt(int SchemaVersion, string BranchId, string DeviceId,
    string RequesterEmployeeId, string InitiatorEmployeeId, string ApproverEmployeeId, BranchDraftPriceCommand Command,
    decimal MasterUnitPrice, decimal PreviousUnitPrice, decimal EffectiveUnitPrice, long TableVersion, DateTimeOffset CommittedAt);

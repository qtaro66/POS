namespace Pos.Contracts.Ordering;

public sealed record BranchCancelBillCommand(int SchemaVersion, string CommandRequestId, string TableSessionId, long ExpectedVersion, string? Reason);
public sealed record BranchCancelBillReceipt(int SchemaVersion, string BranchId, string DeviceId, string RequesterEmployeeId,
    string InitiatorEmployeeId, string ApproverEmployeeId, BranchCancelBillCommand Command, string TableId, string PreviousStatus,
    string Status, int HistoricalLineCount, decimal PreviousAmountDue, long TableVersion, DateTimeOffset CommittedAt);

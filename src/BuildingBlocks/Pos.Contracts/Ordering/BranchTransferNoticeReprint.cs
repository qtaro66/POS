namespace Pos.Contracts.Ordering;

public sealed record BranchTransferNoticeReprintReceipt(int SchemaVersion, string BranchId, string CommandRequestId,
    string MoveRequestId, string TableSessionId, string OriginalPrintJobId, string ReprintPrintJobId,
    string TransferEventId, string? TargetStationId, DateTimeOffset QueuedAt);
public sealed record BranchTransferNoticeReprintStatus(BranchTransferNoticeReprintReceipt Receipt, string Status, int AttemptCount);

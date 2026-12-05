namespace Pos.Contracts.Ordering;

public sealed record BranchTransferNoticeCopiesQuery(int Limit = 20, string? Cursor = null);
public sealed record BranchTransferNoticeCopyObservation(string PrintJobId, DateTimeOffset QueuedAt, string Status, int AttemptCount);
public sealed record BranchTransferNoticeCopiesPage(int SchemaVersion, string RequestId, string TransferEventId,
    string TableSessionId, string OriginalPrintJobId, string? TargetStationId, int TotalCount,
    IReadOnlyList<BranchTransferNoticeCopyObservation> Items, string? NextCursor);

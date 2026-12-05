namespace Pos.Contracts.Ordering;

public sealed record BranchTransferNoticeAttemptsQuery(int Limit = 20, string? Cursor = null);
public sealed record BranchTransferNoticeAttemptsPage(int SchemaVersion, string RequestId, string TransferEventId,
    string TableSessionId, string PrintJobId, string? TargetStationId, int TotalCount,
    IReadOnlyList<BranchTransferNoticeAttemptObservation> Items, string? NextCursor);

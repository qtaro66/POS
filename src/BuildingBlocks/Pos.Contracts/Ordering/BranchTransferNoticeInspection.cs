namespace Pos.Contracts.Ordering;

public sealed record BranchTransferNoticeInspection(int SchemaVersion, string RequestId, string TransferEventId,
    string TableSessionId, string PrintJobId, string? TargetStationId, string Status, int AttemptCount,
    BranchTransferNoticeAttemptObservation? LatestAttempt);

public sealed record BranchTransferNoticeAttemptObservation(string PrintAttemptId, string Status,
    DateTimeOffset StartedAt, DateTimeOffset? FirstByteAt, DateTimeOffset? FinishedAt, bool AutomaticRetryAllowed);

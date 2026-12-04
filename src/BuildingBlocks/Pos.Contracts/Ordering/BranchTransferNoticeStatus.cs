namespace Pos.Contracts.Ordering;

public sealed record BranchTransferNoticeStatus(int SchemaVersion, string RequestId, string TransferEventId,
    string TableSessionId, string SourceTableId, string DestinationTableId, DateTimeOffset CreatedAt,
    bool DispatchEnabled, IReadOnlyList<BranchTransferNoticeJobStatus> Jobs);
public sealed record BranchTransferNoticeJobStatus(string PrintJobId, string? TargetStationId, string Status);

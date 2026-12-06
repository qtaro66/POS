namespace Pos.Contracts.Ordering;

public sealed record BranchTransferItemsHistoryQuery(int Limit = 10, string? Cursor = null, string? TableSessionId = null, string? CommandRequestId = null);
public sealed record BranchTransferItemsHistoryEntry(long Sequence, BranchTransferItemsRequest Request, BranchTransferItemsReceipt Receipt);
public sealed record BranchTransferItemsHistoryPage(int SchemaVersion, string BranchId, string DeviceId, string EmployeeId,
    long HighWatermark, int TotalCount, IReadOnlyList<BranchTransferItemsHistoryEntry> Items, string? NextCursor);

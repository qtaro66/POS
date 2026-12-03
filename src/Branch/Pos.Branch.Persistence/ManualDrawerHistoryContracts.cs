namespace Pos.Branch.Infrastructure.Sqlite;

public sealed record ManualDrawerHistoryQuery(int Limit = 20, string? Cursor = null, string? Publication = null, string? Status = null);
public sealed record ManualDrawerHistoryTransition(string Status, int AttemptCount, DateTimeOffset OccurredAt);
public sealed record ManualDrawerHistoryPublication(int TotalCount, int PendingCount, int DeliveredCount,
    int LeasedCount, DateTimeOffset? LastAcknowledgedAt);
public sealed record ManualDrawerHistoryItem(ManualDrawerReceipt Receipt, string Status, int AttemptCount,
    IReadOnlyList<ManualDrawerHistoryTransition> Transitions, ManualDrawerHistoryPublication AuditDelivery);
public sealed record ManualDrawerHistoryPage(int SchemaVersion, string BranchId, DateTimeOffset AsOf,
    IReadOnlyList<ManualDrawerHistoryItem> Items, string? NextCursor, string? Publication = null, string? Status = null);

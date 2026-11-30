namespace Pos.Branch.Infrastructure.Sqlite;

public sealed record KitchenReprintHistoryQuery(int Limit = 20, string? Cursor = null);
public sealed record KitchenReprintHistoryItem(KitchenReprintReceipt Receipt, string RequesterEmployeeId,
    string ApproverEmployeeId, string DeviceId, string Reason, string Status, int AttemptCount);
public sealed record KitchenReprintHistoryPage(int SchemaVersion, string BranchId, DateTimeOffset AsOf,
    string CashRequestId, string TableSessionId, string SnapshotId, IReadOnlyList<KitchenReprintHistoryItem> Items,
    string? NextCursor);
public sealed record KitchenReprintHistoryAttemptsPage(int SchemaVersion, string BranchId, DateTimeOffset AsOf,
    string CashRequestId, string TableSessionId, string SnapshotId, KitchenReprintHistoryItem Entry,
    IReadOnlyList<CashHistoryPrintAttempt> Items, string? NextCursor);
public sealed class KitchenReprintHistoryNotFoundException : KeyNotFoundException { }

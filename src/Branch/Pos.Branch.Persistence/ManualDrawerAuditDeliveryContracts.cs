namespace Pos.Branch.Infrastructure.Sqlite;

public enum ManualDrawerAuditDeliveryFailure { TransportUnavailable, CentralRejected, AcknowledgmentUnavailable }
public sealed record ManualDrawerAuditLease(string BranchId, string OutboxId, string AuditId, string PayloadJson,
    string PayloadSha256, string LeaseId, string LeaseOwner, DateTimeOffset LeaseExpiresAt, int AttemptCount);
public sealed record ManualDrawerAuditDeliveryStatus(int SchemaVersion, string BranchId, DateTimeOffset AsOf,
    int PendingCount, int LeasedCount, int DeliveredCount, DateTimeOffset? LastDeliveredAt);

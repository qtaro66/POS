namespace Pos.Branch.Infrastructure.Sqlite;

public sealed record ManualDrawerAuditDeliveryEntry(string AuditId, string EventStatus, DateTimeOffset OccurredAt,
    string DeliveryStatus, int PublicationAttemptCount, DateTimeOffset AvailableAt, string? LastFailure,
    DateTimeOffset? AcknowledgedAt);
public sealed record ManualDrawerAuditDeliveryDetail(int SchemaVersion, string BranchId, DateTimeOffset AsOf,
    ManualDrawerReceipt Receipt, string EventStatus, int EventAttemptCount, IReadOnlyList<ManualDrawerAuditDeliveryEntry> Items);

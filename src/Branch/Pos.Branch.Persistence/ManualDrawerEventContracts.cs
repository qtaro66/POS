using Pos.Printing.Abstractions;

namespace Pos.Branch.Infrastructure.Sqlite;

public sealed record ManualDrawerCommand(string RequestId, string StoreSessionId, string ShiftId,
    string DeviceId, string RequesterEmployeeId, string ApproverEmployeeId, DateTimeOffset QueuedAt);
public sealed record ManualDrawerReceipt(int SchemaVersion, string BranchId, string RequestId,
    string DrawerEventId, string StoreSessionId, string ShiftId, DateTimeOffset QueuedAt);
public sealed record ManualDrawerStatus(int SchemaVersion, string BranchId, DateTimeOffset AsOf,
    ManualDrawerReceipt Receipt, string Status, int AttemptCount);
// Worker-local data, never an HTTP response or a reusable authorization grant.
public sealed record ManualDrawerLease(string BranchId, string DrawerEventId, string WorkerId, string LeaseToken,
    DateTimeOffset LeaseExpiresAt, ManualDrawerReceipt Receipt, PrinterProfile Printer, ReadOnlyMemory<byte> Pulse);
public sealed class ManualDrawerConflictException : InvalidOperationException { }
public sealed class ManualDrawerNotReadyException(IReadOnlyList<string> blockers) : InvalidOperationException("Manual drawer prerequisites are not satisfied.")
{
    public IReadOnlyList<string> Blockers { get; } = blockers;
}

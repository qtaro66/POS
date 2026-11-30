namespace Pos.Branch.Infrastructure.Sqlite;

public sealed record ManualDrawerReadiness(int SchemaVersion, string BranchId, DateTimeOffset AsOf,
    string? StoreSessionId, string? ShiftId, bool StoreOpen, bool ShiftOpen, string? CashierPrinterId,
    bool DrawerSupported, bool PulseConfigured, bool ConfigurationReady, IReadOnlyList<string> Blockers,
    bool CommandAvailable = false, string AvailabilityReason = "CommandNotImplemented", string HardwareStatus = "Unknown");

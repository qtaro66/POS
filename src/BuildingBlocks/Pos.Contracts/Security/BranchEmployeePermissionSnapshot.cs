namespace Pos.Contracts.Security;

public sealed record BranchEmployeePermissionSnapshot(
    int SchemaVersion,
    string BranchId,
    long Revision,
    IReadOnlyList<BranchEmployeePermissionEntry> Employees);

public sealed record BranchEmployeePermissionEntry(string EmployeeId, bool Active, bool SetSoldOut,
    bool OpenStore = false, bool ReprintKitchenOrder = false, bool ManualDrawerOpen = false, bool ApplyDiscount = false, bool OverrideItemPrice = false, bool CancelBill = false);

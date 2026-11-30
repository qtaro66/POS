using System.Security.Claims;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Pos.Application.Security;
using Pos.Branch.Api.Security;
using Pos.Branch.Api.Synchronization;

namespace Pos.Branch.Api.Ordering;

public enum ManualDrawerAuthorizationOutcome
{
    Authorized, Forbidden, InvalidTarget, InvalidPin, PinRejected, Unavailable
}

public sealed record ManualDrawerAuthorizationTarget(string RequestId, string StoreSessionId, string ShiftId);

public sealed record ManualDrawerOperatorContext(AuthenticatedBranchRequestIdentity Requester,
    string ApproverEmployeeId, ManualDrawerAuthorizationTarget Target);

public sealed record ManualDrawerAuthorizationDecision(ManualDrawerAuthorizationOutcome Outcome,
    ManualDrawerOperatorContext? Operator = null);

// Command-local authorization only, never a drawer dispatch or reusable grant.
// A future writer must atomically verify the open store/shift and record its own event/outbox.
public sealed class ManualDrawerAuthorizationService(
    BranchEmployeePinAuthenticationService pins, BranchEmployeePermissionCache? permissions)
{
    private readonly BranchEmployeePinAuthenticationService _pins = pins ?? throw new ArgumentNullException(nameof(pins));

    public async Task<ManualDrawerAuthorizationDecision> AuthorizeAsync(ClaimsPrincipal? principal,
        ReadOnlyMemory<char> pin, ManualDrawerAuthorizationTarget? target, CancellationToken token = default)
    {
        token.ThrowIfCancellationRequested();
        if (principal is null || !AuthenticatedBranchRequestIdentityResolver.TryResolve(principal, out var requester) ||
            !AuthenticatedBranchRequestIdentityResolver.TryGetProvisionedDeviceRole(principal, out var role) || role != "PcPos" ||
            permissions is null || !permissions.IsForBranch(requester.BranchId))
        { return new(ManualDrawerAuthorizationOutcome.Forbidden); }
        if (target is null || !Identifier(target.RequestId, 256) || !Identifier(target.StoreSessionId, 256) || !Identifier(target.ShiftId, 256))
        { return new(ManualDrawerAuthorizationOutcome.InvalidTarget); }
        if (pin.IsEmpty || pin.Length > 128) { return new(ManualDrawerAuthorizationOutcome.InvalidPin); }

        VerifiedBranchEmployee? approver;
        try { approver = await _pins.AuthenticateAsync(requester.BranchId, pin, token); }
        catch (Exception error) when (error is SqliteException or IOException or InvalidOperationException or
            CryptographicException or JsonException or FormatException)
        { return new(ManualDrawerAuthorizationOutcome.Unavailable); }
        token.ThrowIfCancellationRequested();
        if (approver is null) { return new(ManualDrawerAuthorizationOutcome.PinRejected); }
        // Read permission after PIN verification, so a revision applied while it was pending is respected.
        if (!permissions.CanManualDrawerOpen(requester.BranchId, approver.EmployeeId))
        { return new(ManualDrawerAuthorizationOutcome.Forbidden); }
        return new(ManualDrawerAuthorizationOutcome.Authorized, new(requester, approver.EmployeeId, target));
    }

    private static bool Identifier(string? value, int maximum) => !string.IsNullOrWhiteSpace(value) &&
        value.Length <= maximum && value == value.Trim() && !value.Any(char.IsControl);
}

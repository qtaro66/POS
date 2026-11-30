using Pos.Printing.Abstractions;

namespace Pos.Branch.Infrastructure.Sqlite;

// No production transport is supplied or registered by this module. Callers
// must provide one explicitly after device acceptance and execution approval.
public interface IManualDrawerTransport
{
    Task SendAsync(PrinterProfile printer, ReadOnlyMemory<byte> pulse, CancellationToken cancellationToken);
}

public enum ManualDrawerCycleOutcome { NoWork, NotSent, Dispatched, Unknown }

public sealed record ManualDrawerCycleResult(ManualDrawerCycleOutcome Outcome, string? DrawerEventId);

public sealed class ManualDrawerDispatchCoordinator(
    SqliteTableSessionCommandStore store, IManualDrawerTransport transport, TimeProvider? time = null)
{
    private readonly SqliteTableSessionCommandStore _store = store ?? throw new ArgumentNullException(nameof(store));
    private readonly IManualDrawerTransport _transport = transport ?? throw new ArgumentNullException(nameof(transport));
    private readonly TimeProvider _time = time ?? TimeProvider.System;

    public async Task<ManualDrawerCycleResult> ProcessNextAsync(string branchId, string workerId,
        TimeSpan leaseDuration, CancellationToken cancellationToken = default)
    {
        cancellationToken.ThrowIfCancellationRequested();
        var lease = await _store.ClaimManualDrawerAsync(branchId, workerId, _time.GetUtcNow(), leaseDuration, cancellationToken);
        if (lease is null) { return new(ManualDrawerCycleOutcome.NoWork, null); }

        try
        {
            // The durable checkpoint must precede every possible transport byte.
            // It also rejects changed configuration, closed context and stale leases.
            if (!await _store.BeginManualDrawerDispatchAsync(lease, _time.GetUtcNow(), cancellationToken))
            { return new(ManualDrawerCycleOutcome.NotSent, lease.DrawerEventId); }
        }
        catch (Exception)
        {
            // No transport was invoked. A commit response could nevertheless be
            // lost; the store normalizes Failed after its checkpoint to Unknown.
            await SettleAsync(lease, "Failed");
            return new(ManualDrawerCycleOutcome.NotSent, lease.DrawerEventId);
        }

        try
        {
            await _transport.SendAsync(lease.Printer, lease.Pulse, cancellationToken);
        }
        catch (Exception)
        {
            // Even cancellation or an early connection exception after the
            // checkpoint is uncertain. Never turn it into a replayable event.
            await SettleAsync(lease, "Unknown");
            return new(ManualDrawerCycleOutcome.Unknown, lease.DrawerEventId);
        }

        return await SettleAsync(lease, "Dispatched")
            ? new(ManualDrawerCycleOutcome.Dispatched, lease.DrawerEventId)
            : new(ManualDrawerCycleOutcome.Unknown, lease.DrawerEventId);
    }

    private async Task<bool> SettleAsync(ManualDrawerLease lease, string outcome)
    {
        try
        {
            // Caller cancellation must not suppress the durable uncertainty
            // record. If persistence fails, expiry resolves it without requeue.
            return await _store.CompleteManualDrawerAsync(lease, outcome, _time.GetUtcNow(), CancellationToken.None);
        }
        catch (Exception) { return false; }
    }
}

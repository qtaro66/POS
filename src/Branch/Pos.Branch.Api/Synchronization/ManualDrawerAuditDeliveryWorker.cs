using Microsoft.Extensions.Options;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Api.Synchronization;

// This worker only publishes immutable audit evidence. It never dispatches a
// drawer command, and a publication retry cannot create a physical attempt.
public sealed class ManualDrawerAuditDeliveryCycle(SqliteTableSessionCommandStore store, IManualDrawerAuditTransport transport,
    TimeProvider time, IOptions<ManualDrawerAuditDeliveryOptions> options)
{
    private readonly string _workerId = $"drawer-audit-{Environment.ProcessId}-{Guid.NewGuid():N}";

    public async Task<bool> RunOnceAsync(CancellationToken token = default)
    {
        token.ThrowIfCancellationRequested();
        var settings = options.Value;
        var lease = await store.ClaimManualDrawerAuditAsync(settings.BranchId, _workerId, time.GetUtcNow(), settings.LeaseDuration, token);
        if (lease is null) { return false; }
        // Cancellation or a lost local completion leaves the lease for recovery.
        var failure = await transport.SendAsync(lease, token);
        if (failure is null) { await store.ConfirmManualDrawerAuditAsync(lease, time.GetUtcNow(), token); }
        else
        {
            var multiplier = Math.Pow(2, Math.Min(lease.AttemptCount - 1, 60));
            var retry = TimeSpan.FromMilliseconds(Math.Min(settings.MaximumRetryDelay.TotalMilliseconds,
                settings.RetryDelay.TotalMilliseconds * multiplier));
            await store.RetryManualDrawerAuditAsync(lease, time.GetUtcNow(), retry, failure.Value, token);
        }
        return true;
    }
}

public sealed class ManualDrawerAuditDeliveryWorker(ManualDrawerAuditDeliveryCycle cycle,
    IOptions<ManualDrawerAuditDeliveryOptions> options, TimeProvider time, ILogger<ManualDrawerAuditDeliveryWorker> logger)
    : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            var delay = options.Value.IdleDelay;
            try { if (await cycle.RunOnceAsync(stoppingToken)) { delay = TimeSpan.Zero; } }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
            catch (Exception error) when (error is not OutOfMemoryException)
            {
                logger.LogWarning("Drawer audit delivery cycle failed; durable evidence is retained.");
                delay = options.Value.RetryDelay;
            }
            try { if (delay > TimeSpan.Zero) { await Task.Delay(delay, time, stoppingToken); } }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
        }
    }
}

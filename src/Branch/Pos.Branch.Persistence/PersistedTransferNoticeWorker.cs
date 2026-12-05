using System.Text.Json;
using Pos.Printing.Abstractions;

namespace Pos.Branch.Infrastructure.Sqlite;

/// <summary>Single durable cycle; the Branch runtime may opt in through its per-printer scheduler.</summary>
public sealed partial class PersistedTransferNoticeWorker
{
    private readonly SqliteTransferNoticeLeaseStore _store;
    private readonly TransferNoticePayloadPreparation _preparation;
    private readonly IPrintDispatcher _dispatcher;
    private readonly TimeProvider _time;
    private readonly Func<string> _attemptId;
    private readonly Func<TimeSpan, CancellationToken, Task> _delay;

    public PersistedTransferNoticeWorker(SqliteTransferNoticeLeaseStore store, TransferNoticePayloadPreparation preparation,
        IPrintDispatcher dispatcher, TimeProvider? time = null, Func<string>? attemptId = null,
        Func<TimeSpan, CancellationToken, Task>? heartbeatDelay = null)
    {
        _store = store ?? throw new ArgumentNullException(nameof(store));
        _preparation = preparation ?? throw new ArgumentNullException(nameof(preparation));
        _dispatcher = dispatcher ?? throw new ArgumentNullException(nameof(dispatcher));
        _time = time ?? TimeProvider.System; _attemptId = attemptId ?? (() => "TN-" + Guid.NewGuid().ToString("N"));
        _delay = heartbeatDelay ?? ((duration, token) => Task.Delay(duration, _time, token));
    }

    public async Task<PrintSpoolCycleResult> ProcessNextAsync(string printerId, string workerId, TimeSpan duration, CancellationToken token = default)
    {
        var lease = await _store.ClaimNextAsync(printerId, workerId, _time.GetUtcNow(), duration, token);
        if (lease is null) return new(PrintSpoolCycleOutcome.NoWork, null, null, null);
        await using var heartbeat = new NoticeHeartbeat(_store, lease, duration, _time, _delay, token);
        NoticeLifecycle? lifecycle = null;
        try
        {
            PreparedTransferNotice? prepared = null;
            string? blocked = null;
            try
            {
                var existing = await heartbeat.UseAsync(current => _store.FindPreparedPayloadAsync(current, _time.GetUtcNow(), heartbeat.Token));
                if (existing is null)
                {
                    var result = await _preparation.PrepareAsync(lease.BranchId, lease.PrintJobId, heartbeat.Token);
                    if (result.Outcome != TransferNoticePreparationOutcome.Prepared || result.Document is null)
                        blocked = result.BlockedReason ?? "NoticeSourceUnavailable";
                    else
                    {
                        prepared = result.Document;
                        await heartbeat.UseAsync(async current => { await _store.SavePayloadAsync(current, prepared, _time.GetUtcNow(), heartbeat.Token); return true; });
                    }
                }
                else prepared = existing;
            }
            catch (Exception error) when (error is not (OperationCanceledException or OutOfMemoryException))
            { blocked = "PayloadPreparationFailed:" + error.GetType().Name; }
            if (blocked is not null) return await BlockedAsync(blocked);
            if (prepared is null) throw new InvalidDataException("Notice payload was not prepared.");

            var attempt = _attemptId();
            if (string.IsNullOrWhiteSpace(attempt) || attempt.Length > 128 || attempt != attempt.Trim() || attempt.Any(char.IsControl))
                throw new InvalidOperationException("Invalid notice attempt ID.");
            lifecycle = new(_store, heartbeat, prepared, attempt, _time);
            var request = new PrintDispatchRequest(lease.PrintJobId, lease.BranchId, lease.StationId, prepared.Payload);
            var dispatched = await _dispatcher.DispatchAsync(request, lifecycle, heartbeat.Token);
            var current = await heartbeat.StopAsync();
            if (dispatched.Outcome == PrintDispatchOutcome.Blocked)
            {
                if (lifecycle.AttemptEntered || dispatched.PrintJobId != lease.PrintJobId ||
                    dispatched.PrinterId is not null && dispatched.PrinterId != lease.PrinterId)
                    throw new InvalidOperationException("Invalid blocked notice dispatch result.");
                if (!await _store.ReleaseAsync(current, _time.GetUtcNow(), token)) throw new InvalidOperationException("Notice ownership was lost.");
                return new(PrintSpoolCycleOutcome.Blocked, lease.PrintJobId, null, dispatched.BlockedReason ?? "DispatchBlocked");
            }
            if (!lifecycle.Started) throw new InvalidOperationException("Dispatcher did not journal a notice attempt.");
            var outcome = await _store.CompleteAttemptWithOutcomeAsync(current, attempt, dispatched, _time.GetUtcNow(), token);
            return new(outcome switch
            {
                PrintDispatchOutcome.PrintDispatched => PrintSpoolCycleOutcome.PrintDispatched,
                PrintDispatchOutcome.Failed => PrintSpoolCycleOutcome.Failed,
                _ => PrintSpoolCycleOutcome.Unknown
            }, lease.PrintJobId, attempt, dispatched.ErrorCode);
        }
        catch
        {
            // Surface ownership loss even if cancellation first interrupted rendering or transport.
            var current = await heartbeat.StopAsync();
            if (lifecycle?.AttemptEntered != true)
                await _store.ReleaseAsync(current, _time.GetUtcNow(), CancellationToken.None);
            throw;
        }

        async Task<PrintSpoolCycleResult> BlockedAsync(string reason)
        {
            var current = await heartbeat.StopAsync();
            if (!await _store.ReleaseAsync(current, _time.GetUtcNow(), token)) throw new InvalidOperationException("Notice ownership was lost.");
            return new(PrintSpoolCycleOutcome.Blocked, lease.PrintJobId, null, reason);
        }
    }

    private sealed class NoticeLifecycle(SqliteTransferNoticeLeaseStore store, NoticeHeartbeat heartbeat,
        PreparedTransferNotice prepared, string attempt, TimeProvider time) : IPrintDispatchLifecycle
    {
        private int _entered, _started, _firstByte;
        public bool AttemptEntered => Volatile.Read(ref _entered) != 0;
        public bool Started => Volatile.Read(ref _started) != 0;
        public async Task OnTransportAttemptStartingAsync(PrintDispatchRequest request, PrinterProfile profile, CancellationToken token)
        {
            Validate(request, profile); token.ThrowIfCancellationRequested();
            if (Interlocked.CompareExchange(ref _entered, 1, 0) != 0) throw new InvalidOperationException("Duplicate notice attempt callback.");
            await heartbeat.UseAsync(async lease => { await store.StartAttemptAsync(lease, attempt, time.GetUtcNow(), heartbeat.Token); return true; });
            Volatile.Write(ref _started, 1);
        }
        public async Task OnFirstByteSendingAsync(PrintDispatchRequest request, PrinterProfile profile, CancellationToken token)
        {
            Validate(request, profile); token.ThrowIfCancellationRequested();
            if (!Started || Interlocked.CompareExchange(ref _firstByte, 1, 0) != 0) throw new InvalidOperationException("Invalid notice first-byte callback.");
            await heartbeat.UseAsync(async lease => { await store.MarkFirstByteAsync(lease, attempt, time.GetUtcNow(), heartbeat.Token); return true; });
        }
        private void Validate(PrintDispatchRequest request, PrinterProfile profile)
        {
            if (request.PrintJobId != prepared.PrintJobId || request.BranchId != prepared.BranchId || request.ProductionStationId != prepared.RoutingStationId ||
                request.Payload.DocumentId != prepared.Payload.DocumentId || request.Payload.Sha256 != prepared.Payload.Sha256 ||
                JsonSerializer.Serialize(profile) != JsonSerializer.Serialize(prepared.Printer))
                throw new InvalidDataException("Notice dispatcher binding mismatch.");
        }
    }
}

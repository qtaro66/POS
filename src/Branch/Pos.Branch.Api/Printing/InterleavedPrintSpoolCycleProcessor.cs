using System.Collections.Concurrent;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Api.Printing;

public sealed class TransferNoticeSpoolCycleProcessor(PersistedTransferNoticeWorker worker) : IPrintSpoolCycleProcessor
{
    private readonly PersistedTransferNoticeWorker _worker = worker ?? throw new ArgumentNullException(nameof(worker));
    public async Task<PrintPollingCycleResult> ProcessNextAsync(string printerId, string workerId, TimeSpan leaseDuration, CancellationToken cancellationToken)
    {
        var result = await _worker.ProcessNextAsync(printerId, workerId, leaseDuration, cancellationToken);
        return result.Outcome switch
        {
            PrintSpoolCycleOutcome.NoWork => new(PrintPollingCycleDisposition.NoWork),
            PrintSpoolCycleOutcome.Blocked => new(PrintPollingCycleDisposition.Blocked, result.Detail),
            PrintSpoolCycleOutcome.Failed or PrintSpoolCycleOutcome.Unknown or PrintSpoolCycleOutcome.PrintDispatched => new(PrintPollingCycleDisposition.Processed, result.Detail),
            _ => throw new InvalidOperationException("Unsupported notice cycle outcome.")
        };
    }
}

/// <summary>One hosted lane per printer, alternating the first queue considered each cycle.</summary>
public sealed class InterleavedPrintSpoolCycleProcessor : IPrintSpoolCycleProcessor
{
    private readonly IPrintSpoolCycleProcessor _standard, _notices;
    private readonly ConcurrentDictionary<string, bool> _noticeFirst = new(StringComparer.Ordinal);
    public InterleavedPrintSpoolCycleProcessor(IPrintSpoolCycleProcessor standard, IPrintSpoolCycleProcessor notices)
    { _standard = standard ?? throw new ArgumentNullException(nameof(standard)); _notices = notices ?? throw new ArgumentNullException(nameof(notices)); }

    public async Task<PrintPollingCycleResult> ProcessNextAsync(string printerId, string workerId, TimeSpan leaseDuration, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        var noticeFirst = _noticeFirst.AddOrUpdate(printerId, false, (_, previous) => !previous);
        var first = noticeFirst ? _notices : _standard;
        var second = noticeFirst ? _standard : _notices;
        var result = await first.ProcessNextAsync(printerId, workerId, leaseDuration, cancellationToken);
        if (result.Disposition != PrintPollingCycleDisposition.NoWork) return result;
        cancellationToken.ThrowIfCancellationRequested();
        return await second.ProcessNextAsync(printerId, workerId, leaseDuration, cancellationToken);
    }
}

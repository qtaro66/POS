using Pos.Printing.Abstractions;

namespace Pos.Branch.Infrastructure.Sqlite;

public enum TransferNoticePreparationOutcome { NotFound, Blocked, Prepared }

/// <summary>Transient rendering result only. This is neither a lease nor permission to send.</summary>
public sealed record PreparedTransferNotice(string PrintJobId, string BranchId, string RoutingStationId,
    string SourceSha256, PrinterProfile Printer, RenderedPrintPayload Payload);

public sealed record TransferNoticePreparationResult(TransferNoticePreparationOutcome Outcome,
    string? BlockedReason, PreparedTransferNotice? Document);

/// <summary>Prepares bytes without transport, probes, persistence or job-state transitions.</summary>
public sealed class TransferNoticePayloadPreparation
{
    private readonly SqliteTransferNoticeContentSource _source;
    private readonly IPrinterConfigurationProvider _printers;
    private readonly IPrintPayloadRenderer _renderer;

    public TransferNoticePayloadPreparation(SqliteTransferNoticeContentSource source,
        IPrinterConfigurationProvider printers, IPrintPayloadRenderer renderer)
    {
        _source = source ?? throw new ArgumentNullException(nameof(source));
        _printers = printers ?? throw new ArgumentNullException(nameof(printers));
        _renderer = renderer ?? throw new ArgumentNullException(nameof(renderer));
    }

    public async Task<TransferNoticePreparationResult> PrepareAsync(string branchId, string printJobId,
        CancellationToken token = default)
    {
        var source = await _source.ReadAsync(branchId, printJobId, token);
        token.ThrowIfCancellationRequested();
        if (source is null) return new(TransferNoticePreparationOutcome.NotFound, null, null);
        var notice = TransferNoticeDocuments.Parse(source.ContentJson);
        // Cashier is the existing branch printer-routing key; station notices keep captured routing.
        var station = notice.TargetStationId ?? "Cashier";
        var printer = await _printers.FindActivePrinterAsync(branchId, station, token);
        token.ThrowIfCancellationRequested();
        if (printer is null) return new(TransferNoticePreparationOutcome.Blocked, "NoActivePrinter", null);
        if (printer.BranchId != branchId || printer.ProductionStationId != station)
            return new(TransferNoticePreparationOutcome.Blocked, "PrinterConfigurationMismatch", null);
        var payload = await _renderer.RenderAsync(new(source, printer), token);
        token.ThrowIfCancellationRequested();
        if (payload is null || payload.DocumentId != source.DocumentId)
            throw new InvalidDataException("Rendered transfer payload does not match its source.");
        return new(TransferNoticePreparationOutcome.Prepared, null,
            new(printJobId, branchId, station, source.ContentSha256, printer, payload));
    }
}

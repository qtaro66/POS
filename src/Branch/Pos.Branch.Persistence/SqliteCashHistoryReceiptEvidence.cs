using System.Text;

namespace Pos.Branch.Infrastructure.Sqlite;

public sealed partial class SqliteTableSessionCommandStore
{
    public Task<CashHistoryReceiptPreview?> ReadCashHistoryReceiptPreviewAsync(string branchId, string requestId,
        DateTimeOffset now, CancellationToken token = default) => ExecuteAtomicallyAsync((transaction, cancellation) =>
            ((SqliteTableSessionCommandTransaction)transaction).ReadCashHistoryReceiptPreviewAsync(branchId, requestId, now, cancellation), token);

    public Task<CashHistoryReceiptEvidence?> ReadCashHistoryReceiptEvidenceAsync(string branchId, string requestId,
        DateTimeOffset now, CancellationToken token = default) => ExecuteAtomicallyAsync((transaction, cancellation) =>
            ((SqliteTableSessionCommandTransaction)transaction).ReadCashHistoryReceiptEvidenceAsync(branchId, requestId, now, cancellation), token);
}

internal sealed partial class SqliteTableSessionCommandTransaction
{
    internal async Task<CashHistoryReceiptPreview?> ReadCashHistoryReceiptPreviewAsync(string branchId, string requestId,
        DateTimeOffset now, CancellationToken token)
    {
        ValidateReportId(branchId); ValidateReportId(requestId); RequireClosingReportUtc(now);
        var source = await ReadHistoryReceiptSourceAsync(branchId, requestId, includeBill: true, token);
        if (source is null) { return null; }
        var (sale, billJson) = source.Value;
        var recorded = await ReadRecordedSimulationAsync(branchId, sale.ReceiptNumber, token);
        return new(1, branchId, now, requestId, sale.TableSessionId, sale.ReceiptNumber, sale.CapturedAt,
            sale.CapturedPrintStatus, recorded?.Text is null ? "CapturedBill" : "RecordedSimulation",
            recorded?.Text ?? RenderCapturedReceipt(branchId, sale, billJson!));
    }

    internal async Task<CashHistoryReceiptEvidence?> ReadCashHistoryReceiptEvidenceAsync(string branchId, string requestId,
        DateTimeOffset now, CancellationToken token)
    {
        ValidateReportId(branchId); ValidateReportId(requestId); RequireClosingReportUtc(now);
        var source = await ReadHistoryReceiptSourceAsync(branchId, requestId, includeBill: false, token);
        if (source is null) { return null; }
        var captured = source.Value.Sale;
        var simulation = await ReadRecordedSimulationAsync(branchId, captured.ReceiptNumber, token);
        return new(1, branchId, now, requestId, captured.TableSessionId, captured.ReceiptNumber,
            captured.CapturedAt, captured.CapturedPrintStatus, simulation);
    }

    private async Task<(CashHistoryItem Sale, string? BillJson)?> ReadHistoryReceiptSourceAsync(
        string branchId, string requestId, bool includeBill, CancellationToken token)
    {
        using var parent = CreateCommand($"SELECT {CashHistoryColumns} FROM {CashHistoryJoin} WHERE sale.branch_id=$branch AND sale.request_id=$request;");
        parent.Parameters.AddWithValue("$branch", branchId);
        parent.Parameters.AddWithValue("$request", requestId);
        await using var reader = await parent.ExecuteReaderAsync(token);
        if (!await reader.ReadAsync(token)) { return null; }
        return (ReadCashHistoryItem(reader), includeBill ? reader.GetString(6) : null);
    }

    private async Task<CashHistoryReceiptSimulation?> ReadRecordedSimulationAsync(string branchId, string receiptNumber, CancellationToken token)
    {
        CashHistoryReceiptSimulation? simulation = null;
        using var table = CreateCommand("SELECT type FROM sqlite_master WHERE name='test_receipt_simulation_results';");
        var objectType = await table.ExecuteScalarAsync(token) as string;
        if (objectType is not null)
        {
            if (objectType != "table") { throw InvalidReceiptEvidence(); }
            using var read = CreateCommand("""
                SELECT status,content,typeof(status),typeof(content) FROM test_receipt_simulation_results
                WHERE branch_id=$branch AND receipt_number=$receipt;
                """);
            read.Parameters.AddWithValue("$branch", branchId); read.Parameters.AddWithValue("$receipt", receiptNumber);
            await using var reader = await read.ExecuteReaderAsync(token);
            if (await reader.ReadAsync(token))
            {
                simulation = ReadSimulationRecord(reader, 0);
                if (await reader.ReadAsync(token)) { throw InvalidReceiptEvidence(); }
            }
        }
        return simulation;
    }

    private static CashHistoryReceiptSimulation ReadSimulationRecord(Microsoft.Data.Sqlite.SqliteDataReader reader, int offset)
    {
        if (reader.GetString(offset + 2) != "text" || reader.GetString(offset + 3) is not ("text" or "null")) { throw InvalidReceiptEvidence(); }
        var status = reader.GetString(offset); var text = reader.IsDBNull(offset + 1) ? null : reader.GetString(offset + 1);
        if (status == "Simulated")
        {
            ValidateSimulationText(text);
        }
        else if (status != "Failed" || text is not null) { throw InvalidReceiptEvidence(); }
        return new(status, text);
    }

    private static void ValidateSimulationText(string? text)
    {
        if (string.IsNullOrWhiteSpace(text) || Encoding.UTF8.GetByteCount(text) > 128 * 1024 ||
            text.Any(character => char.IsControl(character) && character is not ('\r' or '\n' or '\t')))
        { throw InvalidReceiptEvidence(); }
    }

    private static InvalidDataException InvalidReceiptEvidence() => new("Saved receipt simulation evidence is unavailable.");
}

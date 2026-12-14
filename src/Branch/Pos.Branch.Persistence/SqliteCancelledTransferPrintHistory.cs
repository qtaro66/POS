using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Pos.Contracts.Ordering;

namespace Pos.Branch.Infrastructure.Sqlite;

public sealed record CancelledTransferPrintEvidence(int SchemaVersion, string BranchId, DateTimeOffset AsOf, string CommandRequestId,
    string TableSessionId, long FinalizationVersion, string TransferRequestId, string TransferEventId, IReadOnlyList<BranchTransferNoticeInspection> Jobs);
public sealed record CancelledTransferPrintAttempts(int SchemaVersion, string BranchId, DateTimeOffset AsOf, string CommandRequestId,
    string TableSessionId, long FinalizationVersion, string TransferRequestId, BranchTransferNoticeAttemptsPage History);
public sealed record CancelledTransferCopiesPage(int SchemaVersion, string BranchId, DateTimeOffset AsOf, string CommandRequestId,
    string TableSessionId, long FinalizationVersion, string TransferRequestId, string TransferEventId, string NoticeTableSessionId,
    string OriginalPrintJobId, string? TargetStationId, int TotalCount, IReadOnlyList<CashTransferCopyItem> Items, string? NextCursor);
public sealed record CancelledTransferCopyAttempts(int SchemaVersion, string BranchId, DateTimeOffset AsOf, string CommandRequestId,
    string TableSessionId, long FinalizationVersion, string TransferRequestId, string OriginalPrintJobId,
    CashTransferCopyItem Copy, BranchTransferNoticeAttemptsPage History);

public sealed partial class SqliteTableSessionCommandStore
{
    private sealed record CancelledTransferPrintRoot(string Session, long Version, TransferPrintDocuments Documents);
    private static void ValidateCancelledTransferPrint(string id, string transfer)
    {
        ValidateCancelledBillCriteria(new(CommandRequestId: id));
        if (!Guid.TryParseExact(transfer, "D", out var parsed) || parsed.ToString("D") != transfer) throw new ArgumentException("Invalid related transfer identity.");
    }
    private static async Task<CancelledTransferPrintRoot?> ReadCancelledTransferPrintRoot(SqliteConnection connection, SqliteTransaction transaction,
        string branch, string id, string transfer, CancellationToken token)
    {
        string employee, device, evidence;
        using (var read = TransferItemsPlan.Command(connection, transaction, "SELECT device_id,requester_employee_id,evidence_json FROM cancel_bill_commands WHERE branch_id=$branch AND request_id=$id;", branch))
        {
            read.Parameters.AddWithValue("$id", id); await using var reader = await read.ExecuteReaderAsync(token);
            if (!await reader.ReadAsync(token)) return null; device = reader.GetString(0); employee = reader.GetString(1); evidence = reader.GetString(2);
        }
        var receipt = await ReadCancelBillRecordAsync(connection, transaction, branch, device, employee, id, token) ?? throw new InvalidDataException("Missing cancelled subject proof.");
        var captured = ReadCancelledBillLines(evidence, receipt.HistoricalLineCount).ToDictionary(line => line.OrderLineId, line => line.OriginalQuantity, StringComparer.Ordinal);
        var documents = await ReadHistoryTransferPrintDocuments(connection, transaction, branch, transfer, receipt.Command.TableSessionId, receipt.TableVersion, captured, token);
        return documents is null ? null : new(receipt.Command.TableSessionId, receipt.TableVersion, documents);
    }
    private static string CancelledTransferScope(string kind, string branch, string id, CancelledTransferPrintRoot root, string transfer, string job, string? copy = null) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new[] { kind, branch, id, root.Session, root.Version.ToString(CultureInfo.InvariantCulture), transfer, job, copy }))));

    public async Task<CancelledTransferPrintEvidence?> ReadCancelledTransferPrintAsync(string branch, string id, string transfer, DateTimeOffset now, CancellationToken token = default)
    {
        ValidateCancelledTransferPrint(id, transfer);
        await using var connection = CancelledHistoryConnection(); await connection.OpenAsync(token); await using var transaction = connection.BeginTransaction(deferred: true);
        var root = await ReadCancelledTransferPrintRoot(connection, transaction, branch, id, transfer, token);
        return root is null ? null : new(1, branch, now.ToUniversalTime(), id, root.Session, root.Version, transfer, root.Documents.TransferEventId, root.Documents.Jobs);
    }
    public async Task<CancelledTransferPrintAttempts?> ReadCancelledTransferPrintAttemptsAsync(string branch, string id, string transfer, string job,
        DateTimeOffset now, int limit = 20, string? value = null, CancellationToken token = default)
    {
        ValidateCancelledTransferPrint(id, transfer); ValidateHistoryNoticeJob(job); if (limit is < 1 or > 50) throw new ArgumentException("Invalid notice history limit.");
        await using var connection = CancelledHistoryConnection(); await connection.OpenAsync(token); await using var transaction = connection.BeginTransaction(deferred: true);
        var root = await ReadCancelledTransferPrintRoot(connection, transaction, branch, id, transfer, token); if (root is null) return null;
        var original = root.Documents.Jobs.SingleOrDefault(j => j.PrintJobId == job); if (original is null) return null;
        var history = await ReadHistoryNoticeAttemptsPage(connection, transaction, branch, transfer, root.Documents.TransferEventId, original,
            CancelledTransferScope("CancelledTransferAttempts", branch, id, root, transfer, job), limit, value, token);
        return new(1, branch, now.ToUniversalTime(), id, root.Session, root.Version, transfer, history);
    }
    public async Task<CancelledTransferCopiesPage?> ReadCancelledTransferCopiesAsync(string branch, string id, string transfer, string job,
        DateTimeOffset now, int limit = 20, string? value = null, CancellationToken token = default)
    {
        ValidateCancelledTransferPrint(id, transfer); ValidateHistoryNoticeJob(job); if (limit is < 1 or > 50) throw new ArgumentException("Invalid notice copy limit.");
        await using var connection = CancelledHistoryConnection(); await connection.OpenAsync(token); await using var transaction = connection.BeginTransaction(deferred: true);
        var root = await ReadCancelledTransferPrintRoot(connection, transaction, branch, id, transfer, token); if (root is null) return null;
        var original = root.Documents.Jobs.SingleOrDefault(j => j.PrintJobId == job); if (original is null) return null;
        var page = await ReadHistoryNoticeCopies(connection, transaction, branch, transfer, root.Documents.TransferEventId, original,
            CancelledTransferScope("CancelledTransferCopies", branch, id, root, transfer, job), limit, value, token);
        return new(1, branch, now.ToUniversalTime(), id, root.Session, root.Version, transfer, root.Documents.TransferEventId, original.TableSessionId,
            job, original.TargetStationId, page.TotalCount, page.Items, page.NextCursor);
    }
    public async Task<CancelledTransferCopyAttempts?> ReadCancelledTransferCopyAttemptsAsync(string branch, string id, string transfer, string job, string copy,
        DateTimeOffset now, int limit = 20, string? value = null, CancellationToken token = default)
    {
        ValidateCancelledTransferPrint(id, transfer); ValidateHistoryNoticeJob(job); ValidateHistoryNoticeJob(copy); if (limit is < 1 or > 50) throw new ArgumentException("Invalid copy history limit.");
        await using var connection = CancelledHistoryConnection(); await connection.OpenAsync(token); await using var transaction = connection.BeginTransaction(deferred: true);
        var root = await ReadCancelledTransferPrintRoot(connection, transaction, branch, id, transfer, token); if (root is null) return null;
        var original = root.Documents.Jobs.SingleOrDefault(j => j.PrintJobId == job); if (original is null) return null;
        var item = await ReadHistoryNoticeCopyItem(connection, transaction, branch, transfer, root.Documents.TransferEventId, original, copy, token); if (item is null) return null;
        var inspection = new BranchTransferNoticeInspection(1, transfer, root.Documents.TransferEventId, original.TableSessionId, copy, original.TargetStationId, item.Status, item.AttemptCount, item.LatestAttempt);
        var history = await ReadHistoryNoticeAttemptsPage(connection, transaction, branch, transfer, root.Documents.TransferEventId, inspection,
            CancelledTransferScope("CancelledTransferCopyAttempts", branch, id, root, transfer, job, copy), limit, value, token);
        return new(1, branch, now.ToUniversalTime(), id, root.Session, root.Version, transfer, job, item, history);
    }
}

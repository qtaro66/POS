using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Pos.Contracts.Ordering;

namespace Pos.Branch.Infrastructure.Sqlite;

public sealed record TableChangeCopiesPage(int SchemaVersion, string BranchId, DateTimeOffset AsOf, string SubjectKind,
    string SubjectRequestId, string TableSessionId, long BoundaryVersion, string? PaymentRequestId, string ChangeRequestId,
    string TransferEventId, string OriginalPrintJobId, string? TargetStationId, int TotalCount, IReadOnlyList<CashTransferCopyItem> Items, string? NextCursor);
public sealed record TableChangeCopyAttempts(int SchemaVersion, string BranchId, DateTimeOffset AsOf, string SubjectKind,
    string SubjectRequestId, string TableSessionId, long BoundaryVersion, string? PaymentRequestId, string ChangeRequestId,
    string OriginalPrintJobId, CashTransferCopyItem Copy, BranchTransferNoticeAttemptsPage History);

public sealed partial class SqliteTableSessionCommandStore
{
    private static async Task<TableChangePrintEvidence?> ReadTableChangeCopyRoot(SqliteConnection connection, SqliteTransaction transaction,
        string branch, string kind, string id, string change, DateTimeOffset now, CancellationToken token)
    {
        try { return await ReadTableChangePrintProof(connection, transaction, branch, kind, id, change, now, token); }
        catch (ArgumentException e) { throw new InvalidDataException("Invalid captured table change proof.", e); }
    }
    private static string TableChangeCopyScope(string kind, TableChangePrintEvidence proof, string original, string? copy = null) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new[] { kind, proof.BranchId, proof.SubjectKind, proof.SubjectRequestId,
            proof.TableSessionId, proof.BoundaryVersion.ToString(CultureInfo.InvariantCulture), proof.PaymentRequestId, proof.ChangeRequestId, proof.TransferEventId, original, copy }))));
    public async Task<TableChangeCopiesPage?> ReadTableChangeCopiesAsync(string branch, string kind, string id, string change, string job,
        DateTimeOffset now, int limit = 20, string? value = null, CancellationToken token = default)
    {
        ValidateTableChangePrint(kind, id, change, job); if (limit is < 1 or > 50) throw new ArgumentException("Invalid table change copy limit.");
        await using var connection = CancelledHistoryConnection(); await connection.OpenAsync(token); await using var transaction = connection.BeginTransaction(deferred: true);
        var proof = await ReadTableChangeCopyRoot(connection, transaction, branch, kind, id, change, now, token); if (proof is null) return null;
        var original = proof.Jobs.SingleOrDefault(j => j.PrintJobId == job); if (original is null) return null;
        var page = await ReadHistoryNoticeCopies(connection, transaction, branch, change, proof.TransferEventId, original,
            TableChangeCopyScope("TableChangeCopies", proof, job), limit, value, token);
        if (value is not null && page.Items.Count == 0) throw new ArgumentException("Missing table change copy continuation.");
        return new(1, branch, now.ToUniversalTime(), kind, id, proof.TableSessionId, proof.BoundaryVersion, proof.PaymentRequestId, change,
            proof.TransferEventId, job, original.TargetStationId, page.TotalCount, page.Items, page.NextCursor);
    }
    public async Task<TableChangeCopyAttempts?> ReadTableChangeCopyAttemptsAsync(string branch, string kind, string id, string change, string job, string copy,
        DateTimeOffset now, int limit = 20, string? value = null, CancellationToken token = default)
    {
        ValidateTableChangePrint(kind, id, change, job); ValidateHistoryNoticeJob(copy); if (limit is < 1 or > 50) throw new ArgumentException("Invalid table change copy attempt limit.");
        await using var connection = CancelledHistoryConnection(); await connection.OpenAsync(token); await using var transaction = connection.BeginTransaction(deferred: true);
        var proof = await ReadTableChangeCopyRoot(connection, transaction, branch, kind, id, change, now, token); if (proof is null) return null;
        var original = proof.Jobs.SingleOrDefault(j => j.PrintJobId == job); if (original is null) return null;
        var item = await ReadHistoryNoticeCopyItem(connection, transaction, branch, change, proof.TransferEventId, original, copy, token); if (item is null) return null;
        var inspection = new BranchTransferNoticeInspection(1, change, proof.TransferEventId, original.TableSessionId, copy, original.TargetStationId, item.Status, item.AttemptCount, item.LatestAttempt);
        var history = await ReadHistoryNoticeAttemptsPage(connection, transaction, branch, change, proof.TransferEventId, inspection,
            TableChangeCopyScope("TableChangeCopyAttempts", proof, job, copy), limit, value, token);
        if (value is not null && history.Items.Count == 0) throw new ArgumentException("Missing table change copy attempt continuation.");
        return new(1, branch, now.ToUniversalTime(), kind, id, proof.TableSessionId, proof.BoundaryVersion, proof.PaymentRequestId, change, job, item, history);
    }
}

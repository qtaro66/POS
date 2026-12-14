using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Pos.Contracts.Ordering;

namespace Pos.Branch.Infrastructure.Sqlite;

public sealed record TableChangePrintEvidence(int SchemaVersion, string BranchId, DateTimeOffset AsOf, string SubjectKind,
    string SubjectRequestId, string TableSessionId, long BoundaryVersion, string? PaymentRequestId,
    string ChangeRequestId, string TransferEventId, IReadOnlyList<BranchTransferNoticeInspection> Jobs);
public sealed record TableChangePrintAttempts(int SchemaVersion, string BranchId, DateTimeOffset AsOf, string SubjectKind,
    string SubjectRequestId, string TableSessionId, long BoundaryVersion, string? PaymentRequestId,
    string ChangeRequestId, BranchTransferNoticeAttemptsPage History);

public sealed partial class SqliteTableSessionCommandStore
{
    private static void ValidateTableChangePrint(string kind, string id, string change, string? job = null)
    {
        if (kind is not ("CashSale" or "CancelledBill") || !TableChangeId(id, 256) || !TableChangeId(change, 256) || job is not null && !TableChangeId(job, 128)) throw new ArgumentException("Invalid table change print identity.");
        if (kind == "CancelledBill") ValidateCancelledBillCriteria(new(CommandRequestId: id));
    }
    private static async Task<TableChangePrintEvidence?> ReadTableChangePrintProof(SqliteConnection connection, SqliteTransaction transaction,
        string branch, string kind, string id, string change, DateTimeOffset now, CancellationToken token)
    {
        var root = await ReadTableChangeRoot(connection, transaction, branch, kind, id, token); if (root is null) return null;
        using (var related = TransferItemsPlan.Command(connection, transaction, $"SELECT EXISTS(SELECT 1 FROM change_table_requests entry WHERE {TableChangeScope} AND entry.request_id=$id);", branch))
        {
            related.Parameters.AddWithValue("$session", root.Session); related.Parameters.AddWithValue("$id", change);
            if (Convert.ToInt64(await related.ExecuteScalarAsync(token), CultureInfo.InvariantCulture) != 1) return null;
        }
        var item = await ReadTableChangeItem(connection, transaction, branch, root, change, token);
        var jobs = new List<BranchTransferNoticeInspection>();
        var ids = new List<string>();
        using (var read = TransferItemsPlan.Command(connection, transaction, "SELECT o.print_job_id FROM transfer_notice_outbox o WHERE o.branch_id=$branch AND o.transfer_event_id=$event AND NOT EXISTS(SELECT 1 FROM transfer_notice_reprints r WHERE r.reprint_print_job_id=o.print_job_id) ORDER BY o.target_station_id IS NOT NULL,o.target_station_id,o.print_job_id LIMIT 1002;", branch))
        {
            read.Parameters.AddWithValue("$event", item.TransferEventId); await using var reader = await read.ExecuteReaderAsync(token);
            while (await reader.ReadAsync(token)) ids.Add(reader.GetString(0));
        }
        foreach (var job in ids)
        {
            var inspection = await ReadNoticeInspectionAsync(connection, transaction, branch, change, job, token) ?? throw new InvalidDataException("Missing original table change inspection.");
            if (inspection.TableSessionId != root.Session || inspection.TransferEventId != item.TransferEventId) throw new InvalidDataException("Foreign table change inspection.");
            jobs.Add(inspection);
        }
        return new(1, branch, now.ToUniversalTime(), kind, id, root.Session, root.Version, root.Payment, change, item.TransferEventId, jobs.ToArray());
    }
    public async Task<TableChangePrintEvidence?> ReadTableChangePrintAsync(string branch, string kind, string id, string change,
        DateTimeOffset now, CancellationToken token = default)
    {
        ValidateTableChangePrint(kind, id, change);
        await using var connection = CancelledHistoryConnection(); await connection.OpenAsync(token); await using var transaction = connection.BeginTransaction(deferred: true);
        try { return await ReadTableChangePrintProof(connection, transaction, branch, kind, id, change, now, token); }
        catch (ArgumentException e) { throw new InvalidDataException("Invalid captured table change proof.", e); }
    }
    public async Task<TableChangePrintAttempts?> ReadTableChangePrintAttemptsAsync(string branch, string kind, string id, string change, string job,
        DateTimeOffset now, int limit = 20, string? value = null, CancellationToken token = default)
    {
        ValidateTableChangePrint(kind, id, change, job); if (limit is < 1 or > 50) throw new ArgumentException("Invalid table change attempts limit.");
        await using var connection = CancelledHistoryConnection(); await connection.OpenAsync(token); await using var transaction = connection.BeginTransaction(deferred: true);
        TableChangePrintEvidence? proof;
        try { proof = await ReadTableChangePrintProof(connection, transaction, branch, kind, id, change, now, token); }
        catch (ArgumentException e) { throw new InvalidDataException("Invalid captured table change proof.", e); }
        if (proof is null) return null; var inspection = proof.Jobs.SingleOrDefault(j => j.PrintJobId == job); if (inspection is null) return null;
        if (value is not null)
        {
            if (value.Length is 0 or > 4096 || value.Any(c => !char.IsAsciiLetterOrDigit(c) && c is not ('-' or '_'))) throw new ArgumentException("Invalid table change attempts cursor.");
            var decoded = DecodeNoticeAttemptsCursor(value);
            if (EncodeNoticeAttemptsCursor(decoded) != value) throw new ArgumentException("Noncanonical table change attempts cursor.");
        }
        var scope = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new[] { "TableChangePrintAttempts", branch, kind, id, proof.TableSessionId, proof.BoundaryVersion.ToString(CultureInfo.InvariantCulture), proof.PaymentRequestId, change, proof.TransferEventId, job }))));
        var history = await ReadHistoryNoticeAttemptsPage(connection, transaction, branch, change, proof.TransferEventId, inspection, scope, limit, value, token);
        if (value is not null && history.Items.Count == 0) throw new ArgumentException("Missing table change attempts continuation.");
        return new(1, branch, now.ToUniversalTime(), kind, id, proof.TableSessionId, proof.BoundaryVersion, proof.PaymentRequestId, change, history);
    }
}

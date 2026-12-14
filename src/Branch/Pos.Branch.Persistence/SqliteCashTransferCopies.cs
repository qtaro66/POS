using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Pos.Contracts.Ordering;

namespace Pos.Branch.Infrastructure.Sqlite;

public sealed record CashTransferCopyItem(string CommandRequestId, string ReprintPrintJobId, string EmployeeId, string DeviceId,
    string Reason, bool PrinterInspected, bool DuplicateRiskAccepted, string Resolution, DateTimeOffset QueuedAt,
    string Status, int AttemptCount, BranchTransferNoticeAttemptObservation? LatestAttempt);
public sealed record CashTransferCopiesPage(int SchemaVersion, string BranchId, DateTimeOffset AsOf, string RequestId,
    string TableSessionId, string PaymentRequestId, long PaymentPendingVersion, string TransferRequestId, string TransferEventId,
    string NoticeTableSessionId, string OriginalPrintJobId, string? TargetStationId, int TotalCount,
    IReadOnlyList<CashTransferCopyItem> Items, string? NextCursor);
public sealed record CashTransferCopyAttempts(int SchemaVersion, string BranchId, DateTimeOffset AsOf, string RequestId,
    string TableSessionId, string PaymentRequestId, long PaymentPendingVersion, string TransferRequestId,
    string OriginalPrintJobId, CashTransferCopyItem Copy, BranchTransferNoticeAttemptsPage History);

public sealed partial class SqliteTableSessionCommandStore
{
    private sealed record CashCopyCursor(int Version, string Scope, int Limit, long Cookie, long High, long Before, string Anchor);
    private const string CashCopyScope = """
        r.branch_id=$branch AND (r.original_print_job_id=$job OR EXISTS(SELECT 1 FROM transfer_notice_reprint_audit a
          WHERE a.branch_id=r.branch_id AND a.request_id=r.request_id AND a.original_print_job_id=$job))
        """;
    private static void ValidateHistoryNoticeJob(string job)
    {
        if (string.IsNullOrWhiteSpace(job) || job.Length > 128 || job != job.Trim() || job.Any(char.IsControl)) throw new ArgumentException("Invalid copy job identity.");
    }

    private static async Task<CashTransferCopyItem?> ReadHistoryNoticeCopyItem(SqliteConnection connection, SqliteTransaction transaction,
        string branch, string transfer, string transferEventId, BranchTransferNoticeInspection original, string job, CancellationToken token)
    {
        using (var related = TransferItemsPlan.Command(connection, transaction, $"SELECT EXISTS(SELECT 1 FROM transfer_notice_reprints r WHERE {CashCopyScope} AND r.reprint_print_job_id=$copy);", branch))
        {
            related.Parameters.AddWithValue("$job", original.PrintJobId); related.Parameters.AddWithValue("$copy", job);
            if (Convert.ToInt64(await related.ExecuteScalarAsync(token), CultureInfo.InvariantCulture) != 1)
            {
                using var orphan = TransferItemsPlan.Command(connection, transaction, "SELECT EXISTS(SELECT 1 FROM transfer_notice_reprint_audit WHERE branch_id=$branch AND original_print_job_id=$job AND reprint_print_job_id=$copy);", branch);
                orphan.Parameters.AddWithValue("$job", original.PrintJobId); orphan.Parameters.AddWithValue("$copy", job);
                if (Convert.ToInt64(await orphan.ExecuteScalarAsync(token), CultureInfo.InvariantCulture) != 0) throw new InvalidDataException("Detached copy audit.");
                return null;
            }
        }
        var saved = await NoticeReprintRecords.ReadAsync(connection, transaction, branch, null, job, token) ?? throw new InvalidDataException("Missing notice copy binding.");
        var command = saved.Command; var receipt = saved.Receipt;
        if (receipt.OriginalPrintJobId != original.PrintJobId || receipt.ReprintPrintJobId != job || receipt.TransferEventId != transferEventId ||
            receipt.TableSessionId != original.TableSessionId || receipt.TargetStationId != original.TargetStationId || receipt.MoveRequestId != transfer ||
            !Guid.TryParseExact(command.CommandRequestId, "D", out var id) || id.ToString("D") != command.CommandRequestId ||
            new[] { command.EmployeeId, command.DeviceId }.Any(v => string.IsNullOrWhiteSpace(v) || v.Length > 256 || v != v.Trim() || v.Any(char.IsControl)) ||
            string.IsNullOrWhiteSpace(command.Reason) || command.Reason.Length > 4096 || command.Reason.Any(c => char.IsControl(c) && c is not ('\r' or '\n' or '\t')))
            throw new InvalidDataException("Foreign or invalid notice copy facts.");
        var observation = await ReadNoticeInspectionAsync(connection, transaction, branch, transfer, job, token) ?? throw new InvalidDataException("Missing notice copy observation.");
        if (observation.TransferEventId != transferEventId || observation.TableSessionId != original.TableSessionId || observation.TargetStationId != original.TargetStationId)
            throw new InvalidDataException("Foreign notice copy observation.");
        return new(command.CommandRequestId, job, command.EmployeeId, command.DeviceId, command.Reason, command.PrinterInspected,
            command.DuplicateRiskAccepted, "DuplicateRiskAccepted", command.QueuedAt, observation.Status, observation.AttemptCount, observation.LatestAttempt);
    }

    public async Task<CashTransferCopiesPage?> ReadCashTransferCopiesAsync(string branch, string cash, string transfer, string job,
        DateTimeOffset now, int limit = 20, string? value = null, CancellationToken token = default)
    {
        ValidateCashTransferPrint(cash, transfer); ValidateHistoryNoticeJob(job);
        if (limit is < 1 or > 50) throw new ArgumentException("Invalid notice copy limit.");
        await using var connection = CancelledHistoryConnection(); await connection.OpenAsync(token); await using var transaction = connection.BeginTransaction(deferred: true);
        var proof = await ReadCashTransferPrintProof(connection, transaction, branch, cash, transfer, now, token); if (proof is null) return null;
        var original = proof.Jobs.SingleOrDefault(j => j.PrintJobId == job); if (original is null) return null;
        var scope = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new[] { "CashTransferCopies", branch, cash, proof.TableSessionId, proof.PaymentRequestId, transfer, job }))));
        var page = await ReadHistoryNoticeCopies(connection, transaction, branch, transfer, proof.TransferEventId, original, scope, limit, value, token);
        return new(1, branch, now.ToUniversalTime(), cash, proof.TableSessionId, proof.PaymentRequestId, proof.PaymentPendingVersion, transfer,
            proof.TransferEventId, original.TableSessionId, job, original.TargetStationId, page.TotalCount, page.Items, page.NextCursor);
    }

    private sealed record NoticeCopyHistoryPage(int TotalCount, IReadOnlyList<CashTransferCopyItem> Items, string? NextCursor);
    private static async Task<NoticeCopyHistoryPage> ReadHistoryNoticeCopies(SqliteConnection connection, SqliteTransaction transaction,
        string branch, string transfer, string transferEventId, BranchTransferNoticeInspection original, string scope,
        int limit, string? value, CancellationToken token)
    {
        var job = original.PrintJobId;
        SqliteCommand Query(string sql) { var read = TransferItemsPlan.Command(connection, transaction, sql, branch); read.Parameters.AddWithValue("$job", job); return read; }
        using (var orphans = Query("SELECT EXISTS(SELECT 1 FROM transfer_notice_reprint_audit a WHERE a.branch_id=$branch AND a.original_print_job_id=$job AND NOT EXISTS(SELECT 1 FROM transfer_notice_reprints r WHERE r.branch_id=a.branch_id AND r.request_id=a.request_id AND r.reprint_print_job_id=a.reprint_print_job_id));"))
        {
            if (Convert.ToInt64(await orphans.ExecuteScalarAsync(token), CultureInfo.InvariantCulture) != 0) throw new InvalidDataException("Detached copy audit.");
        }
        using var schema = Query("PRAGMA schema_version;"); var cookie = Convert.ToInt64(await schema.ExecuteScalarAsync(token), CultureInfo.InvariantCulture);
        CashCopyCursor? cursor = null;
        if (value is not null)
        {
            try
            {
                if (value.Length is 0 or > 4096 || value.Any(c => !char.IsAsciiLetterOrDigit(c) && c is not ('-' or '_'))) throw new ArgumentException();
                cursor = JsonSerializer.Deserialize<CashCopyCursor>(Convert.FromBase64String(value.Replace('-', '+').Replace('_', '/') + new string('=', (4 - value.Length % 4) % 4))) ?? throw new ArgumentException();
                if (EncodeCashCopy(cursor) != value || cursor.Version != 1 || cursor.Scope != scope || cursor.Limit != limit || cursor.Cookie != cookie || cursor.Before < 1 || cursor.High < cursor.Before || string.IsNullOrWhiteSpace(cursor.Anchor)) throw new ArgumentException();
            }
            catch (Exception error) when (error is ArgumentException or JsonException or FormatException) { throw new ArgumentException("Invalid cash copy cursor.", error); }
        }
        long high;
        if (cursor is not null)
        {
            high = cursor.High; using var anchors = Query($"SELECT EXISTS(SELECT 1 FROM transfer_notice_reprints r WHERE {CashCopyScope} AND r.rowid=$before AND r.request_id=$anchor)+EXISTS(SELECT 1 FROM transfer_notice_reprints r WHERE {CashCopyScope} AND r.rowid=$high);");
            anchors.Parameters.AddWithValue("$before", cursor.Before); anchors.Parameters.AddWithValue("$anchor", cursor.Anchor); anchors.Parameters.AddWithValue("$high", high);
            if (Convert.ToInt64(await anchors.ExecuteScalarAsync(token), CultureInfo.InvariantCulture) != 2) throw new ArgumentException("Missing notice copy anchors.");
        }
        else { using var maximum = Query($"SELECT COALESCE(MAX(r.rowid),0) FROM transfer_notice_reprints r WHERE {CashCopyScope};"); high = Convert.ToInt64(await maximum.ExecuteScalarAsync(token), CultureInfo.InvariantCulture); }
        using var count = Query($"SELECT COUNT(*) FROM transfer_notice_reprints r WHERE {CashCopyScope} AND r.rowid<=$high;"); count.Parameters.AddWithValue("$high", high); var total = checked((int)Convert.ToInt64(await count.ExecuteScalarAsync(token), CultureInfo.InvariantCulture));
        var rows = new List<(long Row, string Request, string Job)>();
        using (var read = Query($"SELECT r.rowid,r.request_id,r.reprint_print_job_id FROM transfer_notice_reprints r WHERE {CashCopyScope} AND r.rowid<=$high AND ($before IS NULL OR r.rowid<$before) ORDER BY r.rowid DESC LIMIT $limit;"))
        {
            read.Parameters.AddWithValue("$high", high); read.Parameters.AddWithValue("$before", (object?)cursor?.Before ?? DBNull.Value); read.Parameters.AddWithValue("$limit", limit + 1);
            await using var reader = await read.ExecuteReaderAsync(token); while (await reader.ReadAsync(token)) rows.Add((reader.GetInt64(0), reader.GetString(1), reader.GetString(2)));
        }
        var items = new List<CashTransferCopyItem>();
        foreach (var row in rows) items.Add(await ReadHistoryNoticeCopyItem(connection, transaction, branch, transfer, transferEventId, original, row.Job, token) ?? throw new InvalidDataException("Missing selected copy."));
        string? next = null;
        if (items.Count > limit) { items.RemoveAt(items.Count - 1); var last = rows[limit - 1]; next = EncodeCashCopy(new(1, scope, limit, cookie, high, last.Row, last.Request)); }
        return new(total, items.ToArray(), next);
    }

    public async Task<CashTransferCopyAttempts?> ReadCashTransferCopyAttemptsAsync(string branch, string cash, string transfer, string originalJob,
        string copyJob, DateTimeOffset now, int limit = 20, string? value = null, CancellationToken token = default)
    {
        ValidateCashTransferPrint(cash, transfer); ValidateHistoryNoticeJob(originalJob); ValidateHistoryNoticeJob(copyJob);
        if (limit is < 1 or > 50) throw new ArgumentException("Invalid copy attempt limit.");
        await using var connection = CancelledHistoryConnection(); await connection.OpenAsync(token); await using var transaction = connection.BeginTransaction(deferred: true);
        var proof = await ReadCashTransferPrintProof(connection, transaction, branch, cash, transfer, now, token); if (proof is null) return null;
        var original = proof.Jobs.SingleOrDefault(j => j.PrintJobId == originalJob); if (original is null) return null;
        var copy = await ReadHistoryNoticeCopyItem(connection, transaction, branch, transfer, proof.TransferEventId, original, copyJob, token); if (copy is null) return null;
        var inspection = new BranchTransferNoticeInspection(1, transfer, proof.TransferEventId, original.TableSessionId, copyJob, original.TargetStationId, copy.Status, copy.AttemptCount, copy.LatestAttempt);
        var scope = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new[] { "CashTransferCopyAttempts", branch, cash, proof.TableSessionId, proof.PaymentRequestId, transfer, originalJob, copyJob }))));
        var history = await ReadHistoryNoticeAttemptsPage(connection, transaction, branch, transfer, proof.TransferEventId, inspection, scope, limit, value, token);
        return new(1, branch, now.ToUniversalTime(), cash, proof.TableSessionId, proof.PaymentRequestId, proof.PaymentPendingVersion, transfer, originalJob, copy, history);
    }

    private static string EncodeCashCopy(CashCopyCursor cursor) => Convert.ToBase64String(JsonSerializer.SerializeToUtf8Bytes(cursor)).TrimEnd('=').Replace('+', '-').Replace('/', '_');
}

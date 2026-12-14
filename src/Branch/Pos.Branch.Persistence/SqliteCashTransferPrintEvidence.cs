using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Pos.Contracts.Ordering;
using Pos.Domain.Billing;
using Pos.Printing.Abstractions;

namespace Pos.Branch.Infrastructure.Sqlite;

public sealed record CashTransferPrintEvidence(int SchemaVersion, string BranchId, DateTimeOffset AsOf, string RequestId,
    string TableSessionId, string PaymentRequestId, long PaymentPendingVersion, string TransferRequestId, string TransferEventId,
    IReadOnlyList<BranchTransferNoticeInspection> Jobs);
public sealed record CashTransferPrintAttempts(int SchemaVersion, string BranchId, DateTimeOffset AsOf, string RequestId,
    string TableSessionId, string PaymentRequestId, long PaymentPendingVersion, string TransferRequestId,
    BranchTransferNoticeAttemptsPage History);

public sealed partial class SqliteTableSessionCommandStore
{
    public async Task<CashTransferPrintEvidence?> ReadCashTransferPrintAsync(string branch, string cash, string transfer,
        DateTimeOffset now, CancellationToken token = default)
    {
        ValidateCashTransferPrint(cash, transfer);
        await using var connection = CancelledHistoryConnection(); await connection.OpenAsync(token);
        await using var transaction = connection.BeginTransaction(deferred: true);
        return await ReadCashTransferPrintProof(connection, transaction, branch, cash, transfer, now, token);
    }

    private static void ValidateCashTransferPrint(string cash, string transfer)
    {
        if (string.IsNullOrWhiteSpace(cash) || cash.Length > 256 || cash != cash.Trim() || cash.Any(char.IsControl) ||
            !Guid.TryParseExact(transfer, "D", out var id) || id.ToString("D") != transfer) throw new ArgumentException("Invalid cash transfer identity.");
    }

    private static async Task<CashTransferPrintEvidence?> ReadCashTransferPrintProof(SqliteConnection connection, SqliteTransaction transaction,
        string branch, string cash, string transfer, DateTimeOffset now, CancellationToken token)
    {
        var subject = await SqliteTableSessionCommandTransaction.ReadCapturedCashSubject(connection, transaction, branch, cash, token);
        if (subject is null) return null;
        var (session, payment, version) = subject.Value;
        var documents = await ReadHistoryTransferPrintDocuments(connection, transaction, branch, transfer, session, version, null, token);
        return documents is null ? null : new(1, branch, now.ToUniversalTime(), cash, session, payment, version, transfer, documents.TransferEventId, documents.Jobs);
    }

    private sealed record TransferPrintDocuments(string TransferEventId, IReadOnlyList<BranchTransferNoticeInspection> Jobs);
    private static async Task<TransferPrintDocuments?> ReadHistoryTransferPrintDocuments(SqliteConnection connection, SqliteTransaction transaction,
        string branch, string transfer, string session, long boundaryVersion, IReadOnlyDictionary<string, int>? capturedQuantities, CancellationToken token)
    {
        SqliteCommand Query(string sql) => TransferItemsPlan.Command(connection, transaction, sql, branch);
        using (var related = Query("""
            SELECT EXISTS(SELECT 1 FROM transfer_items_commands t WHERE t.branch_id=$branch AND t.request_id=$transfer AND
              (json_extract(t.request_json,'$.SourceSessionId')=$session OR json_extract(t.request_json,'$.DestinationSessionId')=$session OR
              EXISTS(SELECT 1 FROM table_session_audit a WHERE a.branch_id=t.branch_id AND a.request_id=t.request_id AND a.table_session_id=$session AND a.action='TransferItems')));
            """))
        {
            related.Parameters.AddWithValue("$transfer", transfer); related.Parameters.AddWithValue("$session", session);
            if (Convert.ToInt64(await related.ExecuteScalarAsync(token), CultureInfo.InvariantCulture) != 1) return null;
        }
        var saved = await ReadTransferItemsRecordAsync(connection, transaction, branch, transfer, token) ?? throw new InvalidDataException("Missing transfer proof.");
        var receipt = saved.Receipt; var preview = receipt.Preview;
        if ((preview.SourceSessionId != session && preview.DestinationSessionId != session) ||
            (preview.SourceSessionId == session ? receipt.SourceVersion : receipt.DestinationVersion) >= boundaryVersion) throw new InvalidDataException("Invalid transfer boundary.");
        if (capturedQuantities is not null) foreach (var line in preview.Lines)
        {
            var outgoing = preview.SourceSessionId == session; var key = outgoing ? line.SourceOrderLineId : line.DestinationOrderLineId;
            if (!capturedQuantities.TryGetValue(key, out var quantity) || (outgoing ? line.AvailableQuantity > quantity : line.MovedQuantity != quantity)) throw new InvalidDataException("Contradictory finalized transfer line.");
        }
        var request = JsonSerializer.Deserialize<BranchTransferItemsRequest>(saved.RequestJson) ?? throw new InvalidDataException("Missing transfer request.");
        TransferNoticeEvent captured; string eventId;
        using (var read = Query("SELECT transfer_event_id,table_session_id,source_table_id,destination_table_id,event_schema_version,event_json,created_at FROM transfer_notice_events WHERE branch_id=$branch AND request_id=$transfer;"))
        {
            read.Parameters.AddWithValue("$transfer", transfer); await using var reader = await read.ExecuteReaderAsync(token);
            if (!await reader.ReadAsync(token)) throw new InvalidDataException("Missing original transfer notice.");
            eventId = reader.GetString(0); if (!System.Text.RegularExpressions.Regex.IsMatch(eventId, @"^TRF-[0-9]{6,}$", System.Text.RegularExpressions.RegexOptions.CultureInvariant)) throw new InvalidDataException("Invalid transfer event identifier."); var json = reader.GetString(5);
            if (Encoding.UTF8.GetByteCount(json) > 2_097_152) throw new InvalidDataException("Oversize transfer event.");
            captured = JsonSerializer.Deserialize<TransferNoticeEvent>(json) ?? throw new InvalidDataException("Missing notice event.");
            if (captured.Context is null || captured.Lines is null || captured.Lines.Any(line => line is null) || reader.GetInt32(4) != 1 ||
                reader.GetString(1) != preview.SourceSessionId || reader.GetString(2) != preview.SourceTableId || reader.GetString(3) != preview.DestinationTableId ||
                NoticeInspectionTime(reader.GetString(6)) != receipt.CommittedAt || JsonSerializer.Serialize(captured) != json ||
                captured.Context != new TransferNoticeContext(eventId, branch, "TransferItems", preview.SourceSessionId, preview.DestinationSessionId,
                    preview.SourceTableId, preview.DestinationTableId, receipt.CommittedAt, request.Reason, saved.Employee, saved.Device))
                throw new InvalidDataException("Uncorrelated transfer notice.");
        }
        var originals = new Dictionary<string, OrderLineSnapshot>(StringComparer.Ordinal);
        using (var read = Query("SELECT source_line_id,original_snapshot_json FROM transfer_items_lines WHERE branch_id=$branch AND request_id=$transfer;"))
        {
            read.Parameters.AddWithValue("$transfer", transfer); await using var reader = await read.ExecuteReaderAsync(token);
            while (await reader.ReadAsync(token)) originals.Add(reader.GetString(0), JsonSerializer.Deserialize<OrderLineSnapshot>(reader.GetString(1)) ?? throw new InvalidDataException());
        }
        if (captured.Lines.Count != request.Items.Count) throw new InvalidDataException("Incomplete notice lines.");
        foreach (var line in captured.Lines)
        {
            var selected = request.Items.SingleOrDefault(item => item.OrderLineId == line.OrderLineId);
            if (selected is null || !originals.TryGetValue(line.OrderLineId, out var original) || original.Options is null || original.Options.Any(option => option is null) ||
                line.DisplayName != original.DisplayName || line.Comment != original.Comment || line.OriginalQuantity != original.Quantity ||
                line.MovedQuantity != selected.Quantity || line.NotifyQuantity != selected.NotifyQuantity ||
                JsonSerializer.Serialize(line.Options) != JsonSerializer.Serialize(original.Options.Select(option => new TransferNoticeOption(option.DisplayName, option.QuantityPerItem)).ToArray()))
                throw new InvalidDataException("Contradictory notice lineage.");
        }
        var plan = TransferNoticeDocuments.Create(captured.Context, captured.Lines.Select(line => new TransferNoticeItem(line.OrderLineId, line.DisplayName,
            line.OriginalQuantity, line.MovedQuantity, line.Options, line.Comment, line.ProductionStationId, line.ProductionStationName, line.NotifyQuantity)).ToArray());
        if (JsonSerializer.Serialize(plan.Event) != JsonSerializer.Serialize(captured) || plan.Documents.Count > 1001) throw new InvalidDataException("Invalid notice plan.");
        var jobs = new List<(string Id, string? Station)>();
        using (var read = Query("""
            SELECT o.print_job_id,o.target_station_id,o.document_key,o.content_schema_version,o.content_json,o.content_sha256,o.created_at
            FROM transfer_notice_outbox o WHERE o.branch_id=$branch AND o.transfer_event_id=$event AND
              NOT EXISTS(SELECT 1 FROM transfer_notice_reprints r WHERE r.reprint_print_job_id=o.print_job_id)
            ORDER BY o.target_station_id IS NOT NULL,o.target_station_id,o.print_job_id LIMIT 1002;
            """))
        {
            read.Parameters.AddWithValue("$event", eventId); await using var reader = await read.ExecuteReaderAsync(token);
            while (await reader.ReadAsync(token))
            {
                var jobId = reader.GetString(0); if (string.IsNullOrWhiteSpace(jobId) || jobId.Length > 128 || jobId != jobId.Trim() || jobId.Any(char.IsControl)) throw new InvalidDataException("Invalid original notice job identity.");
                var station = reader.IsDBNull(1) ? null : reader.GetString(1); var expected = plan.Documents.SingleOrDefault(document => document.Content.TargetStationId == station);
                if (expected is null || reader.GetString(2) != expected.DocumentKey || reader.GetInt32(3) != 1 || reader.GetString(4) != expected.ContentJson ||
                    reader.GetString(5) != expected.ContentSha256 || NoticeInspectionTime(reader.GetString(6)) != receipt.CommittedAt || jobs.Any(job => job.Station == station))
                    throw new InvalidDataException("Uncorrelated original notice job.");
                jobs.Add((reader.GetString(0), station));
            }
        }
        if (jobs.Count != plan.Documents.Count) throw new InvalidDataException("Incomplete original notice jobs.");
        var inspections = new List<BranchTransferNoticeInspection>();
        foreach (var job in jobs)
        {
            var inspection = await ReadNoticeInspectionAsync(connection, transaction, branch, transfer, job.Id, token) ?? throw new InvalidDataException("Missing notice inspection.");
            if (inspection.TableSessionId != preview.SourceSessionId || inspection.TransferEventId != eventId || inspection.TargetStationId != job.Station) throw new InvalidDataException("Foreign notice inspection.");
            inspections.Add(inspection);
        }
        return new(eventId, inspections.ToArray());
    }

    public async Task<CashTransferPrintAttempts?> ReadCashTransferPrintAttemptsAsync(string branch, string cash, string transfer, string job,
        DateTimeOffset now, int limit = 20, string? value = null, CancellationToken token = default)
    {
        ValidateCashTransferPrint(cash, transfer);
        if (string.IsNullOrWhiteSpace(job) || job.Length > 128 || job != job.Trim() || job.Any(char.IsControl) || limit is < 1 or > 50) throw new ArgumentException("Invalid notice history criteria.");
        await using var connection = CancelledHistoryConnection(); await connection.OpenAsync(token); await using var transaction = connection.BeginTransaction(deferred: true);
        var proof = await ReadCashTransferPrintProof(connection, transaction, branch, cash, transfer, now, token); if (proof is null) return null;
        var inspection = proof.Jobs.SingleOrDefault(item => item.PrintJobId == job); if (inspection is null) return null;
        var scope = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new[] { "CashTransferPrintAttempts", branch, cash, proof.TableSessionId, proof.PaymentRequestId, transfer, job }))));
        var history = await ReadHistoryNoticeAttemptsPage(connection, transaction, branch, transfer, proof.TransferEventId, inspection, scope, limit, value, token);
        return new(1, branch, now.ToUniversalTime(), cash, proof.TableSessionId, proof.PaymentRequestId, proof.PaymentPendingVersion, transfer, history);
    }

    private static async Task<BranchTransferNoticeAttemptsPage> ReadHistoryNoticeAttemptsPage(SqliteConnection connection, SqliteTransaction transaction,
        string branch, string transfer, string transferEventId, BranchTransferNoticeInspection inspection, string scope,
        int limit, string? value, CancellationToken token)
    {
        var job = inspection.PrintJobId;
        SqliteCommand Query(string sql) { var command = TransferItemsPlan.Command(connection, transaction, sql, branch); command.Parameters.AddWithValue("$job", job); return command; }
        using var schema = Query("PRAGMA schema_version;"); var cookie = Convert.ToInt32(await schema.ExecuteScalarAsync(token), CultureInfo.InvariantCulture);
        using var maximum = Query("SELECT COALESCE(MAX(rowid),0) FROM transfer_notice_attempts WHERE print_job_id=$job;"); var currentHigh = Convert.ToInt64(await maximum.ExecuteScalarAsync(token), CultureInfo.InvariantCulture);
        var cursor = value is null ? null : value.Length is > 0 and <= 4096 && value.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_') ? DecodeNoticeAttemptsCursor(value) : throw new ArgumentException("Invalid notice history cursor.");
        if (cursor is not null)
        {
            if (cursor.Version != 1 || cursor.Scope != scope || cursor.Limit != limit || cursor.Cookie != cookie || cursor.High < 1 || cursor.High > currentHigh || cursor.Before < 1 || cursor.Before > cursor.High) throw new ArgumentException("Foreign notice history cursor.");
            using var anchors = Query("SELECT COUNT(*) FROM transfer_notice_attempts WHERE print_job_id=$job AND rowid IN ($high,$before);"); anchors.Parameters.AddWithValue("$high", cursor.High); anchors.Parameters.AddWithValue("$before", cursor.Before);
            if (Convert.ToInt64(await anchors.ExecuteScalarAsync(token), CultureInfo.InvariantCulture) != (cursor.High == cursor.Before ? 1 : 2)) throw new ArgumentException("Missing notice history anchors.");
        }
        var high = cursor?.High ?? currentHigh;
        using var count = Query("SELECT COUNT(*) FROM transfer_notice_attempts WHERE print_job_id=$job AND rowid<=$high;"); count.Parameters.AddWithValue("$high", high); var total = checked((int)Convert.ToInt64(await count.ExecuteScalarAsync(token), CultureInfo.InvariantCulture));
        var rows = new List<(long Row, BranchTransferNoticeAttemptObservation Attempt)>();
        using (var read = Query("SELECT rowid,attempt_id,status,started_at,first_byte_at,finished_at,automatic_retry_allowed FROM transfer_notice_attempts WHERE print_job_id=$job AND rowid<=$high AND ($before IS NULL OR rowid<$before) ORDER BY rowid DESC LIMIT $limit;"))
        {
            read.Parameters.AddWithValue("$high", high); read.Parameters.AddWithValue("$before", (object?)cursor?.Before ?? DBNull.Value); read.Parameters.AddWithValue("$limit", limit + 1);
            await using var reader = await read.ExecuteReaderAsync(token); while (await reader.ReadAsync(token)) rows.Add((reader.GetInt64(0), ReadNoticeAttemptObservation(reader, 1)));
        }
        string? next = null;
        if (rows.Count > limit) { rows.RemoveAt(rows.Count - 1); next = EncodeNoticeAttemptsCursor(new(1, scope, limit, cookie, high, rows[^1].Row)); }
        return new(1, transfer, transferEventId, inspection.TableSessionId, job, inspection.TargetStationId, total, rows.Select(row => row.Attempt).ToArray(), next);
    }
}

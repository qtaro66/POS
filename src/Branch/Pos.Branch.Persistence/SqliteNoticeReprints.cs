using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.Data.Sqlite;
using Pos.Contracts.Ordering;

namespace Pos.Branch.Infrastructure.Sqlite;

public sealed record NoticeReprintCommand(string CommandRequestId, string MoveRequestId, string OriginalPrintJobId,
    string DeviceId, string EmployeeId, string Reason, bool PrinterInspected, bool DuplicateRiskAccepted, DateTimeOffset QueuedAt);
public sealed class NoticeReprintConflictException : InvalidOperationException;
public sealed class NoticeReprintStateException : InvalidOperationException;

internal static class NoticeReprintRecords
{
    internal static readonly JsonSerializerOptions Json = new() { RespectRequiredConstructorParameters = true, UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow };
    internal static string Key(string branch, string request) => "notice-copy:" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new[] { branch, request }))));
    internal static async Task<(NoticeReprintCommand Command, BranchTransferNoticeReprintReceipt Receipt)?> ReadAsync(
        string path, string branch, string? request, string? job, CancellationToken token)
    {
        await using var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = path, Mode = SqliteOpenMode.ReadOnly, Pooling = false }.ToString());
        await connection.OpenAsync(token);
        return await ReadAsync(connection, null, branch, request, job, token);
    }

    internal static async Task<(NoticeReprintCommand Command, BranchTransferNoticeReprintReceipt Receipt)?> ReadAsync(
        SqliteConnection connection, SqliteTransaction? transaction, string branch, string? request, string? job, CancellationToken token)
    {
        using var query = connection.CreateCommand(); query.Transaction = transaction;
        query.CommandText = """
            SELECT r.command_json,r.receipt_json,r.request_id,r.move_request_id,r.original_print_job_id,r.reprint_print_job_id,
                r.device_id,r.employee_id,r.reason,r.created_at,r.printer_inspected,r.duplicate_risk_accepted,
                c.document_key,c.content_json,c.content_sha256,c.transfer_event_id,c.target_station_id,c.created_at,
                e.table_session_id,a.device_id,a.employee_id,a.reason,a.original_print_job_id,a.reprint_print_job_id,a.created_at,a.resolution,
                o.content_json,o.content_sha256,o.transfer_event_id,o.target_station_id,
                EXISTS(SELECT 1 FROM transfer_notice_reprints parent WHERE parent.reprint_print_job_id=o.print_job_id),c.content_schema_version,o.content_schema_version
            FROM transfer_notice_reprints r
            LEFT JOIN transfer_notice_outbox c ON c.print_job_id=r.reprint_print_job_id AND c.branch_id=r.branch_id
            LEFT JOIN transfer_notice_outbox o ON o.print_job_id=r.original_print_job_id AND o.branch_id=r.branch_id
            LEFT JOIN transfer_notice_events e ON e.branch_id=r.branch_id AND e.request_id=r.move_request_id AND e.transfer_event_id=o.transfer_event_id
            LEFT JOIN transfer_notice_reprint_audit a ON a.branch_id=r.branch_id AND a.request_id=r.request_id
            WHERE r.branch_id=$branch AND ($request IS NULL OR r.request_id=$request) AND ($job IS NULL OR r.reprint_print_job_id=$job)
            ;
            """;
        query.Parameters.AddWithValue("$branch", branch); query.Parameters.AddWithValue("$request", (object?)request ?? DBNull.Value); query.Parameters.AddWithValue("$job", (object?)job ?? DBNull.Value);
        await using var reader = await query.ExecuteReaderAsync(token);
        if (!await reader.ReadAsync(token)) return null;
        if (Enumerable.Range(0, 33).Where(index => index is not (16 or 29)).Any(reader.IsDBNull)) throw new InvalidDataException("Incomplete copy binding.");
        var command = JsonSerializer.Deserialize<NoticeReprintCommand>(reader.GetString(0), Json) ?? throw new InvalidDataException("Missing copy command.");
        var receipt = JsonSerializer.Deserialize<BranchTransferNoticeReprintReceipt>(reader.GetString(1), Json) ?? throw new InvalidDataException("Missing copy receipt.");
        var time = command.QueuedAt.ToString("O", CultureInfo.InvariantCulture);
        var expected = new[] { command.CommandRequestId, command.MoveRequestId, command.OriginalPrintJobId, receipt.ReprintPrintJobId,
            command.DeviceId, command.EmployeeId, command.Reason, time };
        if (JsonSerializer.Serialize(command) != reader.GetString(0) || JsonSerializer.Serialize(receipt) != reader.GetString(1) ||
            expected.Where((value, index) => value != reader.GetString(index + 2)).Any() || reader.GetInt64(10) != 1 || reader.GetInt64(11) != 1 ||
            !command.PrinterInspected || !command.DuplicateRiskAccepted || receipt.SchemaVersion != 1 || receipt.BranchId != branch ||
            receipt.CommandRequestId != command.CommandRequestId || receipt.MoveRequestId != command.MoveRequestId || receipt.OriginalPrintJobId != command.OriginalPrintJobId ||
            receipt.ReprintPrintJobId != Key(branch, command.CommandRequestId) || reader.GetString(12) != receipt.ReprintPrintJobId ||
            receipt.TransferEventId != reader.GetString(15) || receipt.TargetStationId != (reader.IsDBNull(16) ? null : reader.GetString(16)) ||
            reader.GetString(17) != time || receipt.TableSessionId != reader.GetString(18) || receipt.QueuedAt != command.QueuedAt ||
            reader.GetString(19) != command.DeviceId || reader.GetString(20) != command.EmployeeId || reader.GetString(21) != command.Reason ||
            reader.GetString(22) != command.OriginalPrintJobId || reader.GetString(23) != receipt.ReprintPrintJobId || reader.GetString(24) != time || reader.GetString(25) != "DuplicateRiskAccepted" ||
            reader.GetString(13) != reader.GetString(26) || reader.GetString(14) != reader.GetString(27) || reader.GetString(15) != reader.GetString(28) ||
            receipt.TargetStationId != (reader.IsDBNull(29) ? null : reader.GetString(29)) || reader.GetInt64(30) != 0 ||
            command.QueuedAt == default || command.QueuedAt.Offset != TimeSpan.Zero || reader.GetInt64(31) != 1 || reader.GetInt64(32) != 1)
            throw new InvalidDataException("Invalid copy record binding.");
        return (command, receipt);
    }
}

public sealed partial class SqliteTableSessionCommandStore
{
    public Task<BranchTransferNoticeReprintReceipt?> WriteNoticeReprintAsync(string branch, NoticeReprintCommand command, CancellationToken token = default) =>
        ExecuteAtomicallyAsync((transaction, cancellation) => ((SqliteTableSessionCommandTransaction)transaction).WriteNoticeReprintAsync(branch, command, cancellation), token);

    public async Task<BranchTransferNoticeReprintStatus?> ReadNoticeReprintAsync(string branch, string request, string employee, string device, CancellationToken token = default)
    {
        var recorded = await NoticeReprintRecords.ReadAsync(_connections.DatabasePath, branch, request, null, token);
        if (recorded is null || recorded.Value.Command.EmployeeId != employee || recorded.Value.Command.DeviceId != device) return null;
        var receipt = recorded.Value.Receipt;
        var inspection = await ReadTransferNoticeInspectionAsync(branch, receipt.MoveRequestId, receipt.ReprintPrintJobId, token)
            ?? throw new InvalidDataException("Missing notice copy job.");
        return new(receipt, inspection.Status, inspection.AttemptCount);
    }
}

internal sealed partial class SqliteTableSessionCommandTransaction
{
    internal async Task<BranchTransferNoticeReprintReceipt?> WriteNoticeReprintAsync(string branch, NoticeReprintCommand command, CancellationToken token)
    {
        foreach (var id in new[] { branch, command.MoveRequestId, command.DeviceId, command.EmployeeId }) ValidateReportId(id);
        ProductionIdentifier(command.OriginalPrintJobId, 1024); RequireClosingReportUtc(command.QueuedAt);
        if (!Guid.TryParseExact(command.CommandRequestId, "D", out var guid) || guid.ToString("D") != command.CommandRequestId ||
            !command.PrinterInspected || !command.DuplicateRiskAccepted || string.IsNullOrWhiteSpace(command.Reason) || command.Reason.Length > 4096 ||
            command.Reason.Any(c => char.IsControl(c) && c is not ('\r' or '\n' or '\t'))) throw new ArgumentException("Invalid notice copy request.");
        var path = _connection.DataSource;
        var prior = await NoticeReprintRecords.ReadAsync(path, branch, command.CommandRequestId, null, token);
        if (prior is not null)
        {
            if (prior.Value.Command with { QueuedAt = command.QueuedAt } != command) throw new NoticeReprintConflictException();
            return prior.Value.Receipt;
        }
        using (var collision = CreateCommand("""
            SELECT 1 FROM command_receipts WHERE branch_id=$branch AND request_id=$request
            UNION ALL SELECT 1 FROM cash_sales WHERE branch_id=$branch AND request_id=$request
            UNION ALL SELECT 1 FROM store_lifecycle_commands WHERE branch_id=$branch AND request_id=$request
            UNION ALL SELECT 1 FROM kitchen_reprint_requests WHERE branch_id=$branch AND request_id=$request LIMIT 1;
            """))
        {
            collision.Parameters.AddWithValue("$branch", branch); collision.Parameters.AddWithValue("$request", command.CommandRequestId);
            if (await collision.ExecuteScalarAsync(token) is not null) throw new NoticeReprintConflictException();
        }
        using var source = CreateCommand("""
            SELECT o.transfer_event_id,o.target_station_id,o.content_json,o.content_sha256,e.table_session_id,o.status,
                (SELECT status FROM transfer_notice_attempts a WHERE a.print_job_id=o.print_job_id ORDER BY rowid DESC LIMIT 1)
            FROM transfer_notice_events e JOIN transfer_notice_outbox o USING(branch_id,transfer_event_id)
            WHERE e.branch_id=$branch AND e.request_id=$move AND o.print_job_id=$job
              AND NOT EXISTS(SELECT 1 FROM transfer_notice_reprints r WHERE r.reprint_print_job_id=o.print_job_id);
            """);
        source.Parameters.AddWithValue("$branch", branch); source.Parameters.AddWithValue("$move", command.MoveRequestId); source.Parameters.AddWithValue("$job", command.OriginalPrintJobId);
        string transfer, json, hash, session; string? station;
        await using (var reader = await source.ExecuteReaderAsync(token))
        {
            if (!await reader.ReadAsync(token)) return null;
            if (reader.GetString(5) != "Unknown" || reader.IsDBNull(6) || reader.GetString(6) != "Unknown") throw new NoticeReprintStateException();
            transfer = reader.GetString(0); station = reader.IsDBNull(1) ? null : reader.GetString(1); json = reader.GetString(2); hash = reader.GetString(3); session = reader.GetString(4);
        }
        // Canonical original source validation does not authorize or execute transport.
        await new SqliteTransferNoticeContentSource(path).ReadAsync(branch, command.OriginalPrintJobId, token);
        var job = NoticeReprintRecords.Key(branch, command.CommandRequestId);
        var receipt = new BranchTransferNoticeReprintReceipt(1, branch, command.CommandRequestId, command.MoveRequestId, session, command.OriginalPrintJobId, job, transfer, station, command.QueuedAt);
        using var write = CreateCommand("""
            INSERT INTO transfer_notice_outbox(print_job_id,branch_id,transfer_event_id,document_key,target_station_id,content_schema_version,content_json,content_sha256,status,created_at)
            VALUES($copy,$branch,$transfer,$copy,$station,1,$json,$hash,'PrintQueued',$time);
            INSERT INTO transfer_notice_reprints(branch_id,request_id,original_print_job_id,reprint_print_job_id,move_request_id,device_id,employee_id,reason,
                printer_inspected,duplicate_risk_accepted,command_json,receipt_json,created_at)
            VALUES($branch,$request,$original,$copy,$move,$device,$employee,$reason,1,1,$command,$receipt,$time);
            INSERT INTO transfer_notice_reprint_audit VALUES($branch,$request,$original,$copy,$device,$employee,$reason,'DuplicateRiskAccepted',$time);
            """);
        foreach (var (name, value) in new (string, object)[] { ("$copy", job), ("$branch", branch), ("$transfer", transfer), ("$station", (object?)station ?? DBNull.Value),
            ("$json", json), ("$hash", hash), ("$time", command.QueuedAt.ToString("O", CultureInfo.InvariantCulture)), ("$request", command.CommandRequestId),
            ("$original", command.OriginalPrintJobId), ("$move", command.MoveRequestId), ("$device", command.DeviceId), ("$employee", command.EmployeeId), ("$reason", command.Reason),
            ("$command", JsonSerializer.Serialize(command)), ("$receipt", JsonSerializer.Serialize(receipt)) }) write.Parameters.AddWithValue(name, value);
        await write.ExecuteNonQueryAsync(token); return receipt;
    }
}

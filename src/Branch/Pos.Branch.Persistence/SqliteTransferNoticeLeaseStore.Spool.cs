using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Pos.Printing.Abstractions;

namespace Pos.Branch.Infrastructure.Sqlite;

public sealed partial class SqliteTransferNoticeLeaseStore
{
    public async Task<PreparedTransferNotice?> FindPreparedPayloadAsync(TransferNoticeLease lease, DateTimeOffset now, CancellationToken token = default)
    {
        await using var connection = await OpenAsync(token);
        await using var transaction = connection.BeginTransaction(deferred: false);
        await RequireActiveAsync(connection, transaction, lease, now, "PrintQueued", token);
        using var query = connection.CreateCommand(); query.Transaction = transaction;
        query.CommandText = "SELECT source_sha256 FROM transfer_notice_payloads WHERE print_job_id=$job;";
        query.Parameters.AddWithValue("$job", lease.PrintJobId);
        var sourceHash = await query.ExecuteScalarAsync(token) as string;
        if (sourceHash is null) { await transaction.CommitAsync(token); return null; }
        var payload = await ReadPayloadCoreAsync(connection, transaction, lease, token);
        var printer = await new SqlitePrinterConfigurationProvider(databasePath).FindActivePrinterAsync(lease.BranchId, lease.StationId, token)
            ?? throw new InvalidDataException("Transfer printer is unavailable.");
        await transaction.CommitAsync(token);
        return new(lease.PrintJobId, lease.BranchId, lease.StationId, sourceHash, printer, payload);
    }

    public async Task SavePayloadAsync(TransferNoticeLease lease, PreparedTransferNotice prepared,
        DateTimeOffset now, CancellationToken token = default)
    {
        ArgumentNullException.ThrowIfNull(prepared);
        await using var connection = await OpenAsync(token);
        await using var transaction = connection.BeginTransaction(deferred: false);
        await RequireActiveAsync(connection, transaction, lease, now, "PrintQueued", token);
        var source = await new SqliteTransferNoticeContentSource(databasePath).ReadAsync(lease.BranchId, lease.PrintJobId, token)
            ?? throw new InvalidDataException("Missing transfer source.");
        var profile = await new SqlitePrinterConfigurationProvider(databasePath).FindActivePrinterAsync(lease.BranchId, lease.StationId, token);
        if (profile is null || profile.PrinterId != lease.PrinterId || prepared.PrintJobId != lease.PrintJobId ||
            prepared.BranchId != lease.BranchId || prepared.RoutingStationId != lease.StationId ||
            prepared.SourceSha256 != source.ContentSha256 || prepared.Payload.DocumentId != source.DocumentId ||
            Fingerprint(profile) != Fingerprint(prepared.Printer)) throw new InvalidDataException("Transfer payload binding mismatch.");
        using var insert = connection.CreateCommand(); insert.Transaction = transaction;
        insert.CommandText = """
            INSERT OR IGNORE INTO transfer_notice_payloads(print_job_id,printer_id,document_id,source_sha256,profile_sha256,maximum_automatic_retries,payload_bytes,payload_sha256,created_at)
            VALUES($job,$printer,$document,$source,$profile,$maximum,$bytes,$hash,$time);
            """;
        insert.Parameters.AddWithValue("$job", lease.PrintJobId); insert.Parameters.AddWithValue("$printer", lease.PrinterId);
        insert.Parameters.AddWithValue("$document", source.DocumentId); insert.Parameters.AddWithValue("$source", source.ContentSha256);
        insert.Parameters.AddWithValue("$profile", Fingerprint(profile)); insert.Parameters.AddWithValue("$bytes", prepared.Payload.Bytes.ToArray());
        insert.Parameters.AddWithValue("$maximum", profile.MaximumAutomaticRetriesBeforeSend);
        insert.Parameters.AddWithValue("$hash", prepared.Payload.Sha256); insert.Parameters.AddWithValue("$time", Time(now));
        await insert.ExecuteNonQueryAsync(token);
        var stored = await ReadPayloadCoreAsync(connection, transaction, lease, token);
        if (stored.Sha256 != prepared.Payload.Sha256 || !stored.Bytes.Span.SequenceEqual(prepared.Payload.Bytes.Span))
            throw new InvalidDataException("Persisted transfer payload cannot be replaced.");
        await transaction.CommitAsync(token);
    }

    public async Task<RenderedPrintPayload> ReadPayloadAsync(TransferNoticeLease lease, DateTimeOffset now, CancellationToken token = default)
    {
        await using var connection = await OpenAsync(token);
        await using var transaction = connection.BeginTransaction(deferred: false);
        await RequireActiveAsync(connection, transaction, lease, now, "PrintQueued", token);
        var payload = await ReadPayloadCoreAsync(connection, transaction, lease, token);
        await transaction.CommitAsync(token); return payload;
    }

    public async Task StartAttemptAsync(TransferNoticeLease lease, string attemptId, DateTimeOffset now, CancellationToken token = default)
    {
        Require(attemptId);
        await using var connection = await OpenAsync(token);
        await using var transaction = connection.BeginTransaction(deferred: false);
        await RequireActiveAsync(connection, transaction, lease, now, "PrintQueued", token);
        var payload = await ReadPayloadCoreAsync(connection, transaction, lease, token);
        using var insert = connection.CreateCommand(); insert.Transaction = transaction;
        insert.CommandText = """
            INSERT INTO transfer_notice_attempts(attempt_id,print_job_id,printer_id,lease_id,payload_sha256,status,started_at)
            VALUES($attempt,$job,$printer,$lease,$hash,'Connecting',$now);
            """;
        insert.Parameters.AddWithValue("$attempt", attemptId); insert.Parameters.AddWithValue("$job", lease.PrintJobId);
        insert.Parameters.AddWithValue("$printer", lease.PrinterId); insert.Parameters.AddWithValue("$lease", lease.LeaseId);
        insert.Parameters.AddWithValue("$hash", payload.Sha256); insert.Parameters.AddWithValue("$now", Time(now));
        await insert.ExecuteNonQueryAsync(token); await transaction.CommitAsync(token);
    }

    public async Task MarkFirstByteAsync(TransferNoticeLease lease, string attemptId, DateTimeOffset now, CancellationToken token = default)
    {
        Require(attemptId);
        await using var connection = await OpenAsync(token);
        await using var transaction = connection.BeginTransaction(deferred: false);
        await RequireActiveAsync(connection, transaction, lease, now, "PrintQueued", token);
        await ReadPayloadCoreAsync(connection, transaction, lease, token);
        using var update = connection.CreateCommand(); update.Transaction = transaction;
        update.CommandText = """
            UPDATE transfer_notice_attempts SET status='Dispatching',first_byte_at=$now
            WHERE attempt_id=$attempt AND print_job_id=$job AND lease_id=$lease AND printer_id=$printer
              AND status='Connecting' AND started_at<=$now;
            """;
        BindAttempt(update, lease, attemptId, now);
        if (await update.ExecuteNonQueryAsync(token) != 1) throw new InvalidOperationException("Transfer attempt is not connecting.");
        await SetJobAsync(connection, transaction, lease.PrintJobId, "PrintQueued", "Dispatching", token);
        await transaction.CommitAsync(token);
    }

    public async Task CompleteAttemptAsync(TransferNoticeLease lease, string attemptId, PrintDispatchResult result,
        DateTimeOffset now, CancellationToken token = default)
    {
        await CompleteAttemptWithOutcomeAsync(lease, attemptId, result, now, token);
    }

    public async Task<PrintDispatchOutcome> CompleteAttemptWithOutcomeAsync(TransferNoticeLease lease, string attemptId, PrintDispatchResult result,
        DateTimeOffset now, CancellationToken token = default)
    {
        Require(attemptId); ArgumentNullException.ThrowIfNull(result);
        if (result.PrintJobId != lease.PrintJobId || result.PrinterId != lease.PrinterId || result.Outcome is not
            (PrintDispatchOutcome.Failed or PrintDispatchOutcome.Unknown or PrintDispatchOutcome.PrintDispatched))
            throw new ArgumentException("Invalid transfer dispatch result.");
        if (result.ErrorCode is not null) Require(result.ErrorCode);
        await using var connection = await OpenAsync(token);
        await using var transaction = connection.BeginTransaction(deferred: false);
        using var read = connection.CreateCommand(); read.Transaction = transaction;
        read.CommandText = """
            SELECT a.status,p.maximum_automatic_retries,(SELECT COUNT(*) FROM transfer_notice_attempts total WHERE total.print_job_id=a.print_job_id)
            FROM transfer_notice_attempts a JOIN transfer_notice_payloads p USING(print_job_id)
            WHERE a.attempt_id=$attempt AND a.print_job_id=$job AND a.lease_id=$lease AND a.printer_id=$printer
              AND a.status IN ('Connecting','Dispatching') AND a.started_at<=$now AND (a.first_byte_at IS NULL OR a.first_byte_at<=$now);
            """;
        BindAttempt(read, lease, attemptId, now);
        string state; bool retryPermitted;
        await using (var reader = await read.ExecuteReaderAsync(token))
        {
            if (!await reader.ReadAsync(token)) throw new InvalidOperationException("Transfer attempt is not active.");
            state = reader.GetString(0); retryPermitted = reader.GetInt64(2) <= reader.GetInt64(1);
        }
        await RequireActiveAsync(connection, transaction, lease, now, state == "Connecting" ? "PrintQueued" : "Dispatching", token);
        if (result.Outcome == PrintDispatchOutcome.PrintDispatched && (state != "Dispatching" || !result.AttemptStarted))
            throw new InvalidOperationException("Transfer first-byte evidence is missing.");
        var status = result.Outcome == PrintDispatchOutcome.PrintDispatched ? "PrintDispatched"
            : result.Outcome == PrintDispatchOutcome.Failed && state == "Connecting" && !result.AttemptStarted ? "Failed" : "Unknown";
        using var finish = connection.CreateCommand(); finish.Transaction = transaction;
        finish.CommandText = """
            UPDATE transfer_notice_attempts SET status=$status,finished_at=$now,automatic_retry_allowed=$retry,error_code=$error
            WHERE attempt_id=$attempt AND print_job_id=$job AND lease_id=$lease AND printer_id=$printer;
            """;
        BindAttempt(finish, lease, attemptId, now); finish.Parameters.AddWithValue("$status", status);
        finish.Parameters.AddWithValue("$retry", status == "Failed" && result.AutomaticRetryAllowed && retryPermitted ? 1 : 0);
        finish.Parameters.AddWithValue("$error", (object?)result.ErrorCode ?? DBNull.Value);
        await finish.ExecuteNonQueryAsync(token);
        await SetJobAsync(connection, transaction, lease.PrintJobId, state == "Connecting" ? "PrintQueued" : "Dispatching", status, token);
        await DeleteLeaseAsync(connection, transaction, lease, token);
        await transaction.CommitAsync(token);
        return status switch { "Failed" => PrintDispatchOutcome.Failed, "PrintDispatched" => PrintDispatchOutcome.PrintDispatched, _ => PrintDispatchOutcome.Unknown };
    }

    private Task<RenderedPrintPayload> ReadPayloadCoreAsync(SqliteConnection connection, SqliteTransaction transaction,
        TransferNoticeLease lease, CancellationToken token) =>
        ReadPayloadBindingCoreAsync(connection, transaction, lease.PrintJobId, lease.PrinterId, lease.BranchId, lease.StationId, token);

    private async Task<RenderedPrintPayload> ReadPayloadBindingCoreAsync(SqliteConnection connection, SqliteTransaction transaction,
        string printJobId, string printerId, string branchId, string stationId, CancellationToken token)
    {
        using var query = connection.CreateCommand(); query.Transaction = transaction;
        query.CommandText = "SELECT document_id,source_sha256,profile_sha256,payload_bytes,payload_sha256,maximum_automatic_retries FROM transfer_notice_payloads WHERE print_job_id=$job AND printer_id=$printer;";
        query.Parameters.AddWithValue("$job", printJobId); query.Parameters.AddWithValue("$printer", printerId);
        string document, sourceHash, profileHash, payloadHash; byte[] bytes; int maximum;
        await using (var reader = await query.ExecuteReaderAsync(token))
        {
            if (!await reader.ReadAsync(token)) throw new InvalidDataException("Transfer payload is not persisted.");
            document = reader.GetString(0); sourceHash = reader.GetString(1); profileHash = reader.GetString(2);
            bytes = (byte[])reader.GetValue(3); payloadHash = reader.GetString(4);
            maximum = reader.GetInt32(5);
        }
        var source = await new SqliteTransferNoticeContentSource(databasePath).ReadAsync(branchId, printJobId, token);
        var profile = await new SqlitePrinterConfigurationProvider(databasePath).FindActivePrinterAsync(branchId, stationId, token);
        var payload = new RenderedPrintPayload(document, bytes);
        if (source is null || profile is null || profile.PrinterId != printerId || document != source.DocumentId ||
            sourceHash != source.ContentSha256 || profileHash != Fingerprint(profile) || payloadHash != payload.Sha256 || maximum != profile.MaximumAutomaticRetriesBeforeSend)
            throw new InvalidDataException("Persisted transfer payload/source/profile binding mismatch.");
        return payload;
    }

    private static async Task RequireActiveAsync(SqliteConnection connection, SqliteTransaction transaction,
        TransferNoticeLease lease, DateTimeOffset now, string status, CancellationToken token)
    {
        ArgumentNullException.ThrowIfNull(lease);
        using var query = connection.CreateCommand(); query.Transaction = transaction;
        query.CommandText = """
            SELECT 1 FROM transfer_notice_leases l JOIN transfer_notice_outbox o USING(print_job_id)
            JOIN printer_profiles p ON p.printer_id=l.printer_id
            WHERE l.print_job_id=$job AND l.printer_id=$printer AND l.lease_id=$lease AND l.worker_id=$worker
              AND l.lease_expires_at=$expiry AND l.lease_expires_at>$now AND o.branch_id=$branch
              AND COALESCE(o.target_station_id,'Cashier')=$station AND p.branch_id=$branch
              AND p.production_station_id=$station AND p.is_active=1 AND o.status=$status
              AND ($status<>'PrintQueued' OR NOT EXISTS(SELECT 1 FROM transfer_notice_attempts a
                  WHERE a.print_job_id=$job AND a.status IN ('Unknown','PrintDispatched')));
            """;
        Bind(query, lease); query.Parameters.AddWithValue("$now", Time(now)); query.Parameters.AddWithValue("$branch", lease.BranchId);
        query.Parameters.AddWithValue("$station", lease.StationId); query.Parameters.AddWithValue("$status", status);
        if (await query.ExecuteScalarAsync(token) is null) throw new InvalidOperationException("Transfer lease is not active.");
    }

    private static async Task SetJobAsync(SqliteConnection connection, SqliteTransaction transaction, string job, string before, string after, CancellationToken token)
    {
        using var update = connection.CreateCommand(); update.Transaction = transaction;
        update.CommandText = "UPDATE transfer_notice_outbox SET status=$after WHERE print_job_id=$job AND status=$before;";
        update.Parameters.AddWithValue("$job", job); update.Parameters.AddWithValue("$before", before); update.Parameters.AddWithValue("$after", after);
        if (await update.ExecuteNonQueryAsync(token) != 1) throw new InvalidOperationException("Transfer job state mismatch.");
    }
    private static async Task DeleteLeaseAsync(SqliteConnection connection, SqliteTransaction transaction, TransferNoticeLease lease, CancellationToken token)
    {
        using var delete = connection.CreateCommand(); delete.Transaction = transaction;
        delete.CommandText = "DELETE FROM transfer_notice_leases WHERE print_job_id=$job AND lease_id=$lease;";
        delete.Parameters.AddWithValue("$job", lease.PrintJobId); delete.Parameters.AddWithValue("$lease", lease.LeaseId);
        if (await delete.ExecuteNonQueryAsync(token) != 1) throw new InvalidOperationException("Transfer lease disappeared.");
    }
    private static void BindAttempt(SqliteCommand command, TransferNoticeLease lease, string attempt, DateTimeOffset now)
    {
        command.Parameters.AddWithValue("$job", lease.PrintJobId); command.Parameters.AddWithValue("$printer", lease.PrinterId);
        command.Parameters.AddWithValue("$lease", lease.LeaseId); command.Parameters.AddWithValue("$attempt", attempt); command.Parameters.AddWithValue("$now", Time(now));
    }
    private static string Fingerprint(PrinterProfile profile) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(profile))));
}

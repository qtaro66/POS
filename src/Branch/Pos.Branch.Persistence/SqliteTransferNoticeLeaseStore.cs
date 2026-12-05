using System.Globalization;
using Microsoft.Data.Sqlite;

namespace Pos.Branch.Infrastructure.Sqlite;

/// <summary>Fenced notice ownership. Transport remains an explicit, separate runtime boundary.</summary>
public sealed record TransferNoticeLease(string PrintJobId, string BranchId, string StationId,
    string PrinterId, string WorkerId, string LeaseId, DateTimeOffset ExpiresAt);

public sealed partial class SqliteTransferNoticeLeaseStore(string databasePath)
{
    public async Task<TransferNoticeLease?> ClaimNextAsync(string printerId, string workerId,
        DateTimeOffset now, TimeSpan duration, CancellationToken token = default)
    {
        Require(printerId); Require(workerId); var expires = Expiry(now, duration);
        await using var connection = await OpenAsync(token);
        await using var transaction = connection.BeginTransaction(deferred: false);
        await RecoverExpiredCoreAsync(connection, transaction, now, token);
        await PromoteDueRetryCoreAsync(connection, transaction, printerId, now, token);
        using var candidate = connection.CreateCommand(); candidate.Transaction = transaction;
        candidate.CommandText = """
            SELECT o.print_job_id,o.branch_id,p.production_station_id
            FROM transfer_notice_outbox o JOIN printer_profiles p ON p.branch_id=o.branch_id
              AND p.production_station_id=COALESCE(o.target_station_id,'Cashier')
            WHERE p.printer_id=$printer AND p.is_active=1 AND o.status='PrintQueued'
              AND NOT EXISTS(SELECT 1 FROM transfer_notice_leases l WHERE l.print_job_id=o.print_job_id OR l.printer_id=p.printer_id)
              AND NOT EXISTS(SELECT 1 FROM print_jobs j WHERE j.assigned_printer_id=p.printer_id AND j.lease_owner IS NOT NULL)
              AND NOT EXISTS(SELECT 1 FROM transfer_notice_attempts a WHERE a.status IN ('Connecting','Dispatching') AND (a.print_job_id=o.print_job_id OR a.printer_id=p.printer_id))
              AND NOT EXISTS(SELECT 1 FROM transfer_notice_attempts a WHERE a.print_job_id=o.print_job_id AND a.status IN ('Unknown','PrintDispatched'))
            ORDER BY o.created_at,o.print_job_id LIMIT 1;
            """;
        candidate.Parameters.AddWithValue("$printer", printerId);
        TransferNoticeLease? lease;
        await using (var reader = await candidate.ExecuteReaderAsync(token))
            lease = await reader.ReadAsync(token) ? new(reader.GetString(0), reader.GetString(1), reader.GetString(2),
                printerId, workerId, Guid.NewGuid().ToString("N"), expires) : null;
        if (lease is not null)
        {
            using var claim = connection.CreateCommand(); claim.Transaction = transaction;
            claim.CommandText = "INSERT INTO transfer_notice_leases(print_job_id,printer_id,lease_id,worker_id,lease_expires_at) VALUES($job,$printer,$lease,$worker,$expiry);";
            Bind(claim, lease); await claim.ExecuteNonQueryAsync(token);
        }
        await transaction.CommitAsync(token); return lease;
    }

    public async Task<TransferNoticeLease?> RenewAsync(TransferNoticeLease lease, DateTimeOffset now,
        TimeSpan duration, CancellationToken token = default)
    {
        ArgumentNullException.ThrowIfNull(lease); var expires = Expiry(now, duration);
        if (expires <= lease.ExpiresAt) throw new ArgumentOutOfRangeException(nameof(duration));
        await using var connection = await OpenAsync(token);
        using var update = connection.CreateCommand();
        update.CommandText = """
            UPDATE transfer_notice_leases SET lease_expires_at=$next
            WHERE print_job_id=$job AND printer_id=$printer AND lease_id=$lease AND worker_id=$worker
              AND lease_expires_at=$expiry AND lease_expires_at>$now
              AND EXISTS(SELECT 1 FROM transfer_notice_outbox o JOIN printer_profiles p ON p.branch_id=o.branch_id
                  AND p.production_station_id=COALESCE(o.target_station_id,'Cashier')
                  WHERE o.print_job_id=$job AND o.branch_id=$branch AND p.production_station_id=$station
                    AND (o.status='PrintQueued' OR (o.status='Dispatching' AND EXISTS(SELECT 1 FROM transfer_notice_attempts a
                        WHERE a.print_job_id=$job AND a.lease_id=$lease AND a.status='Dispatching')))
                    AND p.printer_id=$printer AND p.is_active=1);
            """;
        Bind(update, lease); update.Parameters.AddWithValue("$now", Time(now)); update.Parameters.AddWithValue("$next", Time(expires));
        update.Parameters.AddWithValue("$branch", lease.BranchId); update.Parameters.AddWithValue("$station", lease.StationId);
        return await update.ExecuteNonQueryAsync(token) == 1 ? lease with { ExpiresAt = expires } : null;
    }

    public async Task<bool> ReleaseAsync(TransferNoticeLease lease, DateTimeOffset now, CancellationToken token = default)
    {
        ArgumentNullException.ThrowIfNull(lease);
        await using var connection = await OpenAsync(token); using var release = connection.CreateCommand();
        release.CommandText = """
            DELETE FROM transfer_notice_leases WHERE print_job_id=$job AND printer_id=$printer AND lease_id=$lease
              AND worker_id=$worker AND lease_expires_at=$expiry AND lease_expires_at>$now
              AND NOT EXISTS(SELECT 1 FROM transfer_notice_attempts a WHERE a.print_job_id=$job AND a.status IN ('Connecting','Dispatching'))
              AND EXISTS(SELECT 1 FROM transfer_notice_outbox o WHERE o.print_job_id=$job AND o.branch_id=$branch
                  AND COALESCE(o.target_station_id,'Cashier')=$station AND o.status='PrintQueued');
            """;
        Bind(release, lease); release.Parameters.AddWithValue("$now", Time(now));
        release.Parameters.AddWithValue("$branch", lease.BranchId); release.Parameters.AddWithValue("$station", lease.StationId);
        return await release.ExecuteNonQueryAsync(token) == 1;
    }

    public async Task<int> RecoverExpiredAsync(DateTimeOffset now, CancellationToken token = default)
    {
        await using var connection = await OpenAsync(token);
        await using var transaction = connection.BeginTransaction(deferred: false);
        var count = await RecoverExpiredCoreAsync(connection, transaction, now, token);
        await transaction.CommitAsync(token); return count;
    }

    internal static async Task<int> RecoverExpiredCoreAsync(SqliteConnection connection, SqliteTransaction transaction,
        DateTimeOffset now, CancellationToken token)
    {
        using var command = connection.CreateCommand(); command.Transaction = transaction;
        var recovered = await RecoverAttemptsCoreAsync(connection, transaction, now, token);
        // Reconcile attempt/first-byte evidence before freeing a printer.
        command.CommandText = """
            DELETE FROM transfer_notice_leases WHERE lease_expires_at<=$now
              AND EXISTS(SELECT 1 FROM transfer_notice_outbox o WHERE o.print_job_id=transfer_notice_leases.print_job_id AND o.status='PrintQueued')
              AND NOT EXISTS(SELECT 1 FROM transfer_notice_attempts a WHERE a.print_job_id=transfer_notice_leases.print_job_id AND a.status IN ('Connecting','Dispatching'));
            """;
        command.Parameters.AddWithValue("$now", Time(now)); return recovered + await command.ExecuteNonQueryAsync(token);
    }

    private async Task<SqliteConnection> OpenAsync(CancellationToken token)
    {
        var connection = new SqliteConnection(new SqliteConnectionStringBuilder
        { DataSource = databasePath, Mode = SqliteOpenMode.ReadWrite, ForeignKeys = true, Pooling = false, DefaultTimeout = 5 }.ToString());
        try
        {
            await connection.OpenAsync(token);
            using var command = connection.CreateCommand(); command.CommandText = "PRAGMA synchronous=FULL;";
            await command.ExecuteNonQueryAsync(token); return connection;
        }
        catch { await connection.DisposeAsync(); throw; }
    }
    private static void Bind(SqliteCommand command, TransferNoticeLease lease)
    {
        command.Parameters.AddWithValue("$job", lease.PrintJobId); command.Parameters.AddWithValue("$printer", lease.PrinterId);
        command.Parameters.AddWithValue("$lease", lease.LeaseId); command.Parameters.AddWithValue("$worker", lease.WorkerId);
        command.Parameters.AddWithValue("$expiry", Time(lease.ExpiresAt));
    }
    private static DateTimeOffset Expiry(DateTimeOffset now, TimeSpan duration) => duration > TimeSpan.Zero
        ? now.Add(duration) : throw new ArgumentOutOfRangeException(nameof(duration));
    private static string Time(DateTimeOffset time) => time.ToUniversalTime().ToString("O", CultureInfo.InvariantCulture);
    private static void Require(string value)
    {
        if (string.IsNullOrWhiteSpace(value) || value.Length > 128 || value != value.Trim() || value.Any(char.IsControl)) throw new ArgumentException("Invalid lease identity.");
    }
}

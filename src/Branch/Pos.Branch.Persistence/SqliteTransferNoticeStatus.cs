using System.Globalization;
using Microsoft.Data.Sqlite;
using Pos.Contracts.Ordering;

namespace Pos.Branch.Infrastructure.Sqlite;

public sealed partial class SqliteTableSessionCommandStore
{
    public async Task<BranchTransferNoticeStatus?> ReadTransferNoticeStatusAsync(string branchId, string requestId, CancellationToken token = default)
    {
        await using var connection = new SqliteConnection(new SqliteConnectionStringBuilder
        { DataSource = _connections.DatabasePath, Mode = SqliteOpenMode.ReadOnly, Pooling = false, DefaultTimeout = 5 }.ToString());
        await connection.OpenAsync(token);
        using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT e.transfer_event_id,e.table_session_id,e.source_table_id,e.destination_table_id,e.created_at,
                   o.print_job_id,o.target_station_id,o.status
            FROM transfer_notice_events e JOIN transfer_notice_outbox o USING(branch_id,transfer_event_id)
            WHERE e.branch_id=$branch AND e.request_id=$request
              AND NOT EXISTS(SELECT 1 FROM transfer_notice_reprints r WHERE r.reprint_print_job_id=o.print_job_id)
            ORDER BY o.target_station_id IS NOT NULL,o.target_station_id,o.print_job_id;
            """;
        command.Parameters.AddWithValue("$branch", branchId); command.Parameters.AddWithValue("$request", requestId);
        BranchTransferNoticeStatus? result = null;
        var jobs = new List<BranchTransferNoticeJobStatus>();
        await using var reader = await command.ExecuteReaderAsync(token);
        while (await reader.ReadAsync(token))
        {
            result ??= new(1, requestId, reader.GetString(0), reader.GetString(1), reader.GetString(2), reader.GetString(3),
                DateTimeOffset.Parse(reader.GetString(4), CultureInfo.InvariantCulture), false, []);
            var status = reader.GetString(7);
            if (status is not ("PrintQueued" or "Dispatching" or "PrintDispatched" or "Failed" or "Unknown" or "Completed")) throw new InvalidDataException("Invalid notice job status.");
            jobs.Add(new(reader.GetString(5), reader.IsDBNull(6) ? null : reader.GetString(6), status));
        }
        // No transfer-notice worker is activated in this slice. Queued never means physically printed.
        return result is null ? null : result with { Jobs = Array.AsReadOnly(jobs.ToArray()) };
    }
}

using System.Globalization;
using System.Text.Json;
using Pos.Application.TableSessions;
using Pos.Domain.TableSessions;
using Pos.Printing.Abstractions;

namespace Pos.Branch.Infrastructure.Sqlite;

internal sealed partial class SqliteTableSessionCommandTransaction
{
    public async Task<bool> CaptureChangeTableNoticesAsync(ChangeTableCommand request, TableId sourceTableId, DateTimeOffset now, CancellationToken token)
    {
        var branch = request.Metadata.BranchId;
        var session = request.Metadata.TableSessionId.Value;
        var selections = request.NotificationSelections?.ToDictionary(item => item.OrderLineId, item => item.Quantity, StringComparer.Ordinal);
        using var query = CreateCommand("""
            SELECT order_line_id,display_name,active_quantity,comment,production_station_id,status,transferred_quantity
            FROM order_lines WHERE branch_id=$branch AND table_session_id=$session
            ORDER BY order_batch_id,line_sequence;
            """);
        query.Parameters.AddWithValue("$branch", branch); query.Parameters.AddWithValue("$session", session);
        var items = new List<TransferNoticeItem>();
        await using (var reader = await query.ExecuteReaderAsync(token))
        {
            while (await reader.ReadAsync(token))
            {
                var quantity = reader.GetInt32(2); var status = reader.GetString(5);
                if (quantity == 0 && status == "Cancelled") continue;
                if (quantity == 0 && status == "Active" && reader.GetInt32(6) > 0) continue;
                if (quantity < 1 || status != "Active") throw new InvalidDataException("Inconsistent transfer source line.");
                var id = reader.GetString(0); var station = reader.IsDBNull(4) ? null : reader.GetString(4);
                int? notify = selections is null ? null : selections.TryGetValue(id, out var selected) ? selected : 0;
                if (notify > quantity || station is null && notify > 0) return false;
                selections?.Remove(id);
                items.Add(new(id, reader.GetString(1), quantity, quantity, [], reader.IsDBNull(3) ? null : reader.GetString(3), station, station, notify));
            }
        }
        if (selections is { Count: > 0 }) return false;
        for (var index = 0; index < items.Count; index++)
        {
            using var options = CreateCommand("SELECT display_name,quantity_per_item FROM order_line_options WHERE branch_id=$branch AND order_line_id=$line ORDER BY option_sequence;");
            options.Parameters.AddWithValue("$branch", branch); options.Parameters.AddWithValue("$line", items[index].OrderLineId);
            var captured = new List<TransferNoticeOption>();
            await using var reader = await options.ExecuteReaderAsync(token);
            while (await reader.ReadAsync(token)) captured.Add(new(reader.GetString(0), reader.GetInt32(1)));
            items[index] = items[index] with { Options = captured };
        }
        using var sequenceRead = CreateCommand("SELECT next_sequence FROM transfer_notice_sequences WHERE branch_id=$branch;");
        sequenceRead.Parameters.AddWithValue("$branch", branch);
        var scalar = await sequenceRead.ExecuteScalarAsync(token);
        var sequence = scalar is null ? 1L : Convert.ToInt64(scalar, CultureInfo.InvariantCulture);
        if (sequence < 1 || sequence == long.MaxValue) throw new InvalidOperationException("Transfer event sequence exhausted.");
        var eventId = "TRF-" + sequence.ToString("D6", CultureInfo.InvariantCulture);
        var plan = TransferNoticeDocuments.Create(new(eventId, branch, "ChangeTable", session, session,
            sourceTableId.Value, request.DestinationTableId.Value, now, request.Reason, request.Metadata.EmployeeId, request.Metadata.DeviceId), items);
        using var write = CreateCommand("""
            INSERT INTO transfer_notice_sequences(branch_id,next_sequence) VALUES($branch,$next)
            ON CONFLICT(branch_id) DO UPDATE SET next_sequence=excluded.next_sequence;
            INSERT INTO transfer_notice_events(branch_id,transfer_event_id,request_id,table_session_id,source_table_id,destination_table_id,event_schema_version,event_json,created_at)
            VALUES($branch,$event,$request,$session,$source,$destination,1,$json,$time);
            """);
        write.Parameters.AddWithValue("$branch", branch); write.Parameters.AddWithValue("$next", sequence + 1);
        write.Parameters.AddWithValue("$event", eventId); write.Parameters.AddWithValue("$request", request.Metadata.RequestId);
        write.Parameters.AddWithValue("$session", session); write.Parameters.AddWithValue("$source", sourceTableId.Value);
        write.Parameters.AddWithValue("$destination", request.DestinationTableId.Value);
        write.Parameters.AddWithValue("$json", JsonSerializer.Serialize(plan.Event)); write.Parameters.AddWithValue("$time", FormatTimestamp(now));
        await write.ExecuteNonQueryAsync(token);
        foreach (var document in plan.Documents)
        {
            using var job = CreateCommand("""
                INSERT INTO transfer_notice_outbox(print_job_id,branch_id,transfer_event_id,document_key,target_station_id,
                    content_schema_version,content_json,content_sha256,status,created_at)
                VALUES($job,$branch,$event,$key,$station,1,$json,$hash,'PrintQueued',$time);
                """);
            job.Parameters.AddWithValue("$job", Guid.NewGuid().ToString("N"));
            job.Parameters.AddWithValue("$branch", branch); job.Parameters.AddWithValue("$event", eventId);
            job.Parameters.AddWithValue("$key", document.DocumentKey);
            job.Parameters.AddWithValue("$station", document.Content.TargetStationId is null ? DBNull.Value : document.Content.TargetStationId);
            job.Parameters.AddWithValue("$json", document.ContentJson); job.Parameters.AddWithValue("$hash", document.ContentSha256);
            job.Parameters.AddWithValue("$time", FormatTimestamp(now)); await job.ExecuteNonQueryAsync(token);
        }
        return true;
    }
}

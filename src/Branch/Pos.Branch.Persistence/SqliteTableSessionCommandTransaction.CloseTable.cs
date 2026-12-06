using System.Text.Json;
using Pos.Application.TableSessions;
using Pos.Domain.TableSessions;

namespace Pos.Branch.Infrastructure.Sqlite;

internal sealed partial class SqliteTableSessionCommandTransaction : ICloseTableCommandTransaction
{
    public async Task<bool> MatchesCloseTableRequestAsync(CloseTableCommand request, CancellationToken token)
    {
        using var command = CreateCommand("SELECT request_json FROM close_table_requests WHERE branch_id=$branch AND request_id=$request;");
        command.Parameters.AddWithValue("$branch", request.Metadata.BranchId);
        command.Parameters.AddWithValue("$request", request.Metadata.RequestId);
        return await command.ExecuteScalarAsync(token) is string saved && saved == JsonSerializer.Serialize(request);
    }

    public async Task AddCloseTableRequestAsync(CloseTableCommand request, CancellationToken token)
    {
        using var command = CreateCommand("INSERT INTO close_table_requests (branch_id,request_id,request_json) VALUES ($branch,$request,$json);");
        command.Parameters.AddWithValue("$branch", request.Metadata.BranchId);
        command.Parameters.AddWithValue("$request", request.Metadata.RequestId);
        command.Parameters.AddWithValue("$json", JsonSerializer.Serialize(request));
        await command.ExecuteNonQueryAsync(token);
    }

    public async Task<bool> HasCloseTableItemsAsync(string branchId, TableSessionId sessionId, CancellationToken token)
    {
        // Zero rows are historical only after cancellation or a fully accounted immutable transfer lineage.
        using var command = CreateCommand("""
            SELECT EXISTS(SELECT 1 FROM order_lines o WHERE branch_id=$branch AND table_session_id=$session AND
              (active_quantity<>0 OR (status<>'Cancelled' AND NOT(status='Active' AND transferred_quantity>0 AND
                transferred_quantity=(SELECT COALESCE(SUM(json_extract(t.allocation_json,'$.MovedQuantity')),0) FROM transfer_items_lines t WHERE t.branch_id=o.branch_id AND t.source_line_id=o.order_line_id)
                AND NOT EXISTS(SELECT 1 FROM transfer_items_lines t WHERE t.branch_id=o.branch_id AND t.source_line_id=o.order_line_id
                  AND (json_type(t.allocation_json,'$.MovedQuantity') IS NOT 'integer' OR json_extract(t.allocation_json,'$.MovedQuantity')<=0))))));
            """);
        command.Parameters.AddWithValue("$branch", branchId);
        command.Parameters.AddWithValue("$session", sessionId.Value);
        return Convert.ToInt64(await command.ExecuteScalarAsync(token)) != 0;
    }

    // The current billing model has no charge without active lines (checked first).
    // Retained previews are historical, not current debt. Captured cash in Ordering is inconsistent and fails closed.
    // Extend this guard before introducing other confirmed-payment or standalone-balance stores.
    public Task<bool> HasCloseTableBalanceAsync(string branchId, TableSessionId sessionId, CancellationToken token) =>
        HasReceivedPaymentAsync(branchId, sessionId, token);
}

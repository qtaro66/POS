using System.Text.Json;
using Pos.Application.TableSessions;
using Pos.Domain.TableSessions;

namespace Pos.Branch.Infrastructure.Sqlite;

internal sealed partial class SqliteTableSessionCommandTransaction : ICancelPaymentRequestTransaction
{
    public async Task<bool> HasCashSaleRequestAsync(string branchId, string requestId, CancellationToken token)
    {
        using var command = CreateCommand("SELECT EXISTS(SELECT 1 FROM cash_sales WHERE branch_id = $branch AND request_id = $request);");
        command.Parameters.AddWithValue("$branch", branchId);
        command.Parameters.AddWithValue("$request", requestId);
        return Convert.ToInt64(await command.ExecuteScalarAsync(token)) != 0;
    }

    public async Task<bool> MatchesCancelPaymentRequestAsync(CancelPaymentRequestCommand request, CancellationToken token)
    {
        using var command = CreateCommand("SELECT request_json FROM cancel_payment_requests WHERE branch_id = $branch AND request_id = $request;");
        command.Parameters.AddWithValue("$branch", request.Metadata.BranchId);
        command.Parameters.AddWithValue("$request", request.Metadata.RequestId);
        return await command.ExecuteScalarAsync(token) is string saved && saved == JsonSerializer.Serialize(request);
    }

    public async Task AddCancelPaymentRequestAsync(CancelPaymentRequestCommand request, CancellationToken token)
    {
        using var command = CreateCommand("INSERT INTO cancel_payment_requests (branch_id, request_id, request_json) VALUES ($branch, $request, $json);");
        command.Parameters.AddWithValue("$branch", request.Metadata.BranchId);
        command.Parameters.AddWithValue("$request", request.Metadata.RequestId);
        command.Parameters.AddWithValue("$json", JsonSerializer.Serialize(request));
        await command.ExecuteNonQueryAsync(token);
    }

    public async Task<bool> HasReceivedPaymentAsync(string branchId, TableSessionId sessionId, CancellationToken token)
    {
        using var command = CreateCommand("SELECT EXISTS(SELECT 1 FROM cash_sales WHERE branch_id = $branch AND table_session_id = $session);");
        command.Parameters.AddWithValue("$branch", branchId);
        command.Parameters.AddWithValue("$session", sessionId.Value);
        return Convert.ToInt64(await command.ExecuteScalarAsync(token)) != 0;
    }
}

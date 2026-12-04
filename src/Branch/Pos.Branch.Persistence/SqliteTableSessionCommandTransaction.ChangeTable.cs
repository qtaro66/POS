using System.Text.Json;
using Pos.Application.TableSessions;
using Pos.Domain.TableSessions;

namespace Pos.Branch.Infrastructure.Sqlite;

internal sealed partial class SqliteTableSessionCommandTransaction : IChangeTableCommandTransaction
{
    public async Task<bool> IsChangeTableDestinationRegisteredAsync(string branchId, string masterVersion, TableId tableId, CancellationToken token)
    {
        using var command = CreateCommand("SELECT EXISTS(SELECT 1 FROM master_data_tables WHERE branch_id=$branch AND master_data_version=$master AND table_id=$table);");
        command.Parameters.AddWithValue("$branch", branchId);
        command.Parameters.AddWithValue("$master", masterVersion);
        command.Parameters.AddWithValue("$table", tableId.Value);
        return Convert.ToInt64(await command.ExecuteScalarAsync(token)) != 0;
    }

    public async Task<bool> MatchesChangeTableRequestAsync(ChangeTableCommand request, CancellationToken token)
    {
        using var command = CreateCommand("SELECT request_json FROM change_table_requests WHERE branch_id=$branch AND request_id=$request;");
        command.Parameters.AddWithValue("$branch", request.Metadata.BranchId);
        command.Parameters.AddWithValue("$request", request.Metadata.RequestId);
        return await command.ExecuteScalarAsync(token) is string saved && saved == JsonSerializer.Serialize(request);
    }

    public async Task AddChangeTableRequestAsync(ChangeTableCommand request, CancellationToken token)
    {
        using var command = CreateCommand("INSERT INTO change_table_requests (branch_id,request_id,request_json) VALUES ($branch,$request,$json);");
        command.Parameters.AddWithValue("$branch", request.Metadata.BranchId);
        command.Parameters.AddWithValue("$request", request.Metadata.RequestId);
        command.Parameters.AddWithValue("$json", JsonSerializer.Serialize(request));
        await command.ExecuteNonQueryAsync(token);
    }
}

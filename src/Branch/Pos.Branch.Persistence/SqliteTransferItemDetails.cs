using System.Text.Json;
using Microsoft.Data.Sqlite;
using Pos.Contracts.Ordering;
using Pos.Domain.Billing;

namespace Pos.Branch.Infrastructure.Sqlite;

public sealed partial class SqliteTableSessionCommandStore
{
    public async Task<BranchTransferItemDetails?> ReadTransferItemDetailsAsync(string branch, string device, string employee, string request, CancellationToken token = default)
    {
        await using var connection = new SqliteConnection(new SqliteConnectionStringBuilder
        { DataSource = _connections.DatabasePath, Mode = SqliteOpenMode.ReadOnly, Pooling = false, DefaultTimeout = 5 }.ToString());
        await connection.OpenAsync(token); await using var transaction = connection.BeginTransaction(deferred: true);
        using var owner = TransferItemsPlan.Command(connection, transaction, "SELECT 1 FROM transfer_items_commands WHERE branch_id=$branch AND request_id=$request AND device_id=$device AND employee_id=$employee;", branch);
        owner.Parameters.AddWithValue("$request", request); owner.Parameters.AddWithValue("$device", device); owner.Parameters.AddWithValue("$employee", employee);
        if (await owner.ExecuteScalarAsync(token) is null) return null;
        var record = await ReadTransferItemsRecordAsync(connection, transaction, branch, request, token) ?? throw new InvalidDataException("Missing transfer detail record.");
        if (record.Device != device || record.Employee != employee) throw new InvalidDataException("Invalid transfer detail owner.");
        using var query = TransferItemsPlan.Command(connection, transaction, "SELECT source_line_id,original_snapshot_json FROM transfer_items_lines WHERE branch_id=$branch AND request_id=$request;", branch);
        query.Parameters.AddWithValue("$request", request);
        var snapshots = new Dictionary<string, OrderLineSnapshot>(StringComparer.Ordinal);
        await using (var reader = await query.ExecuteReaderAsync(token))
            while (await reader.ReadAsync(token)) snapshots.Add(reader.GetString(0), JsonSerializer.Deserialize<OrderLineSnapshot>(reader.GetString(1)) ?? throw new InvalidDataException("Missing original transfer line."));
        var lines = new List<BranchTransferItemDetail>();
        foreach (var allocation in record.Receipt.Preview.Lines)
        {
            if (!snapshots.TryGetValue(allocation.SourceOrderLineId, out var snapshot) || snapshot.FulfillmentType is not ("DineIn" or "Takeaway") || snapshot.Options.Any(option => option is null))
                throw new InvalidDataException("Invalid original transfer line.");
            lines.Add(new(allocation, snapshot.SellableItemId, snapshot.UnitPrice, snapshot.FulfillmentType, snapshot.Comment,
                snapshot.Options.Select(option => new BranchTransferItemOption(option.OptionId, option.DisplayName, option.QuantityPerItem, option.UnitPrice)).ToArray(), snapshot.Discount?.Kind.ToString()));
        }
        await transaction.CommitAsync(token);
        return new(1, branch, device, employee, request, record.Receipt.Preview.SourceSessionId, record.Receipt.Preview.DestinationSessionId, record.Receipt.CommittedAt, lines.AsReadOnly());
    }
}

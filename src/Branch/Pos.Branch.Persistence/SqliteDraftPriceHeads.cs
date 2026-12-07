using System.Globalization;
using Microsoft.Data.Sqlite;
using Pos.Contracts.Ordering;

namespace Pos.Branch.Infrastructure.Sqlite;

public sealed partial class SqliteTableSessionCommandStore
{
    public async Task<BranchDraftPriceHead?> ReadDraftPriceHeadAsync(string branch, string device, string requester,
        string session, string draftLine, DateTimeOffset observedAt, CancellationToken token = default)
    {
        await using var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = _connections.DatabasePath, Mode = SqliteOpenMode.ReadOnly, Pooling = false, DefaultTimeout = 5 }.ToString());
        await connection.OpenAsync(token); await using var transaction = connection.BeginTransaction(deferred: true);
        SqliteCommand Query(string sql)
        {
            var command = connection.CreateCommand(); command.Transaction = transaction; command.CommandText = sql;
            foreach (var (key, value) in new[] { ("$branch", branch), ("$device", device), ("$requester", requester), ("$session", session), ("$draft", draftLine) }) command.Parameters.AddWithValue(key, value);
            return command;
        }
        var links = new Dictionary<string, string?>(StringComparer.Ordinal);
        using (var slots = Query("SELECT request_id,previous_authorization_id FROM draft_price_authorizations WHERE branch_id=$branch AND device_id=$device AND requester_employee_id=$requester AND table_session_id=$session AND draft_line_id=$draft;"))
        {
            await using var reader = await slots.ExecuteReaderAsync(token);
            while (await reader.ReadAsync(token))
            {
                if (links.Count >= 10000) throw new InvalidDataException("Draft price history exceeds read bound.");
                links.Add(reader.GetString(0), reader.IsDBNull(1) ? null : reader.GetString(1));
            }
        }
        // Filter ownership before inspecting private records or current consumption.
        if (links.Count == 0) return null;
        var parents = links.Values.Where(value => value is not null).ToHashSet(StringComparer.Ordinal);
        var heads = links.Keys.Where(key => !parents.Contains(key)).ToArray();
        if (heads.Length != 1 || links.Values.Count(value => value is null) != 1 || parents.Any(parent => !links.ContainsKey(parent!))) throw new InvalidDataException("Invalid draft price chain.");
        var chain = new List<BranchDraftPriceReceipt>(); var visited = new HashSet<string>(StringComparer.Ordinal);
        for (string? current = heads[0]; current is not null; current = links[current])
        {
            if (!visited.Add(current)) throw new InvalidDataException("Cyclic draft price chain.");
            var receipt = await ReadDraftPriceRecordAsync(connection, transaction, branch, device, requester, current, token) ?? throw new InvalidDataException("Missing draft price chain record.");
            if (receipt.Command.TableSessionId != session || receipt.Command.DraftLineId != draftLine || receipt.Command.PreviousAuthorizationId != links[current]) throw new InvalidDataException("Foreign draft price chain.");
            chain.Add(receipt);
        }
        if (visited.Count != links.Count) throw new InvalidDataException("Disconnected draft price chain.");
        for (var index = 0; index < chain.Count; index++)
        {
            var newer = chain[index];
            if (index + 1 == chain.Count)
            {
                if (newer.PreviousUnitPrice != newer.MasterUnitPrice) throw new InvalidDataException("Invalid draft price root.");
            }
            else
            {
                var older = chain[index + 1];
                if (newer.Command.SellableItemId != older.Command.SellableItemId || newer.MasterUnitPrice != older.MasterUnitPrice || newer.PreviousUnitPrice != older.EffectiveUnitPrice || newer.Command.ExpectedVersion < older.TableVersion) throw new InvalidDataException("Contradictory draft price chain.");
            }
        }
        var head = chain[0]; string status; long version;
        using (var state = Query("SELECT status,version FROM table_sessions WHERE branch_id=$branch AND table_session_id=$session;"))
        {
            await using var reader = await state.ExecuteReaderAsync(token);
            if (!await reader.ReadAsync(token)) throw new InvalidDataException("Missing draft price session.");
            status = reader.GetString(0); version = reader.GetInt64(1);
            if (!Enum.TryParse<Pos.Domain.TableSessions.TableSessionStatus>(status, out var parsed) || parsed.ToString() != status || version < head.TableVersion) throw new InvalidDataException("Invalid draft price session.");
        }
        BranchDraftPriceConsumption? consumption = null;
        using (var used = Query("SELECT authorization_id,order_request_id,order_line_id FROM draft_price_consumptions WHERE branch_id=$branch AND device_id=$device AND requester_employee_id=$requester AND table_session_id=$session AND draft_line_id=$draft;"))
        {
            await using var reader = await used.ExecuteReaderAsync(token);
            if (await reader.ReadAsync(token))
            {
                if (reader.GetString(0) != head.Command.CommandRequestId) throw new InvalidDataException("Consumed non-head draft price.");
                consumption = new(reader.GetString(1), reader.GetString(2));
                if (await reader.ReadAsync(token)) throw new InvalidDataException("Duplicate draft price consumption.");
            }
        }
        if (consumption is not null)
        {
            using var proof = Query("""
                SELECT line.master_unit_price FROM order_lines line
                JOIN order_batches batch ON batch.branch_id=line.branch_id AND batch.order_batch_id=line.order_batch_id
                JOIN command_receipts receipt ON receipt.branch_id=batch.branch_id AND receipt.request_id=batch.request_id
                WHERE line.branch_id=$branch AND line.order_line_id=$line AND line.table_session_id=$session AND line.sellable_item_id=$item
                  AND batch.request_id=$order AND batch.device_id=$device AND batch.employee_id=$requester AND batch.table_session_id=$session
                  AND receipt.outcome='BranchAccepted' AND receipt.device_id=$device AND receipt.employee_id=$requester AND receipt.table_session_id=$session;
                """);
            proof.Parameters.AddWithValue("$line", consumption.OrderLineId); proof.Parameters.AddWithValue("$order", consumption.OrderRequestId); proof.Parameters.AddWithValue("$item", head.Command.SellableItemId);
            var raw = await proof.ExecuteScalarAsync(token);
            if (raw is not string text || !decimal.TryParse(text, NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out var master) || master != head.MasterUnitPrice) throw new InvalidDataException("Unproven draft price consumption.");
        }
        else
        {
            using var catalog = Query("SELECT item.resolved_price FROM table_session_billing_policy policy JOIN master_data_sellable_items item ON item.branch_id=policy.branch_id AND item.master_data_version=policy.master_data_version WHERE policy.branch_id=$branch AND policy.table_session_id=$session AND item.sellable_item_id=$item;");
            catalog.Parameters.AddWithValue("$item", head.Command.SellableItemId);
            var raw = await catalog.ExecuteScalarAsync(token);
            if (raw is not string text || !decimal.TryParse(text, NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out var master) || master != head.MasterUnitPrice) throw new InvalidDataException("Invalid draft price catalog origin.");
        }
        return new(1, head, status, version, consumption, observedAt.ToUniversalTime());
    }
}

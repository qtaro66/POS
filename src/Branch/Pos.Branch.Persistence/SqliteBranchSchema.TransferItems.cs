namespace Pos.Branch.Infrastructure.Sqlite;

internal static partial class SqliteBranchSchema
{
    private static async Task MigrateTransferItemsAsync(Microsoft.Data.Sqlite.SqliteConnection connection, Microsoft.Data.Sqlite.SqliteTransaction transaction, CancellationToken token)
    {
        // Legacy print-only databases are supported by this shared initializer; ordering readiness remains separate.
        using var table = connection.CreateCommand(); table.Transaction = transaction;
        table.CommandText = "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='order_lines');";
        if (Convert.ToInt64(await table.ExecuteScalarAsync(token), System.Globalization.CultureInfo.InvariantCulture) != 0 &&
            !await ColumnExistsAsync(connection, transaction, "order_lines", "transferred_quantity", token))
            await ExecuteAsync(connection, transaction, "ALTER TABLE order_lines ADD COLUMN transferred_quantity INTEGER NOT NULL DEFAULT 0 CHECK(transferred_quantity>=0 AND transferred_quantity+active_quantity<=original_quantity);", token);
        await ExecuteAsync(connection, transaction, SchemaVersion46, token);
    }
    private const string SchemaVersion46 = """
        CREATE TABLE IF NOT EXISTS transfer_items_commands(
            branch_id TEXT NOT NULL,request_id TEXT NOT NULL,device_id TEXT NOT NULL,employee_id TEXT NOT NULL,
            request_json TEXT NOT NULL CHECK(json_valid(request_json)),receipt_json TEXT NOT NULL CHECK(json_valid(receipt_json)),
            evidence_json TEXT NOT NULL CHECK(json_valid(evidence_json)),created_at TEXT NOT NULL,
            PRIMARY KEY(branch_id,request_id));
        CREATE TABLE IF NOT EXISTS transfer_items_lines(
            branch_id TEXT NOT NULL,request_id TEXT NOT NULL,source_line_id TEXT NOT NULL,destination_line_id TEXT NOT NULL,
            original_snapshot_json TEXT NOT NULL CHECK(json_valid(original_snapshot_json)),allocation_json TEXT NOT NULL CHECK(json_valid(allocation_json)),
            PRIMARY KEY(branch_id,request_id,source_line_id),UNIQUE(branch_id,destination_line_id),
            FOREIGN KEY(branch_id,request_id) REFERENCES transfer_items_commands(branch_id,request_id),
            FOREIGN KEY(branch_id,source_line_id) REFERENCES order_lines(branch_id,order_line_id),
            FOREIGN KEY(branch_id,destination_line_id) REFERENCES order_lines(branch_id,order_line_id));
        CREATE TRIGGER IF NOT EXISTS transfer_items_command_no_update BEFORE UPDATE ON transfer_items_commands BEGIN SELECT RAISE(ABORT,'Transfer command immutable'); END;
        CREATE TRIGGER IF NOT EXISTS transfer_items_command_no_delete BEFORE DELETE ON transfer_items_commands BEGIN SELECT RAISE(ABORT,'Transfer command immutable'); END;
        CREATE TRIGGER IF NOT EXISTS transfer_items_line_no_update BEFORE UPDATE ON transfer_items_lines BEGIN SELECT RAISE(ABORT,'Transfer lineage immutable'); END;
        CREATE TRIGGER IF NOT EXISTS transfer_items_line_no_delete BEFORE DELETE ON transfer_items_lines BEGIN SELECT RAISE(ABORT,'Transfer lineage immutable'); END;
        """;
}

namespace Pos.Branch.Infrastructure.Sqlite;

internal static partial class SqliteBranchSchema
{
    private static async Task MigratePriceOverridesAsync(Microsoft.Data.Sqlite.SqliteConnection connection, Microsoft.Data.Sqlite.SqliteTransaction transaction, CancellationToken token)
    {
        // Shared initialization also supports legacy print-only databases without ordering tables.
        using var table = connection.CreateCommand(); table.Transaction = transaction;
        table.CommandText = "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='order_lines');";
        if (Convert.ToInt64(await table.ExecuteScalarAsync(token), System.Globalization.CultureInfo.InvariantCulture) != 0)
        {
            if (!await ColumnExistsAsync(connection, transaction, "order_lines", "master_unit_price", token))
                await ExecuteAsync(connection, transaction, "ALTER TABLE order_lines ADD COLUMN master_unit_price TEXT NULL;", token);
            await ExecuteAsync(connection, transaction, """
                UPDATE order_lines SET master_unit_price=unit_price WHERE master_unit_price IS NULL;
                CREATE TRIGGER IF NOT EXISTS order_line_capture_master_price AFTER INSERT ON order_lines WHEN NEW.master_unit_price IS NULL
                    BEGIN UPDATE order_lines SET master_unit_price=NEW.unit_price WHERE branch_id=NEW.branch_id AND order_line_id=NEW.order_line_id; END;
                CREATE TRIGGER IF NOT EXISTS order_line_master_price_immutable BEFORE UPDATE OF master_unit_price ON order_lines
                    WHEN OLD.master_unit_price IS NOT NULL AND NEW.master_unit_price IS NOT OLD.master_unit_price
                    BEGIN SELECT RAISE(ABORT,'Captured master price immutable'); END;
                """, token);
        }
        await ExecuteAsync(connection, transaction, SchemaVersion48, token);
    }
    private const string SchemaVersion48 = """
        CREATE TABLE IF NOT EXISTS price_override_commands(
            branch_id TEXT NOT NULL,request_id TEXT NOT NULL,table_session_id TEXT NOT NULL,
            device_id TEXT NOT NULL,requester_employee_id TEXT NOT NULL,approver_employee_id TEXT NOT NULL,
            request_json TEXT NOT NULL CHECK(json_valid(request_json)),receipt_json TEXT NOT NULL CHECK(json_valid(receipt_json)),
            evidence_json TEXT NOT NULL CHECK(json_valid(evidence_json)),evidence_sha256 TEXT NOT NULL,created_at TEXT NOT NULL,
            PRIMARY KEY(branch_id,request_id));
        CREATE TRIGGER IF NOT EXISTS price_override_command_no_update BEFORE UPDATE ON price_override_commands BEGIN SELECT RAISE(ABORT,'Price override immutable'); END;
        CREATE TRIGGER IF NOT EXISTS price_override_command_no_delete BEFORE DELETE ON price_override_commands BEGIN SELECT RAISE(ABORT,'Price override immutable'); END;
        """;
}

namespace Pos.Branch.Infrastructure.Sqlite;

internal static partial class SqliteBranchSchema
{
    private const string SchemaVersion49 = """
        CREATE TABLE IF NOT EXISTS draft_price_authorizations(
            branch_id TEXT NOT NULL, request_id TEXT NOT NULL, device_id TEXT NOT NULL, requester_employee_id TEXT NOT NULL,
            table_session_id TEXT NOT NULL, draft_line_id TEXT NOT NULL, previous_authorization_id TEXT NULL,
            receipt_json TEXT NOT NULL CHECK(json_valid(receipt_json)), receipt_sha256 TEXT NOT NULL,
            PRIMARY KEY(branch_id,request_id));
        CREATE UNIQUE INDEX IF NOT EXISTS draft_price_root ON draft_price_authorizations(branch_id,device_id,requester_employee_id,table_session_id,draft_line_id)
            WHERE previous_authorization_id IS NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS draft_price_successor ON draft_price_authorizations(branch_id,previous_authorization_id)
            WHERE previous_authorization_id IS NOT NULL;
        CREATE TABLE IF NOT EXISTS draft_price_consumptions(
            branch_id TEXT NOT NULL, authorization_id TEXT NOT NULL, draft_line_id TEXT NOT NULL,
            device_id TEXT NOT NULL, requester_employee_id TEXT NOT NULL, table_session_id TEXT NOT NULL,
            order_line_id TEXT NOT NULL, order_request_id TEXT NOT NULL,
            PRIMARY KEY(branch_id,authorization_id), UNIQUE(branch_id,order_line_id),
            UNIQUE(branch_id,device_id,requester_employee_id,table_session_id,draft_line_id));
        CREATE TRIGGER IF NOT EXISTS draft_price_no_update BEFORE UPDATE ON draft_price_authorizations BEGIN SELECT RAISE(ABORT,'Draft price immutable'); END;
        CREATE TRIGGER IF NOT EXISTS draft_price_no_delete BEFORE DELETE ON draft_price_authorizations BEGIN SELECT RAISE(ABORT,'Draft price immutable'); END;
        CREATE TRIGGER IF NOT EXISTS draft_price_consumption_no_update BEFORE UPDATE ON draft_price_consumptions BEGIN SELECT RAISE(ABORT,'Draft price consumption immutable'); END;
        CREATE TRIGGER IF NOT EXISTS draft_price_consumption_no_delete BEFORE DELETE ON draft_price_consumptions BEGIN SELECT RAISE(ABORT,'Draft price consumption immutable'); END;
        """;
}

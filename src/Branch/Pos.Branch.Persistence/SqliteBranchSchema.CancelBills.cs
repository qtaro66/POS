namespace Pos.Branch.Infrastructure.Sqlite;

internal static partial class SqliteBranchSchema
{
    private const string SchemaVersion50 = """
        CREATE TABLE IF NOT EXISTS cancel_bill_commands(
            branch_id TEXT NOT NULL,request_id TEXT NOT NULL,table_session_id TEXT NOT NULL,
            device_id TEXT NOT NULL,requester_employee_id TEXT NOT NULL,approver_employee_id TEXT NOT NULL,
            request_json TEXT NOT NULL CHECK(json_valid(request_json)),receipt_json TEXT NOT NULL CHECK(json_valid(receipt_json)),
            evidence_json TEXT NOT NULL CHECK(json_valid(evidence_json)),evidence_sha256 TEXT NOT NULL,created_at TEXT NOT NULL,
            PRIMARY KEY(branch_id,request_id));
        CREATE TRIGGER IF NOT EXISTS cancel_bill_no_update BEFORE UPDATE ON cancel_bill_commands BEGIN SELECT RAISE(ABORT,'Bill cancellation immutable'); END;
        CREATE TRIGGER IF NOT EXISTS cancel_bill_no_delete BEFORE DELETE ON cancel_bill_commands BEGIN SELECT RAISE(ABORT,'Bill cancellation immutable'); END;
        """;
}

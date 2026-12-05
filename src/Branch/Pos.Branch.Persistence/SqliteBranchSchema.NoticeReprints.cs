namespace Pos.Branch.Infrastructure.Sqlite;

internal static partial class SqliteBranchSchema
{
    private const string SchemaVersion45 = """
        CREATE TABLE IF NOT EXISTS transfer_notice_reprints (
            branch_id TEXT NOT NULL, request_id TEXT NOT NULL,
            original_print_job_id TEXT NOT NULL REFERENCES transfer_notice_outbox(print_job_id),
            reprint_print_job_id TEXT NOT NULL UNIQUE REFERENCES transfer_notice_outbox(print_job_id),
            move_request_id TEXT NOT NULL, device_id TEXT NOT NULL, employee_id TEXT NOT NULL,
            reason TEXT NOT NULL CHECK(length(trim(reason))>0),
            printer_inspected INTEGER NOT NULL CHECK(printer_inspected=1),
            duplicate_risk_accepted INTEGER NOT NULL CHECK(duplicate_risk_accepted=1),
            command_json TEXT NOT NULL CHECK(json_valid(command_json)),
            receipt_json TEXT NOT NULL CHECK(json_valid(receipt_json)), created_at TEXT NOT NULL,
            PRIMARY KEY(branch_id,request_id), CHECK(original_print_job_id<>reprint_print_job_id)
        );
        CREATE TABLE IF NOT EXISTS transfer_notice_reprint_audit (
            branch_id TEXT NOT NULL, request_id TEXT NOT NULL,
            original_print_job_id TEXT NOT NULL, reprint_print_job_id TEXT NOT NULL,
            device_id TEXT NOT NULL, employee_id TEXT NOT NULL, reason TEXT NOT NULL,
            resolution TEXT NOT NULL CHECK(resolution='DuplicateRiskAccepted'), created_at TEXT NOT NULL,
            PRIMARY KEY(branch_id,request_id),
            FOREIGN KEY(branch_id,request_id) REFERENCES transfer_notice_reprints(branch_id,request_id)
        );
        CREATE TRIGGER IF NOT EXISTS notice_reprint_no_update BEFORE UPDATE ON transfer_notice_reprints
        BEGIN SELECT RAISE(ABORT,'Notice reprints are immutable'); END;
        CREATE TRIGGER IF NOT EXISTS notice_reprint_no_delete BEFORE DELETE ON transfer_notice_reprints
        BEGIN SELECT RAISE(ABORT,'Notice reprints are immutable'); END;
        CREATE TRIGGER IF NOT EXISTS notice_reprint_audit_no_update BEFORE UPDATE ON transfer_notice_reprint_audit
        BEGIN SELECT RAISE(ABORT,'Notice reprint audit is immutable'); END;
        CREATE TRIGGER IF NOT EXISTS notice_reprint_audit_no_delete BEFORE DELETE ON transfer_notice_reprint_audit
        BEGIN SELECT RAISE(ABORT,'Notice reprint audit is immutable'); END;
        """;
}

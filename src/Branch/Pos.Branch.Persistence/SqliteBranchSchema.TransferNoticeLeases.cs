namespace Pos.Branch.Infrastructure.Sqlite;

internal static partial class SqliteBranchSchema
{
    private const string SchemaVersion43 = """
        CREATE TABLE IF NOT EXISTS transfer_notice_leases (
            print_job_id TEXT NOT NULL PRIMARY KEY REFERENCES transfer_notice_outbox(print_job_id),
            printer_id TEXT NOT NULL UNIQUE REFERENCES printer_profiles(printer_id),
            lease_id TEXT NOT NULL UNIQUE,
            worker_id TEXT NOT NULL CHECK(length(trim(worker_id))>0),
            lease_expires_at TEXT NOT NULL
        );
        CREATE TRIGGER IF NOT EXISTS transfer_notice_lease_binding BEFORE INSERT ON transfer_notice_leases
        WHEN NOT EXISTS (
            SELECT 1 FROM transfer_notice_outbox o JOIN printer_profiles p ON p.branch_id=o.branch_id
            WHERE o.print_job_id=NEW.print_job_id AND o.status='PrintQueued'
              AND p.printer_id=NEW.printer_id AND p.is_active=1
              AND p.production_station_id=COALESCE(o.target_station_id,'Cashier'))
        BEGIN SELECT RAISE(ABORT,'Invalid transfer notice lease binding'); END;
        CREATE TRIGGER IF NOT EXISTS transfer_notice_lease_identity BEFORE UPDATE OF print_job_id,printer_id,lease_id,worker_id ON transfer_notice_leases
        BEGIN SELECT RAISE(ABORT,'Transfer notice lease identity is immutable'); END;
        """;
}

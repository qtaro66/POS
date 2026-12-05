namespace Pos.Branch.Infrastructure.Sqlite;

internal static partial class SqliteBranchSchema
{
    private const string SchemaVersion44 = """
        CREATE TABLE IF NOT EXISTS transfer_notice_payloads (
            print_job_id TEXT NOT NULL PRIMARY KEY REFERENCES transfer_notice_outbox(print_job_id),
            printer_id TEXT NOT NULL REFERENCES printer_profiles(printer_id),
            document_id TEXT NOT NULL,
            source_sha256 TEXT NOT NULL CHECK(length(source_sha256)=64),
            profile_sha256 TEXT NOT NULL CHECK(length(profile_sha256)=64),
            maximum_automatic_retries INTEGER NOT NULL CHECK(maximum_automatic_retries>=0),
            payload_bytes BLOB NOT NULL CHECK(length(payload_bytes)>0),
            payload_sha256 TEXT NOT NULL CHECK(length(payload_sha256)=64),
            created_at TEXT NOT NULL
        );
        CREATE TRIGGER IF NOT EXISTS transfer_notice_payload_no_update BEFORE UPDATE ON transfer_notice_payloads
        BEGIN SELECT RAISE(ABORT,'Transfer payloads are immutable'); END;
        CREATE TRIGGER IF NOT EXISTS transfer_notice_payload_insert_once BEFORE INSERT ON transfer_notice_payloads
        WHEN EXISTS(SELECT 1 FROM transfer_notice_payloads WHERE print_job_id=NEW.print_job_id)
        BEGIN SELECT RAISE(IGNORE); END;
        CREATE TRIGGER IF NOT EXISTS transfer_notice_payload_no_delete BEFORE DELETE ON transfer_notice_payloads
        BEGIN SELECT RAISE(ABORT,'Transfer payloads are immutable'); END;
        CREATE TABLE IF NOT EXISTS transfer_notice_attempts (
            attempt_id TEXT NOT NULL PRIMARY KEY,
            print_job_id TEXT NOT NULL REFERENCES transfer_notice_payloads(print_job_id),
            printer_id TEXT NOT NULL REFERENCES printer_profiles(printer_id),
            lease_id TEXT NOT NULL,
            payload_sha256 TEXT NOT NULL CHECK(length(payload_sha256)=64),
            status TEXT NOT NULL CHECK(status IN ('Connecting','Dispatching','Failed','PrintDispatched','Unknown')),
            first_byte_at TEXT NULL,
            started_at TEXT NOT NULL,
            finished_at TEXT NULL,
            automatic_retry_allowed INTEGER NOT NULL DEFAULT 0 CHECK(automatic_retry_allowed IN (0,1)),
            error_code TEXT NULL,
            CHECK((status IN ('Connecting','Dispatching'))=(finished_at IS NULL)),
            CHECK(status NOT IN ('Dispatching','PrintDispatched') OR first_byte_at IS NOT NULL),
            CHECK(status<>'Failed' OR first_byte_at IS NULL),
            CHECK(automatic_retry_allowed=0 OR status='Failed')
        );
        CREATE UNIQUE INDEX IF NOT EXISTS ix_transfer_notice_active_attempt ON transfer_notice_attempts(print_job_id)
        WHERE status IN ('Connecting','Dispatching');
        CREATE INDEX IF NOT EXISTS ix_transfer_notice_attempt_printer ON transfer_notice_attempts(printer_id,status);
        CREATE TRIGGER IF NOT EXISTS transfer_notice_attempt_insert_once BEFORE INSERT ON transfer_notice_attempts
        WHEN EXISTS(SELECT 1 FROM transfer_notice_attempts WHERE attempt_id=NEW.attempt_id)
        BEGIN SELECT RAISE(ABORT,'Transfer attempt IDs cannot be reused'); END;
        CREATE TRIGGER IF NOT EXISTS transfer_notice_attempt_identity
        BEFORE UPDATE OF attempt_id,print_job_id,printer_id,lease_id,payload_sha256,started_at ON transfer_notice_attempts
        BEGIN SELECT RAISE(ABORT,'Transfer attempt identity is immutable'); END;
        CREATE TRIGGER IF NOT EXISTS transfer_notice_attempt_terminal BEFORE UPDATE ON transfer_notice_attempts
        WHEN OLD.status IN ('Failed','PrintDispatched','Unknown')
        BEGIN SELECT RAISE(ABORT,'Transfer terminal attempts are immutable'); END;
        CREATE TRIGGER IF NOT EXISTS transfer_notice_first_byte_immutable BEFORE UPDATE OF first_byte_at ON transfer_notice_attempts
        WHEN OLD.first_byte_at IS NOT NULL AND NEW.first_byte_at IS NOT OLD.first_byte_at
        BEGIN SELECT RAISE(ABORT,'Transfer first-byte evidence is immutable'); END;
        CREATE TRIGGER IF NOT EXISTS transfer_notice_attempt_no_delete BEFORE DELETE ON transfer_notice_attempts
        BEGIN SELECT RAISE(ABORT,'Transfer attempts are immutable'); END;
        """;
}

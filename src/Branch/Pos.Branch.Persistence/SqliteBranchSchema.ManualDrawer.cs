using Microsoft.Data.Sqlite;

namespace Pos.Branch.Infrastructure.Sqlite;

internal static partial class SqliteBranchSchema
{
    private static Task MigrateManualDrawerAsync(SqliteConnection connection, SqliteTransaction transaction, CancellationToken token) =>
        ExecuteAsync(connection, transaction, """
            CREATE TABLE manual_drawer_events (
                drawer_event_id TEXT NOT NULL PRIMARY KEY, branch_id TEXT NOT NULL, request_id TEXT NOT NULL,
                store_session_id TEXT NOT NULL, shift_id TEXT NOT NULL, printer_id TEXT NOT NULL REFERENCES printer_profiles(printer_id),
                profile_json TEXT NOT NULL CHECK(json_valid(profile_json)), profile_sha256 TEXT NOT NULL CHECK(length(profile_sha256)=64),
                created_at TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('Pending','Dispatching','Dispatched','Failed','Unknown')),
                attempt_count INTEGER NOT NULL CHECK(attempt_count IN (0,1)),
                lease_owner TEXT NULL, lease_token TEXT NULL, lease_expires_at TEXT NULL,
                UNIQUE(branch_id,request_id),
                FOREIGN KEY(branch_id,store_session_id) REFERENCES store_lifecycle_sessions(branch_id,store_session_id),
                CHECK((lease_owner IS NULL)=(lease_token IS NULL) AND (lease_owner IS NULL)=(lease_expires_at IS NULL)),
                CHECK(status NOT IN ('Dispatched','Failed','Unknown') OR lease_owner IS NULL),
                CHECK(status!='Dispatching' OR lease_owner IS NOT NULL),
                CHECK(status!='Pending' OR attempt_count=0),
                CHECK(status!='Failed' OR attempt_count=0),
                CHECK(status NOT IN ('Dispatching','Dispatched','Unknown') OR attempt_count=1)
            );
            CREATE TABLE manual_drawer_requests (
                branch_id TEXT NOT NULL, request_id TEXT NOT NULL, drawer_event_id TEXT NOT NULL UNIQUE REFERENCES manual_drawer_events(drawer_event_id),
                requester_employee_id TEXT NOT NULL, approver_employee_id TEXT NOT NULL, device_id TEXT NOT NULL,
                command_json TEXT NOT NULL CHECK(json_valid(command_json)), receipt_json TEXT NOT NULL CHECK(json_valid(receipt_json)),
                created_at TEXT NOT NULL, PRIMARY KEY(branch_id,request_id)
            );
            CREATE TABLE manual_drawer_audit (
                audit_id TEXT NOT NULL PRIMARY KEY, drawer_event_id TEXT NOT NULL REFERENCES manual_drawer_events(drawer_event_id),
                status TEXT NOT NULL CHECK(status IN ('Pending','Dispatching','Dispatched','Failed','Unknown')),
                content_json TEXT NOT NULL CHECK(json_valid(content_json)), content_sha256 TEXT NOT NULL CHECK(length(content_sha256)=64),
                created_at TEXT NOT NULL, UNIQUE(drawer_event_id,status)
            );
            CREATE TABLE manual_drawer_sync_outbox (
                outbox_id TEXT NOT NULL PRIMARY KEY, audit_id TEXT NOT NULL UNIQUE REFERENCES manual_drawer_audit(audit_id),
                content_json TEXT NOT NULL CHECK(json_valid(content_json)), content_sha256 TEXT NOT NULL CHECK(length(content_sha256)=64),
                created_at TEXT NOT NULL
            );
            CREATE INDEX ix_manual_drawer_pending ON manual_drawer_events(branch_id,status,created_at);
            CREATE TRIGGER manual_drawer_requests_no_update BEFORE UPDATE ON manual_drawer_requests BEGIN SELECT RAISE(ABORT,'Immutable drawer request'); END;
            CREATE TRIGGER manual_drawer_requests_no_delete BEFORE DELETE ON manual_drawer_requests BEGIN SELECT RAISE(ABORT,'Immutable drawer request'); END;
            CREATE TRIGGER manual_drawer_events_identity_guard BEFORE UPDATE OF drawer_event_id,branch_id,request_id,store_session_id,shift_id,printer_id,profile_json,profile_sha256,created_at ON manual_drawer_events
                BEGIN SELECT RAISE(ABORT,'Immutable drawer event identity'); END;
            CREATE TRIGGER manual_drawer_events_no_delete BEFORE DELETE ON manual_drawer_events BEGIN SELECT RAISE(ABORT,'Immutable drawer event'); END;
            CREATE TRIGGER manual_drawer_events_terminal_guard BEFORE UPDATE ON manual_drawer_events WHEN OLD.status IN ('Dispatched','Failed','Unknown')
                BEGIN SELECT RAISE(ABORT,'Immutable terminal drawer event'); END;
            CREATE TRIGGER manual_drawer_audit_no_update BEFORE UPDATE ON manual_drawer_audit BEGIN SELECT RAISE(ABORT,'Immutable drawer audit'); END;
            CREATE TRIGGER manual_drawer_audit_no_delete BEFORE DELETE ON manual_drawer_audit BEGIN SELECT RAISE(ABORT,'Immutable drawer audit'); END;
            CREATE TRIGGER manual_drawer_sync_outbox_no_update BEFORE UPDATE ON manual_drawer_sync_outbox BEGIN SELECT RAISE(ABORT,'Immutable drawer outbox'); END;
            CREATE TRIGGER manual_drawer_sync_outbox_no_delete BEFORE DELETE ON manual_drawer_sync_outbox BEGIN SELECT RAISE(ABORT,'Immutable drawer outbox'); END;
            """, token);
}

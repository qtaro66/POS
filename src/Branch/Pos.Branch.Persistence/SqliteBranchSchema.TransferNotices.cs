namespace Pos.Branch.Infrastructure.Sqlite;

internal static partial class SqliteBranchSchema
{
    private const string SchemaVersion42 = """
        CREATE TABLE IF NOT EXISTS transfer_notice_sequences (
            branch_id TEXT NOT NULL PRIMARY KEY,
            next_sequence INTEGER NOT NULL CHECK(typeof(next_sequence)='integer' AND next_sequence>0)
        );
        CREATE TABLE IF NOT EXISTS transfer_notice_events (
            branch_id TEXT NOT NULL,
            transfer_event_id TEXT NOT NULL,
            request_id TEXT NOT NULL,
            table_session_id TEXT NOT NULL,
            source_table_id TEXT NOT NULL,
            destination_table_id TEXT NOT NULL CHECK(destination_table_id<>source_table_id),
            event_schema_version INTEGER NOT NULL CHECK(event_schema_version=1),
            event_json TEXT NOT NULL CHECK(json_valid(event_json)),
            created_at TEXT NOT NULL,
            PRIMARY KEY(branch_id,transfer_event_id),
            UNIQUE(branch_id,request_id),
            FOREIGN KEY(branch_id,request_id) REFERENCES change_table_requests(branch_id,request_id),
            FOREIGN KEY(branch_id,table_session_id) REFERENCES table_sessions(branch_id,table_session_id)
        );
        CREATE TABLE IF NOT EXISTS transfer_notice_outbox (
            print_job_id TEXT NOT NULL PRIMARY KEY,
            branch_id TEXT NOT NULL,
            transfer_event_id TEXT NOT NULL,
            document_key TEXT NOT NULL,
            target_station_id TEXT NULL CHECK(target_station_id IS NULL OR length(trim(target_station_id))>0),
            content_schema_version INTEGER NOT NULL CHECK(content_schema_version=1),
            content_json TEXT NOT NULL CHECK(json_valid(content_json)),
            content_sha256 TEXT NOT NULL CHECK(length(content_sha256)=64),
            status TEXT NOT NULL CHECK(status IN ('PrintQueued','Dispatching','PrintDispatched','Failed','Unknown','Completed')),
            created_at TEXT NOT NULL,
            UNIQUE(branch_id,transfer_event_id,document_key),
            FOREIGN KEY(branch_id,transfer_event_id) REFERENCES transfer_notice_events(branch_id,transfer_event_id)
        );
        CREATE INDEX IF NOT EXISTS ix_transfer_notice_outbox_status ON transfer_notice_outbox(branch_id,status,created_at,print_job_id);
        CREATE TRIGGER IF NOT EXISTS transfer_notice_event_no_update BEFORE UPDATE ON transfer_notice_events
        BEGIN SELECT RAISE(ABORT,'Transfer notice events are immutable'); END;
        CREATE TRIGGER IF NOT EXISTS transfer_notice_event_no_delete BEFORE DELETE ON transfer_notice_events
        BEGIN SELECT RAISE(ABORT,'Transfer notice events are immutable'); END;
        CREATE TRIGGER IF NOT EXISTS transfer_notice_snapshot_no_update
        BEFORE UPDATE OF print_job_id,branch_id,transfer_event_id,document_key,target_station_id,content_schema_version,content_json,content_sha256,created_at ON transfer_notice_outbox
        BEGIN SELECT RAISE(ABORT,'Transfer notice snapshots are immutable'); END;
        CREATE TRIGGER IF NOT EXISTS transfer_notice_snapshot_no_delete BEFORE DELETE ON transfer_notice_outbox
        BEGIN SELECT RAISE(ABORT,'Transfer notice snapshots are immutable'); END;
        """;
}

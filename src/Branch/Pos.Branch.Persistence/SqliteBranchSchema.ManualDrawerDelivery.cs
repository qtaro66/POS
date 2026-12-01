using Microsoft.Data.Sqlite;

namespace Pos.Branch.Infrastructure.Sqlite;

internal static partial class SqliteBranchSchema
{
    private static Task MigrateManualDrawerDeliveryAsync(SqliteConnection connection, SqliteTransaction transaction, CancellationToken token) =>
        ExecuteAsync(connection, transaction, """
            CREATE TABLE manual_drawer_delivery (
                outbox_id TEXT NOT NULL PRIMARY KEY REFERENCES manual_drawer_sync_outbox(outbox_id),
                available_at TEXT NOT NULL, attempt_count INTEGER NOT NULL DEFAULT 0 CHECK(attempt_count>=0),
                lease_id TEXT NULL, lease_owner TEXT NULL, lease_expires_at TEXT NULL,
                delivered_at TEXT NULL, last_failure TEXT NULL CHECK(last_failure IN ('TransportUnavailable','CentralRejected','AcknowledgmentUnavailable')),
                CHECK((lease_id IS NULL)=(lease_owner IS NULL) AND (lease_id IS NULL)=(lease_expires_at IS NULL)),
                CHECK(delivered_at IS NULL OR (lease_id IS NULL AND attempt_count>0 AND last_failure IS NULL)),
                CHECK(lease_id IS NULL OR attempt_count>0)
            );
            INSERT INTO manual_drawer_delivery(outbox_id,available_at)
                SELECT outbox_id,created_at FROM manual_drawer_sync_outbox;
            CREATE TRIGGER manual_drawer_delivery_enqueue AFTER INSERT ON manual_drawer_sync_outbox
                BEGIN INSERT INTO manual_drawer_delivery(outbox_id,available_at) VALUES(NEW.outbox_id,NEW.created_at); END;
            CREATE TRIGGER manual_drawer_delivery_identity_guard BEFORE UPDATE OF outbox_id ON manual_drawer_delivery
                BEGIN SELECT RAISE(ABORT,'Immutable drawer delivery identity'); END;
            CREATE TRIGGER manual_drawer_delivery_no_delete BEFORE DELETE ON manual_drawer_delivery
                BEGIN SELECT RAISE(ABORT,'Retained drawer delivery'); END;
            CREATE TRIGGER manual_drawer_delivery_terminal_guard BEFORE UPDATE ON manual_drawer_delivery WHEN OLD.delivered_at IS NOT NULL
                BEGIN SELECT RAISE(ABORT,'Immutable acknowledged drawer delivery'); END;
            """, token);
}

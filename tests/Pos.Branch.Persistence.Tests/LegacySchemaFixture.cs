namespace Pos.Branch.Persistence.Tests;

internal static class LegacySchemaFixture
{
    // Legacy fixtures start from today's initialized database. Remove future
    // structures before restoring their older schema version marker.
    internal static string WithoutManualDrawer(string sql) => """
        DROP TABLE IF EXISTS transfer_notice_attempts;
        DROP TABLE IF EXISTS transfer_notice_payloads;
        DROP TABLE IF EXISTS transfer_notice_leases;
        DROP TABLE IF EXISTS transfer_notice_outbox;
        DROP TABLE IF EXISTS transfer_notice_events;
        DROP TABLE IF EXISTS transfer_notice_sequences;
        DROP TABLE IF EXISTS change_table_requests;
        DROP TABLE IF EXISTS close_table_requests;
        DROP TABLE IF EXISTS cancel_payment_requests;
        DROP TRIGGER IF EXISTS manual_drawer_delivery_enqueue;
        DROP TABLE IF EXISTS manual_drawer_delivery;
        DROP TABLE IF EXISTS manual_drawer_sync_outbox;
        DROP TABLE IF EXISTS manual_drawer_audit;
        DROP TABLE IF EXISTS manual_drawer_requests;
        DROP TABLE IF EXISTS manual_drawer_events;

        """ + sql;
    internal static string WithoutKitchenReprints(string sql) => WithoutManualDrawer("""
        DROP TRIGGER IF EXISTS print_jobs_kitchen_reprint_insert_guard;
        DROP TRIGGER IF EXISTS print_jobs_kitchen_reprint_update_guard;
        DROP TABLE IF EXISTS kitchen_reprint_audit;
        DROP TABLE IF EXISTS kitchen_reprint_requests;
        DROP TABLE IF EXISTS kitchen_reprint_snapshots;

        """ + sql);
}

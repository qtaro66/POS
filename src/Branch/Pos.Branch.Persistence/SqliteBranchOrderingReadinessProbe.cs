using Microsoft.Data.Sqlite;

namespace Pos.Branch.Infrastructure.Sqlite;

public static class SqliteBranchOrderingReadinessProbe
{
    public static bool IsReady(string databasePath)
    {
        if (!new SqliteBranchCommandStatusReadinessProbe().Check(databasePath).IsReady) { return false; }
        try
        {
            using var connection = new SqliteConnection(new SqliteConnectionStringBuilder
            {
                DataSource = Path.GetFullPath(databasePath),
                Mode = SqliteOpenMode.ReadOnly,
                Pooling = false,
                DefaultTimeout = 5
            }.ToString());
            connection.Open();
            using var command = connection.CreateCommand();
            command.CommandText = """
                SELECT branch_id,request_id,device_id,requester_employee_id,table_session_id,draft_line_id,previous_authorization_id,receipt_json,receipt_sha256 FROM draft_price_authorizations LIMIT 0;
                SELECT branch_id,authorization_id,draft_line_id,device_id,requester_employee_id,table_session_id,order_line_id,order_request_id FROM draft_price_consumptions LIMIT 0;
                SELECT branch_id,request_id,table_session_id,device_id,requester_employee_id,approver_employee_id,request_json,receipt_json,evidence_json,evidence_sha256,created_at FROM price_override_commands LIMIT 0;
                SELECT branch_id,request_id,table_session_id,device_id,requester_employee_id,approver_employee_id,request_json,receipt_json,evidence_json,evidence_sha256,created_at FROM cancel_bill_commands LIMIT 0;
                SELECT master_unit_price FROM order_lines LIMIT 0;
                SELECT branch_id,request_id,table_session_id,device_id,requester_employee_id,approver_employee_id,request_json,receipt_json,evidence_json,evidence_sha256,created_at FROM discount_commands LIMIT 0;
                SELECT request_json,receipt_json,evidence_json,device_id,employee_id,created_at FROM transfer_items_commands LIMIT 0;
                SELECT source_line_id,destination_line_id,original_snapshot_json,allocation_json FROM transfer_items_lines LIMIT 0;
                SELECT transferred_quantity FROM order_lines LIMIT 0;
                SELECT branch_id,request_id,original_print_job_id,reprint_print_job_id,move_request_id,device_id,employee_id,reason,printer_inspected,duplicate_risk_accepted,command_json,receipt_json,created_at FROM transfer_notice_reprints LIMIT 0;
                SELECT branch_id,request_id,original_print_job_id,reprint_print_job_id,device_id,employee_id,reason,resolution,created_at FROM transfer_notice_reprint_audit LIMIT 0;
                SELECT table_session_id, table_id, status, version FROM table_sessions LIMIT 0;
                SELECT master_data_version FROM table_session_billing_policy LIMIT 0;
                SELECT lifecycle_status, master_data_version FROM master_data_packages LIMIT 0;
                SELECT calculation_policy_version FROM master_data_billing_policy LIMIT 0;
                SELECT sellable_item_id, resolved_price, production_station_id FROM master_data_sellable_items LIMIT 0;
                SELECT option_group_id FROM master_data_option_groups LIMIT 0;
                SELECT option_sellable_item_id FROM master_data_option_group_items LIMIT 0;
                SELECT is_sold_out FROM branch_sold_out_overrides LIMIT 0;
                SELECT order_batch_id, request_id, branch_sequence, submitted_at FROM order_batches LIMIT 0;
                SELECT order_line_id, original_quantity, active_quantity, status, line_sequence,
                       unit_price, fulfillment_type, comment FROM order_lines LIMIT 0;
                SELECT order_line_id, option_id, option_group_id, option_sequence,
                       quantity_per_item, unit_price FROM order_line_options LIMIT 0;
                SELECT request_id, outcome, server_received_at FROM command_receipts LIMIT 0;
                SELECT audit_id FROM table_session_audit LIMIT 0;
                SELECT outbox_id FROM cloud_sync_outbox LIMIT 0;
                SELECT snapshot_id FROM production_order_snapshots LIMIT 0;
                SELECT print_job_id FROM print_jobs LIMIT 0;
                SELECT status, table_session_id FROM cancellation_requests LIMIT 0;
                SELECT branch_id, request_id, request_json FROM cancel_payment_requests LIMIT 0;
                SELECT branch_id, request_id, request_json FROM close_table_requests LIMIT 0;
                SELECT branch_id, request_id, request_json FROM change_table_requests LIMIT 0;
                SELECT branch_id,next_sequence FROM transfer_notice_sequences LIMIT 0;
                SELECT branch_id,transfer_event_id,request_id,event_json FROM transfer_notice_events LIMIT 0;
                SELECT print_job_id,printer_id,lease_id,worker_id,lease_expires_at FROM transfer_notice_leases LIMIT 0;
                SELECT print_job_id,printer_id,document_id,source_sha256,profile_sha256,maximum_automatic_retries,payload_bytes,payload_sha256,created_at FROM transfer_notice_payloads LIMIT 0;
                SELECT attempt_id,print_job_id,printer_id,lease_id,payload_sha256,status,first_byte_at,started_at,finished_at,automatic_retry_allowed,error_code FROM transfer_notice_attempts LIMIT 0;
                SELECT print_job_id,branch_id,transfer_event_id,content_json,content_sha256,status FROM transfer_notice_outbox LIMIT 0;
                SELECT branch_id, table_session_id FROM cash_sales LIMIT 0;
                """;
            using var reader = command.ExecuteReader();
            while (reader.NextResult()) { }
            return true;
        }
        catch (Exception exception) when (exception is SqliteException or IOException or UnauthorizedAccessException)
        {
            return false;
        }
    }
}

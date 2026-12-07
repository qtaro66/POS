using System.Globalization;
using Microsoft.Data.Sqlite;

namespace Pos.Branch.Infrastructure.Sqlite;

internal static partial class SqliteBranchSchema
{
    public const int CurrentVersion = 50;

    private const string SchemaVersion1 = """
        CREATE TABLE IF NOT EXISTS table_sessions (
            branch_id TEXT NOT NULL,
            table_session_id TEXT NOT NULL,
            table_id TEXT NOT NULL,
            status TEXT NOT NULL CHECK (status IN (
                'Ordering', 'PaymentPending', 'PaymentInProgress',
                'PartiallyPaid', 'Completed', 'Cancelled', 'Closed')),
            version INTEGER NOT NULL CHECK (version >= 1),
            PRIMARY KEY (branch_id, table_session_id)
        );

        CREATE UNIQUE INDEX IF NOT EXISTS ux_table_sessions_active_table
            ON table_sessions (branch_id, table_id)
            WHERE status IN ('Ordering', 'PaymentPending', 'PaymentInProgress', 'PartiallyPaid');

        CREATE TABLE IF NOT EXISTS command_receipts (
            branch_id TEXT NOT NULL,
            request_id TEXT NOT NULL,
            device_id TEXT NOT NULL,
            employee_id TEXT NOT NULL,
            client_created_at TEXT NOT NULL,
            outcome TEXT NOT NULL CHECK (outcome IN ('BranchAccepted', 'Rejected')),
            table_session_id TEXT NOT NULL,
            session_status TEXT NULL,
            table_version INTEGER NULL,
            error_code TEXT NULL,
            server_received_at TEXT NOT NULL,
            PRIMARY KEY (branch_id, request_id)
        );

        CREATE TABLE IF NOT EXISTS table_session_audit (
            audit_id TEXT NOT NULL PRIMARY KEY,
            branch_id TEXT NOT NULL,
            request_id TEXT NOT NULL,
            table_session_id TEXT NOT NULL,
            action TEXT NOT NULL,
            previous_status TEXT NULL,
            current_status TEXT NOT NULL,
            previous_table_id TEXT NOT NULL,
            current_table_id TEXT NOT NULL,
            table_version INTEGER NOT NULL,
            employee_id TEXT NOT NULL,
            device_id TEXT NOT NULL,
            occurred_at TEXT NOT NULL,
            reason TEXT NULL
        );

        CREATE INDEX IF NOT EXISTS ix_table_session_audit_session
            ON table_session_audit (branch_id, table_session_id, table_version);

        CREATE TABLE IF NOT EXISTS cloud_sync_outbox (
            outbox_id TEXT NOT NULL PRIMARY KEY,
            branch_id TEXT NOT NULL,
            request_id TEXT NOT NULL,
            table_session_id TEXT NOT NULL,
            action TEXT NOT NULL,
            table_version INTEGER NOT NULL,
            created_at TEXT NOT NULL,
            processing_status TEXT NOT NULL DEFAULT 'Pending',
            retry_count INTEGER NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
            next_retry_at TEXT NULL,
            last_error TEXT NULL
        );

        CREATE INDEX IF NOT EXISTS ix_cloud_sync_outbox_pending
            ON cloud_sync_outbox (processing_status, next_retry_at, created_at);

        CREATE TABLE IF NOT EXISTS cancellation_requests (
            branch_id TEXT NOT NULL,
            cancellation_request_id TEXT NOT NULL,
            table_session_id TEXT NOT NULL,
            status TEXT NOT NULL,
            PRIMARY KEY (branch_id, cancellation_request_id)
        );
        """;

    private const string SchemaVersion2 = """
        CREATE TABLE IF NOT EXISTS bill_preview_snapshots (
            snapshot_id TEXT NOT NULL PRIMARY KEY,
            branch_id TEXT NOT NULL,
            request_id TEXT NOT NULL,
            table_session_id TEXT NOT NULL,
            table_id TEXT NOT NULL,
            document_label TEXT NOT NULL,
            content_schema_version INTEGER NOT NULL CHECK (content_schema_version >= 1),
            content_json TEXT NOT NULL,
            content_sha256 TEXT NOT NULL CHECK (length(content_sha256) = 64),
            created_at TEXT NOT NULL,
            UNIQUE (branch_id, request_id)
        );

        CREATE TABLE IF NOT EXISTS print_jobs (
            print_job_id TEXT NOT NULL PRIMARY KEY,
            branch_id TEXT NOT NULL,
            request_id TEXT NOT NULL,
            table_session_id TEXT NOT NULL,
            snapshot_id TEXT NOT NULL,
            purpose TEXT NOT NULL CHECK (purpose IN ('BillPreview')),
            target_station TEXT NOT NULL CHECK (target_station IN ('Cashier')),
            status TEXT NOT NULL CHECK (status IN (
                'PrintQueued', 'Dispatching', 'PrintDispatched', 'Failed', 'Unknown', 'Completed')),
            attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
            next_retry_at TEXT NULL,
            last_error TEXT NULL,
            blocked_reason TEXT NULL,
            created_at TEXT NOT NULL,
            original_print_job_id TEXT NULL,
            is_reprint INTEGER NOT NULL DEFAULT 0 CHECK (is_reprint IN (0, 1)),
            FOREIGN KEY (snapshot_id) REFERENCES bill_preview_snapshots (snapshot_id),
            FOREIGN KEY (original_print_job_id) REFERENCES print_jobs (print_job_id),
            UNIQUE (branch_id, request_id, purpose, target_station)
        );

        CREATE INDEX IF NOT EXISTS ix_print_jobs_dispatch
            ON print_jobs (status, next_retry_at, created_at);
        """;

    private const string SchemaVersion3 = """
        CREATE TABLE IF NOT EXISTS table_session_billing_policy (
            branch_id TEXT NOT NULL,
            table_session_id TEXT NOT NULL,
            master_data_version TEXT NOT NULL,
            calculation_policy_version TEXT NOT NULL,
            vat_rate TEXT NOT NULL,
            service_charge_rate TEXT NOT NULL,
            currency_scale INTEGER NOT NULL CHECK (currency_scale BETWEEN 0 AND 28),
            midpoint_rounding TEXT NOT NULL CHECK (midpoint_rounding IN (
                'AwayFromZero', 'ToEven', 'ToZero', 'ToNegativeInfinity', 'ToPositiveInfinity')),
            bill_discount_kind TEXT NULL CHECK (bill_discount_kind IS NULL OR bill_discount_kind IN ('Percentage', 'FixedAmount')),
            bill_discount_requested_value TEXT NULL,
            created_at TEXT NOT NULL,
            CHECK ((bill_discount_kind IS NULL) = (bill_discount_requested_value IS NULL)),
            PRIMARY KEY (branch_id, table_session_id),
            FOREIGN KEY (branch_id, table_session_id)
                REFERENCES table_sessions (branch_id, table_session_id)
        );

        CREATE TABLE IF NOT EXISTS order_batches (
            branch_id TEXT NOT NULL,
            order_batch_id TEXT NOT NULL,
            request_id TEXT NOT NULL,
            table_session_id TEXT NOT NULL,
            device_id TEXT NOT NULL,
            employee_id TEXT NOT NULL,
            submitted_at TEXT NOT NULL,
            PRIMARY KEY (branch_id, order_batch_id),
            UNIQUE (branch_id, request_id),
            FOREIGN KEY (branch_id, table_session_id)
                REFERENCES table_sessions (branch_id, table_session_id)
        );

        CREATE INDEX IF NOT EXISTS ix_order_batches_session
            ON order_batches (branch_id, table_session_id, submitted_at, order_batch_id);

        CREATE TABLE IF NOT EXISTS order_lines (
            branch_id TEXT NOT NULL,
            order_line_id TEXT NOT NULL,
            order_batch_id TEXT NOT NULL,
            table_session_id TEXT NOT NULL,
            line_sequence INTEGER NOT NULL CHECK (line_sequence >= 1),
            sellable_item_id TEXT NOT NULL,
            display_name TEXT NOT NULL,
            original_quantity INTEGER NOT NULL CHECK (original_quantity >= 1),
            active_quantity INTEGER NOT NULL CHECK (active_quantity BETWEEN 0 AND original_quantity),
            unit_price TEXT NOT NULL,
            fulfillment_type TEXT NOT NULL CHECK (fulfillment_type IN ('DineIn', 'Takeaway')),
            comment TEXT NULL,
            discount_kind TEXT NULL CHECK (discount_kind IS NULL OR discount_kind IN ('Percentage', 'FixedAmount')),
            discount_requested_value TEXT NULL,
            status TEXT NOT NULL CHECK (status IN ('Active', 'Cancelled')),
            created_at TEXT NOT NULL,
            CHECK ((discount_kind IS NULL) = (discount_requested_value IS NULL)),
            PRIMARY KEY (branch_id, order_line_id),
            UNIQUE (branch_id, order_batch_id, line_sequence),
            FOREIGN KEY (branch_id, order_batch_id)
                REFERENCES order_batches (branch_id, order_batch_id),
            FOREIGN KEY (branch_id, table_session_id)
                REFERENCES table_sessions (branch_id, table_session_id)
        );

        CREATE INDEX IF NOT EXISTS ix_order_lines_active_session
            ON order_lines (branch_id, table_session_id, status, order_batch_id, line_sequence);

        CREATE TABLE IF NOT EXISTS order_line_options (
            branch_id TEXT NOT NULL,
            order_line_id TEXT NOT NULL,
            option_sequence INTEGER NOT NULL CHECK (option_sequence >= 1),
            option_id TEXT NOT NULL,
            display_name TEXT NOT NULL,
            quantity_per_item INTEGER NOT NULL CHECK (quantity_per_item >= 1),
            unit_price TEXT NOT NULL,
            PRIMARY KEY (branch_id, order_line_id, option_sequence),
            FOREIGN KEY (branch_id, order_line_id)
                REFERENCES order_lines (branch_id, order_line_id)
        );
        """;

    private const string SchemaVersion4 = """
        CREATE TABLE IF NOT EXISTS master_data_packages (
            branch_id TEXT NOT NULL,
            master_data_version TEXT NOT NULL,
            package_schema_version INTEGER NOT NULL CHECK (package_schema_version >= 1),
            checksum_sha256 TEXT NOT NULL CHECK (
                length(checksum_sha256) = 64
                AND checksum_sha256 NOT GLOB '*[^0-9A-Fa-f]*'),
            published_at TEXT NOT NULL,
            activated_at TEXT NULL,
            lifecycle_status TEXT NOT NULL CHECK (lifecycle_status IN ('Staged', 'Active', 'Previous')),
            CHECK (lifecycle_status = 'Staged' OR activated_at IS NOT NULL),
            PRIMARY KEY (branch_id, master_data_version)
        );

        CREATE UNIQUE INDEX IF NOT EXISTS ux_master_data_packages_active
            ON master_data_packages (branch_id)
            WHERE lifecycle_status = 'Active';

        CREATE INDEX IF NOT EXISTS ix_master_data_packages_lifecycle
            ON master_data_packages (branch_id, lifecycle_status);

        CREATE TABLE IF NOT EXISTS master_data_billing_policy (
            branch_id TEXT NOT NULL,
            master_data_version TEXT NOT NULL,
            calculation_policy_version TEXT NOT NULL,
            vat_rate TEXT NOT NULL,
            service_charge_rate TEXT NOT NULL,
            currency_scale INTEGER NOT NULL CHECK (currency_scale BETWEEN 0 AND 28),
            midpoint_rounding TEXT NOT NULL CHECK (midpoint_rounding IN (
                'AwayFromZero', 'ToEven', 'ToZero', 'ToNegativeInfinity', 'ToPositiveInfinity')),
            PRIMARY KEY (branch_id, master_data_version),
            FOREIGN KEY (branch_id, master_data_version)
                REFERENCES master_data_packages (branch_id, master_data_version)
        );
        """;

    private const string SchemaVersion5 = """
        CREATE TABLE IF NOT EXISTS master_data_sellable_items (
            branch_id TEXT NOT NULL,
            master_data_version TEXT NOT NULL,
            sellable_item_id TEXT NOT NULL,
            item_kind TEXT NOT NULL CHECK (item_kind IN ('Item', 'SubItem', 'Topping')),
            display_name TEXT NOT NULL CHECK (length(trim(display_name)) > 0),
            resolved_price TEXT NULL,
            central_active INTEGER NOT NULL CHECK (central_active IN (0, 1)),
            branch_catalog_enabled INTEGER NOT NULL CHECK (branch_catalog_enabled IN (0, 1)),
            PRIMARY KEY (branch_id, master_data_version, sellable_item_id),
            FOREIGN KEY (branch_id, master_data_version)
                REFERENCES master_data_packages (branch_id, master_data_version)
        );

        CREATE TABLE IF NOT EXISTS master_data_option_groups (
            branch_id TEXT NOT NULL,
            master_data_version TEXT NOT NULL,
            parent_sellable_item_id TEXT NOT NULL,
            option_group_id TEXT NOT NULL,
            display_name TEXT NOT NULL CHECK (length(trim(display_name)) > 0),
            option_type TEXT NOT NULL CHECK (option_type IN ('SubItem', 'Topping')),
            min_selections INTEGER NOT NULL CHECK (min_selections >= 0),
            max_selections INTEGER NOT NULL CHECK (max_selections >= min_selections),
            allow_repeated_option INTEGER NOT NULL CHECK (allow_repeated_option IN (0, 1)),
            max_quantity_per_option INTEGER NOT NULL CHECK (max_quantity_per_option >= 1),
            display_order INTEGER NOT NULL CHECK (display_order >= 0),
            PRIMARY KEY (branch_id, master_data_version, parent_sellable_item_id, option_group_id),
            FOREIGN KEY (branch_id, master_data_version, parent_sellable_item_id)
                REFERENCES master_data_sellable_items (
                    branch_id, master_data_version, sellable_item_id)
        );

        CREATE TABLE IF NOT EXISTS master_data_option_group_items (
            branch_id TEXT NOT NULL,
            master_data_version TEXT NOT NULL,
            parent_sellable_item_id TEXT NOT NULL,
            option_group_id TEXT NOT NULL,
            option_sellable_item_id TEXT NOT NULL,
            display_order INTEGER NOT NULL CHECK (display_order >= 0),
            is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
            PRIMARY KEY (
                branch_id, master_data_version, parent_sellable_item_id,
                option_group_id, option_sellable_item_id),
            FOREIGN KEY (
                branch_id, master_data_version, parent_sellable_item_id, option_group_id)
                REFERENCES master_data_option_groups (
                    branch_id, master_data_version, parent_sellable_item_id, option_group_id),
            FOREIGN KEY (branch_id, master_data_version, option_sellable_item_id)
                REFERENCES master_data_sellable_items (
                    branch_id, master_data_version, sellable_item_id)
        );

        CREATE TABLE IF NOT EXISTS branch_sold_out_overrides (
            branch_id TEXT NOT NULL,
            sellable_item_id TEXT NOT NULL,
            is_sold_out INTEGER NOT NULL CHECK (is_sold_out IN (0, 1)),
            changed_by_employee_id TEXT NOT NULL,
            changed_by_device_id TEXT NOT NULL,
            changed_at TEXT NOT NULL,
            PRIMARY KEY (branch_id, sellable_item_id)
        );

        CREATE TABLE IF NOT EXISTS branch_sold_out_audit (
            audit_id TEXT NOT NULL PRIMARY KEY,
            branch_id TEXT NOT NULL,
            sellable_item_id TEXT NOT NULL,
            previous_sold_out INTEGER NOT NULL CHECK (previous_sold_out IN (0, 1)),
            current_sold_out INTEGER NOT NULL CHECK (current_sold_out IN (0, 1)),
            employee_id TEXT NOT NULL,
            device_id TEXT NOT NULL,
            occurred_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS ix_branch_sold_out_audit_item
            ON branch_sold_out_audit (branch_id, sellable_item_id, occurred_at);

        CREATE INDEX IF NOT EXISTS ix_master_data_option_groups_parent
            ON master_data_option_groups (
                branch_id, master_data_version, parent_sellable_item_id, display_order);
        """;

    private const string SchemaVersion6 = """
        ALTER TABLE command_receipts ADD COLUMN error_details_json TEXT NULL;
        ALTER TABLE command_receipts ADD COLUMN branch_sequence INTEGER NULL CHECK (branch_sequence >= 1);
        ALTER TABLE order_line_options ADD COLUMN option_group_id TEXT NULL;
        ALTER TABLE order_batches ADD COLUMN branch_sequence INTEGER NULL CHECK (branch_sequence >= 1);
        ALTER TABLE order_batches ADD COLUMN client_created_at TEXT NULL;
        ALTER TABLE order_batches ADD COLUMN server_received_at TEXT NULL;

        WITH ranked AS (
            SELECT rowid AS batch_rowid,
                   ROW_NUMBER() OVER (
                       PARTITION BY branch_id
                       ORDER BY submitted_at, order_batch_id) AS sequence
            FROM order_batches
        )
        UPDATE order_batches
        SET branch_sequence = (
                SELECT sequence FROM ranked
                WHERE ranked.batch_rowid = order_batches.rowid),
            client_created_at = COALESCE(
                (SELECT receipt.client_created_at
                 FROM command_receipts AS receipt
                 WHERE receipt.branch_id = order_batches.branch_id
                   AND receipt.request_id = order_batches.request_id),
                submitted_at),
            server_received_at = submitted_at;

        UPDATE command_receipts
        SET branch_sequence = (
            SELECT batch.branch_sequence
            FROM order_batches AS batch
            WHERE batch.branch_id = command_receipts.branch_id
              AND batch.request_id = command_receipts.request_id)
        WHERE EXISTS (
            SELECT 1 FROM order_batches AS batch
            WHERE batch.branch_id = command_receipts.branch_id
              AND batch.request_id = command_receipts.request_id);

        CREATE UNIQUE INDEX IF NOT EXISTS ux_order_batches_branch_sequence
            ON order_batches (branch_id, branch_sequence)
            WHERE branch_sequence IS NOT NULL;
        """;

    private const string SchemaVersion7ProductionSnapshots = """
        CREATE TABLE IF NOT EXISTS production_order_snapshots (
            snapshot_id TEXT NOT NULL PRIMARY KEY,
            branch_id TEXT NOT NULL,
            request_id TEXT NOT NULL,
            order_batch_id TEXT NOT NULL,
            table_session_id TEXT NOT NULL,
            table_id TEXT NOT NULL,
            production_station_id TEXT NOT NULL CHECK (
                length(trim(production_station_id)) > 0),
            content_schema_version INTEGER NOT NULL CHECK (content_schema_version >= 1),
            content_json TEXT NOT NULL,
            content_sha256 TEXT NOT NULL CHECK (
                length(content_sha256) = 64
                AND content_sha256 NOT GLOB '*[^0-9A-Fa-f]*'),
            created_at TEXT NOT NULL,
            UNIQUE (branch_id, order_batch_id, production_station_id),
            FOREIGN KEY (branch_id, order_batch_id)
                REFERENCES order_batches (branch_id, order_batch_id),
            FOREIGN KEY (branch_id, table_session_id)
                REFERENCES table_sessions (branch_id, table_session_id)
        );

        CREATE INDEX IF NOT EXISTS ix_production_order_snapshots_session
            ON production_order_snapshots (
                branch_id, table_session_id, created_at, snapshot_id);
        """;

    private const string SchemaVersion7PrintJobs = """
        CREATE TABLE print_jobs_v7 (
            print_job_id TEXT NOT NULL PRIMARY KEY,
            branch_id TEXT NOT NULL,
            request_id TEXT NOT NULL,
            table_session_id TEXT NOT NULL,
            snapshot_id TEXT NOT NULL,
            purpose TEXT NOT NULL CHECK (purpose IN ('BillPreview', 'KitchenOrder')),
            target_station TEXT NOT NULL CHECK (length(trim(target_station)) > 0),
            status TEXT NOT NULL CHECK (status IN (
                'PrintQueued', 'Dispatching', 'PrintDispatched', 'Failed', 'Unknown', 'Completed')),
            attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
            next_retry_at TEXT NULL,
            last_error TEXT NULL,
            blocked_reason TEXT NULL,
            created_at TEXT NOT NULL,
            original_print_job_id TEXT NULL,
            is_reprint INTEGER NOT NULL DEFAULT 0 CHECK (is_reprint IN (0, 1)),
            FOREIGN KEY (original_print_job_id) REFERENCES print_jobs_v7 (print_job_id),
            UNIQUE (branch_id, request_id, purpose, target_station)
        );

        INSERT INTO print_jobs_v7 (
            print_job_id, branch_id, request_id, table_session_id, snapshot_id,
            purpose, target_station, status, attempt_count, next_retry_at,
            last_error, blocked_reason, created_at, original_print_job_id, is_reprint)
        SELECT print_job_id, branch_id, request_id, table_session_id, snapshot_id,
               purpose, target_station, status, attempt_count, next_retry_at,
               last_error, blocked_reason, created_at, original_print_job_id, is_reprint
        FROM print_jobs;

        DROP TABLE print_jobs;
        ALTER TABLE print_jobs_v7 RENAME TO print_jobs;

        CREATE INDEX ix_print_jobs_dispatch
            ON print_jobs (status, next_retry_at, created_at);
        """;

    private const string SchemaVersion7PrintJobGuards = """
        CREATE TRIGGER IF NOT EXISTS print_jobs_snapshot_insert_guard
        BEFORE INSERT ON print_jobs
        BEGIN
            SELECT CASE
                WHEN NEW.purpose = 'BillPreview' AND NOT EXISTS (
                    SELECT 1 FROM bill_preview_snapshots
                    WHERE snapshot_id = NEW.snapshot_id
                      AND branch_id = NEW.branch_id
                      AND request_id = NEW.request_id
                      AND table_session_id = NEW.table_session_id)
                THEN RAISE(ABORT, 'Bill Preview snapshot not found')
                WHEN NEW.purpose = 'CancellationInspection' AND (
                    NEW.target_station <> 'Cashier' OR NOT EXISTS (
                        SELECT 1 FROM cancellation_inspection_snapshots
                        WHERE snapshot_id = NEW.snapshot_id AND branch_id = NEW.branch_id
                          AND request_id = NEW.request_id AND table_session_id = NEW.table_session_id))
                THEN RAISE(ABORT, 'Cancellation inspection snapshot not found or station mismatch')
                WHEN NEW.purpose = 'KitchenOrder' AND NEW.is_reprint = 0 AND NOT EXISTS (
                    SELECT 1 FROM production_order_snapshots
                    WHERE snapshot_id = NEW.snapshot_id
                      AND branch_id = NEW.branch_id
                      AND request_id = NEW.request_id
                      AND table_session_id = NEW.table_session_id
                      AND production_station_id = NEW.target_station)
                THEN RAISE(ABORT, 'Production order snapshot not found or station mismatch')
            END;
        END;

        CREATE TRIGGER IF NOT EXISTS print_jobs_snapshot_update_guard
        BEFORE UPDATE OF snapshot_id, purpose, target_station,
                         branch_id, request_id, table_session_id, is_reprint, original_print_job_id ON print_jobs
        BEGIN
            SELECT CASE
                WHEN NEW.purpose = 'BillPreview' AND NOT EXISTS (
                    SELECT 1 FROM bill_preview_snapshots
                    WHERE snapshot_id = NEW.snapshot_id
                      AND branch_id = NEW.branch_id
                      AND request_id = NEW.request_id
                      AND table_session_id = NEW.table_session_id)
                THEN RAISE(ABORT, 'Bill Preview snapshot not found')
                WHEN NEW.purpose = 'CancellationInspection' AND (
                    NEW.target_station <> 'Cashier' OR NOT EXISTS (
                        SELECT 1 FROM cancellation_inspection_snapshots
                        WHERE snapshot_id = NEW.snapshot_id AND branch_id = NEW.branch_id
                          AND request_id = NEW.request_id AND table_session_id = NEW.table_session_id))
                THEN RAISE(ABORT, 'Cancellation inspection snapshot not found or station mismatch')
                WHEN NEW.purpose = 'KitchenOrder' AND NEW.is_reprint = 0 AND NOT EXISTS (
                    SELECT 1 FROM production_order_snapshots
                    WHERE snapshot_id = NEW.snapshot_id
                      AND branch_id = NEW.branch_id
                      AND request_id = NEW.request_id
                      AND table_session_id = NEW.table_session_id
                      AND production_station_id = NEW.target_station)
                THEN RAISE(ABORT, 'Production order snapshot not found or station mismatch')
            END;
        END;
        """;

    private const string SchemaVersion8 = """
        CREATE TABLE IF NOT EXISTS printer_profiles (
            printer_id TEXT NOT NULL PRIMARY KEY CHECK (length(trim(printer_id)) > 0),
            branch_id TEXT NOT NULL CHECK (length(trim(branch_id)) > 0),
            display_name TEXT NOT NULL CHECK (length(trim(display_name)) > 0),
            production_station_id TEXT NOT NULL CHECK (
                length(trim(production_station_id)) > 0),
            host TEXT NOT NULL CHECK (length(trim(host)) > 0),
            port INTEGER NOT NULL CHECK (port BETWEEN 1 AND 65535),
            protocol TEXT NOT NULL CHECK (protocol IN ('RawTcpEscPos', 'Ipp', 'Lpr')),
            compatibility_profile_id TEXT NOT NULL CHECK (
                length(trim(compatibility_profile_id)) > 0),
            manufacturer TEXT NOT NULL CHECK (length(trim(manufacturer)) > 0),
            model TEXT NOT NULL CHECK (length(trim(model)) > 0),
            product_code TEXT NULL,
            firmware_version TEXT NULL,
            paper_width_millimeters INTEGER NOT NULL CHECK (paper_width_millimeters >= 1),
            dpi INTEGER NOT NULL CHECK (dpi >= 1),
            printable_width_dots INTEGER NOT NULL CHECK (printable_width_dots >= 1),
            render_mode TEXT NOT NULL CHECK (
                render_mode IN ('BitmapRaster', 'NativeTextExperimental')),
            thai_encoding_mode TEXT NOT NULL CHECK (
                thai_encoding_mode IN ('UnicodeRaster', 'NativeCodePageExperimental')),
            status_mode TEXT NOT NULL CHECK (status_mode IN ('Unsupported', 'SnmpPrinterMib')),
            supports_cash_drawer INTEGER NOT NULL CHECK (supports_cash_drawer IN (0, 1)),
            cutter_command_hex TEXT NULL CHECK (
                cutter_command_hex IS NULL OR (
                    length(cutter_command_hex) > 0
                    AND
                    length(cutter_command_hex) % 2 = 0
                    AND cutter_command_hex NOT GLOB '*[^0-9A-Fa-f]*')),
            drawer_pulse_command_hex TEXT NULL CHECK (
                drawer_pulse_command_hex IS NULL OR (
                    length(drawer_pulse_command_hex) > 0
                    AND
                    length(drawer_pulse_command_hex) % 2 = 0
                    AND drawer_pulse_command_hex NOT GLOB '*[^0-9A-Fa-f]*')),
            status_command_profile TEXT NULL CHECK (
                status_command_profile IS NULL OR length(trim(status_command_profile)) > 0),
            connect_timeout_ms INTEGER NOT NULL CHECK (connect_timeout_ms >= 1),
            send_timeout_ms INTEGER NOT NULL CHECK (send_timeout_ms >= 1),
            maximum_automatic_retries_before_send INTEGER NOT NULL CHECK (
                maximum_automatic_retries_before_send >= 0),
            automatic_retry_backoff_ms INTEGER NOT NULL CHECK (
                automatic_retry_backoff_ms >= 1),
            is_active INTEGER NOT NULL CHECK (is_active IN (0, 1)),
            updated_at TEXT NOT NULL,
            CHECK ((supports_cash_drawer = 1) = (drawer_pulse_command_hex IS NOT NULL)),
            CHECK (status_mode = 'Unsupported' OR status_command_profile IS NOT NULL)
        );

        CREATE UNIQUE INDEX IF NOT EXISTS ux_printer_profiles_active_station
            ON printer_profiles (branch_id, production_station_id)
            WHERE is_active = 1;

        CREATE INDEX IF NOT EXISTS ix_printer_profiles_branch
            ON printer_profiles (branch_id, production_station_id, printer_id);

        CREATE TABLE IF NOT EXISTS printer_profile_audit (
            audit_id TEXT NOT NULL PRIMARY KEY,
            printer_id TEXT NOT NULL,
            branch_id TEXT NOT NULL,
            previous_configuration_json TEXT NULL,
            current_configuration_json TEXT NOT NULL,
            employee_id TEXT NOT NULL,
            device_id TEXT NOT NULL,
            occurred_at TEXT NOT NULL,
            FOREIGN KEY (printer_id) REFERENCES printer_profiles (printer_id)
        );

        CREATE INDEX IF NOT EXISTS ix_printer_profile_audit_printer
            ON printer_profile_audit (printer_id, occurred_at, audit_id);
        """;

    private const string SchemaVersion9 = """
        CREATE UNIQUE INDEX IF NOT EXISTS ux_print_jobs_active_printer_lease
            ON print_jobs (assigned_printer_id)
            WHERE lease_owner IS NOT NULL;

        CREATE INDEX IF NOT EXISTS ix_print_jobs_printer_dispatch
            ON print_jobs (assigned_printer_id, status, next_retry_at, created_at);

        CREATE TABLE IF NOT EXISTS print_attempts (
            print_attempt_id TEXT NOT NULL PRIMARY KEY CHECK (
                length(trim(print_attempt_id)) > 0),
            print_job_id TEXT NOT NULL,
            printer_id TEXT NOT NULL,
            attempt_number INTEGER NOT NULL CHECK (attempt_number >= 1),
            worker_id TEXT NOT NULL CHECK (length(trim(worker_id)) > 0),
            payload_sha256 TEXT NOT NULL CHECK (length(payload_sha256) = 64),
            status TEXT NOT NULL CHECK (status IN (
                'Connecting', 'Dispatching', 'PrintDispatched', 'Failed', 'Unknown')),
            automatic_retry_allowed INTEGER NOT NULL DEFAULT 0 CHECK (
                automatic_retry_allowed IN (0, 1)),
            error_code TEXT NULL,
            started_at TEXT NOT NULL,
            first_byte_at TEXT NULL,
            finished_at TEXT NULL,
            FOREIGN KEY (print_job_id) REFERENCES print_jobs (print_job_id),
            FOREIGN KEY (printer_id) REFERENCES printer_profiles (printer_id),
            UNIQUE (print_job_id, attempt_number),
            CHECK (status NOT IN ('Dispatching', 'PrintDispatched') OR first_byte_at IS NOT NULL),
            CHECK ((status IN ('PrintDispatched', 'Failed', 'Unknown')) = (finished_at IS NOT NULL))
        );

        CREATE INDEX IF NOT EXISTS ix_print_attempts_job
            ON print_attempts (print_job_id, attempt_number);

        CREATE INDEX IF NOT EXISTS ix_print_attempts_active
            ON print_attempts (status, started_at);

        CREATE TRIGGER IF NOT EXISTS print_attempt_terminal_immutable
        BEFORE UPDATE ON print_attempts
        WHEN OLD.status IN ('PrintDispatched', 'Failed', 'Unknown')
        BEGIN
            SELECT RAISE(ABORT, 'Terminal Print Attempt is immutable');
        END;
        """;

    private const string SchemaVersion10 = """
        CREATE TABLE IF NOT EXISTS rendered_print_payloads (
            print_job_id TEXT NOT NULL PRIMARY KEY,
            snapshot_id TEXT NOT NULL,
            printer_id TEXT NOT NULL,
            document_id TEXT NOT NULL CHECK (length(trim(document_id)) > 0),
            payload_bytes BLOB NOT NULL CHECK (length(payload_bytes) > 0),
            payload_sha256 TEXT NOT NULL CHECK (
                length(payload_sha256) = 64
                AND payload_sha256 NOT GLOB '*[^0-9A-F]*'),
            created_at TEXT NOT NULL,
            FOREIGN KEY (print_job_id) REFERENCES print_jobs (print_job_id),
            FOREIGN KEY (printer_id) REFERENCES printer_profiles (printer_id)
        );

        CREATE INDEX IF NOT EXISTS ix_rendered_print_payloads_snapshot
            ON rendered_print_payloads (snapshot_id, printer_id);

        CREATE TRIGGER IF NOT EXISTS rendered_print_payload_immutable_update
        BEFORE UPDATE ON rendered_print_payloads
        BEGIN
            SELECT RAISE(ABORT, 'Rendered Print Payload is immutable');
        END;
        """;

    private const string SchemaVersion11 = """
        CREATE TABLE IF NOT EXISTS branch_devices (
            branch_id TEXT NOT NULL CHECK (length(trim(branch_id)) > 0),
            device_id TEXT NOT NULL CHECK (length(trim(device_id)) > 0),
            display_name TEXT NOT NULL CHECK (length(trim(display_name)) > 0),
            lifecycle_status TEXT NOT NULL CHECK (
                lifecycle_status IN ('Active', 'Revoked', 'Lost')),
            paired_by_employee_id TEXT NOT NULL CHECK (
                length(trim(paired_by_employee_id)) > 0),
            paired_at TEXT NOT NULL,
            last_employee_id TEXT NULL CHECK (
                last_employee_id IS NULL OR length(trim(last_employee_id)) > 0),
            last_seen_at TEXT NULL,
            retired_by_employee_id TEXT NULL CHECK (
                retired_by_employee_id IS NULL OR
                length(trim(retired_by_employee_id)) > 0),
            retired_at TEXT NULL,
            retirement_reason TEXT NULL CHECK (
                retirement_reason IS NULL OR length(trim(retirement_reason)) > 0),
            PRIMARY KEY (branch_id, device_id),
            CHECK (
                (lifecycle_status = 'Active'
                    AND retired_by_employee_id IS NULL
                    AND retired_at IS NULL
                    AND retirement_reason IS NULL)
                OR
                (lifecycle_status IN ('Revoked', 'Lost')
                    AND retired_by_employee_id IS NOT NULL
                    AND retired_at IS NOT NULL
                    AND retirement_reason IS NOT NULL))
        );

        CREATE INDEX IF NOT EXISTS ix_branch_devices_status
            ON branch_devices (branch_id, lifecycle_status, device_id);

        CREATE TABLE IF NOT EXISTS branch_device_credentials (
            credential_id TEXT NOT NULL PRIMARY KEY CHECK (
                length(credential_id) = 22
                AND credential_id NOT GLOB '*[^A-Za-z0-9_-]*'),
            branch_id TEXT NOT NULL,
            device_id TEXT NOT NULL,
            secret_hash BLOB NOT NULL CHECK (
                typeof(secret_hash) = 'blob' AND length(secret_hash) = 32),
            lifecycle_status TEXT NOT NULL CHECK (
                lifecycle_status IN ('Active', 'Revoked', 'Lost', 'Replaced')),
            issued_at TEXT NOT NULL,
            retired_at TEXT NULL,
            retirement_reason TEXT NULL CHECK (
                retirement_reason IS NULL OR length(trim(retirement_reason)) > 0),
            replaced_by_credential_id TEXT NULL,
            FOREIGN KEY (branch_id, device_id)
                REFERENCES branch_devices (branch_id, device_id),
            FOREIGN KEY (replaced_by_credential_id)
                REFERENCES branch_device_credentials (credential_id)
                DEFERRABLE INITIALLY DEFERRED,
            CHECK (
                (lifecycle_status = 'Active'
                    AND retired_at IS NULL
                    AND retirement_reason IS NULL
                    AND replaced_by_credential_id IS NULL)
                OR
                (lifecycle_status IN ('Revoked', 'Lost')
                    AND retired_at IS NOT NULL
                    AND retirement_reason IS NOT NULL
                    AND replaced_by_credential_id IS NULL)
                OR
                (lifecycle_status = 'Replaced'
                    AND retired_at IS NOT NULL
                    AND retirement_reason IS NOT NULL
                    AND replaced_by_credential_id IS NOT NULL
                    AND replaced_by_credential_id <> credential_id))
        );

        CREATE UNIQUE INDEX IF NOT EXISTS ux_branch_device_credentials_active
            ON branch_device_credentials (branch_id, device_id)
            WHERE lifecycle_status = 'Active';

        CREATE INDEX IF NOT EXISTS ix_branch_device_credentials_device
            ON branch_device_credentials (
                branch_id, device_id, lifecycle_status, credential_id);

        CREATE TRIGGER IF NOT EXISTS branch_device_terminal_status_immutable
        BEFORE UPDATE ON branch_devices
        WHEN OLD.lifecycle_status IN ('Revoked', 'Lost')
        BEGIN
            SELECT RAISE(ABORT, 'Terminal Branch Device is immutable');
        END;

        CREATE TRIGGER IF NOT EXISTS branch_device_history_preserved
        BEFORE DELETE ON branch_devices
        BEGIN
            SELECT RAISE(ABORT, 'Branch Device history cannot be deleted');
        END;

        CREATE TRIGGER IF NOT EXISTS branch_device_credential_identity_immutable
        BEFORE UPDATE OF credential_id, branch_id, device_id, secret_hash, issued_at
            ON branch_device_credentials
        BEGIN
            SELECT RAISE(ABORT, 'Branch Device Credential identity is immutable');
        END;

        CREATE TRIGGER IF NOT EXISTS branch_device_credential_terminal_status_immutable
        BEFORE UPDATE ON branch_device_credentials
        WHEN OLD.lifecycle_status IN ('Revoked', 'Lost', 'Replaced')
        BEGIN
            SELECT RAISE(ABORT, 'Terminal Branch Device Credential is immutable');
        END;

        CREATE TRIGGER IF NOT EXISTS branch_device_credential_history_preserved
        BEFORE DELETE ON branch_device_credentials
        BEGIN
            SELECT RAISE(ABORT, 'Branch Device Credential history cannot be deleted');
        END;
        """;

    private const string SchemaVersion12 = """
        CREATE TABLE IF NOT EXISTS branch_pairing_tokens (
            pairing_id TEXT NOT NULL PRIMARY KEY CHECK (
                length(pairing_id) = 22
                AND pairing_id NOT GLOB '*[^A-Za-z0-9_-]*'),
            branch_id TEXT NOT NULL CHECK (length(trim(branch_id)) > 0),
            created_by_employee_id TEXT NOT NULL CHECK (
                length(trim(created_by_employee_id)) > 0),
            secret_hash BLOB NOT NULL CHECK (
                typeof(secret_hash) = 'blob' AND length(secret_hash) = 32),
            issued_at TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            lifecycle_status TEXT NOT NULL CHECK (
                lifecycle_status IN ('Active', 'Replaced', 'Consumed')),
            terminal_at TEXT NULL,
            terminal_reason TEXT NULL CHECK (
                terminal_reason IS NULL OR length(trim(terminal_reason)) > 0),
            replaced_by_pairing_id TEXT NULL,
            FOREIGN KEY (replaced_by_pairing_id)
                REFERENCES branch_pairing_tokens (pairing_id)
                DEFERRABLE INITIALLY DEFERRED,
            CHECK (expires_at > issued_at),
            CHECK (
                (lifecycle_status = 'Active'
                    AND terminal_at IS NULL
                    AND terminal_reason IS NULL
                    AND replaced_by_pairing_id IS NULL)
                OR
                (lifecycle_status = 'Replaced'
                    AND terminal_at IS NOT NULL
                    AND terminal_reason = 'ReplacedByNewChallenge'
                    AND replaced_by_pairing_id IS NOT NULL
                    AND replaced_by_pairing_id <> pairing_id)
                OR
                (lifecycle_status = 'Consumed'
                    AND terminal_at IS NOT NULL
                    AND terminal_reason = 'Consumed'
                    AND replaced_by_pairing_id IS NULL))
        );

        CREATE UNIQUE INDEX IF NOT EXISTS ux_branch_pairing_tokens_active_creator
            ON branch_pairing_tokens (branch_id, created_by_employee_id)
            WHERE lifecycle_status = 'Active';

        CREATE INDEX IF NOT EXISTS ix_branch_pairing_tokens_lookup
            ON branch_pairing_tokens (branch_id, pairing_id, lifecycle_status);

        CREATE TRIGGER IF NOT EXISTS branch_pairing_token_identity_immutable
        BEFORE UPDATE OF pairing_id, branch_id, created_by_employee_id,
                         secret_hash, issued_at, expires_at
            ON branch_pairing_tokens
        BEGIN
            SELECT RAISE(ABORT, 'Branch Pairing Token identity is immutable');
        END;

        CREATE TRIGGER IF NOT EXISTS branch_pairing_token_terminal_status_immutable
        BEFORE UPDATE ON branch_pairing_tokens
        WHEN OLD.lifecycle_status IN ('Replaced', 'Consumed')
        BEGIN
            SELECT RAISE(ABORT, 'Terminal Branch Pairing Token is immutable');
        END;

        CREATE TRIGGER IF NOT EXISTS branch_pairing_token_history_preserved
        BEFORE DELETE ON branch_pairing_tokens
        BEGIN
            SELECT RAISE(ABORT, 'Branch Pairing Token history cannot be deleted');
        END;
        """;

    private const string SchemaVersion13 = """
        CREATE TABLE IF NOT EXISTS branch_employee_sessions (
            session_id TEXT NOT NULL PRIMARY KEY CHECK (
                length(session_id) = 22
                AND session_id NOT GLOB '*[^A-Za-z0-9_-]*'),
            branch_id TEXT NOT NULL CHECK (length(trim(branch_id)) > 0),
            device_id TEXT NOT NULL CHECK (length(trim(device_id)) > 0),
            employee_id TEXT NOT NULL CHECK (length(trim(employee_id)) > 0),
            secret_hash BLOB NOT NULL CHECK (
                typeof(secret_hash) = 'blob' AND length(secret_hash) = 32),
            issued_at TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            lifecycle_status TEXT NOT NULL CHECK (
                lifecycle_status IN ('Active', 'Revoked')),
            revoked_at TEXT NULL,
            revocation_reason TEXT NULL CHECK (
                revocation_reason IS NULL OR
                length(trim(revocation_reason)) > 0),
            FOREIGN KEY (branch_id, device_id)
                REFERENCES branch_devices (branch_id, device_id),
            CHECK (expires_at > issued_at),
            CHECK (
                (lifecycle_status = 'Active'
                    AND revoked_at IS NULL
                    AND revocation_reason IS NULL)
                OR
                (lifecycle_status = 'Revoked'
                    AND revoked_at IS NOT NULL
                    AND revocation_reason IS NOT NULL))
        );

        CREATE INDEX IF NOT EXISTS ix_branch_employee_sessions_lookup
            ON branch_employee_sessions (
                branch_id, session_id, lifecycle_status);

        CREATE INDEX IF NOT EXISTS ix_branch_employee_sessions_principal
            ON branch_employee_sessions (
                branch_id, device_id, employee_id,
                lifecycle_status, expires_at);

        CREATE TRIGGER IF NOT EXISTS branch_employee_session_identity_immutable
        BEFORE UPDATE OF session_id, branch_id, device_id, employee_id,
                         secret_hash, issued_at, expires_at
            ON branch_employee_sessions
        BEGIN
            SELECT RAISE(ABORT, 'Branch Employee Session identity is immutable');
        END;

        CREATE TRIGGER IF NOT EXISTS branch_employee_session_terminal_status_immutable
        BEFORE UPDATE ON branch_employee_sessions
        WHEN OLD.lifecycle_status = 'Revoked'
        BEGIN
            SELECT RAISE(ABORT, 'Revoked Branch Employee Session is immutable');
        END;
        """;

    private const string SchemaVersion14 = """
        CREATE TABLE IF NOT EXISTS branch_employee_status (
            branch_id TEXT NOT NULL CHECK (length(trim(branch_id)) > 0),
            employee_id TEXT NOT NULL CHECK (length(trim(employee_id)) > 0),
            lifecycle_status TEXT NOT NULL CHECK (
                length(trim(lifecycle_status)) > 0),
            source_updated_at TEXT NOT NULL,
            synchronized_at TEXT NOT NULL,
            PRIMARY KEY (branch_id, employee_id)
        );

        CREATE INDEX IF NOT EXISTS ix_branch_employee_status_active
            ON branch_employee_status (
                branch_id, lifecycle_status, employee_id);
        """;

    private const string SchemaVersion15 = """
        ALTER TABLE cloud_sync_outbox
            ADD COLUMN successfully_sent_at TEXT NULL;

        CREATE INDEX IF NOT EXISTS ix_cloud_sync_outbox_branch_sent
            ON cloud_sync_outbox (branch_id, successfully_sent_at)
            WHERE successfully_sent_at IS NOT NULL;
        """;

    private const string SchemaVersion16AfterColumn = """
        DROP TRIGGER IF EXISTS cloud_sync_outbox_branch_sequence_required;
        DROP TRIGGER IF EXISTS cloud_sync_outbox_sequence_immutable;

        WITH ranked AS (
            SELECT rowid AS outbox_rowid,
                   ROW_NUMBER() OVER (
                       PARTITION BY branch_id
                       ORDER BY created_at, outbox_id) AS sequence
            FROM cloud_sync_outbox
        )
        UPDATE cloud_sync_outbox
        SET branch_sequence = (
            SELECT sequence FROM ranked
            WHERE ranked.outbox_rowid = cloud_sync_outbox.rowid)
        WHERE branch_sequence IS NULL;

        CREATE UNIQUE INDEX IF NOT EXISTS ux_cloud_sync_outbox_branch_sequence
            ON cloud_sync_outbox (branch_id, branch_sequence);

        CREATE TABLE IF NOT EXISTS cloud_sync_branch_sequences (
            branch_id TEXT NOT NULL PRIMARY KEY,
            next_sequence INTEGER NOT NULL CHECK (next_sequence >= 1)
        );

        INSERT INTO cloud_sync_branch_sequences (branch_id, next_sequence)
        SELECT branch_id, MAX(branch_sequence) + 1
        FROM cloud_sync_outbox
        GROUP BY branch_id
        ON CONFLICT (branch_id) DO UPDATE SET
            next_sequence = MAX(
                cloud_sync_branch_sequences.next_sequence,
                excluded.next_sequence);

        CREATE TRIGGER IF NOT EXISTS cloud_sync_outbox_branch_sequence_required
        BEFORE INSERT ON cloud_sync_outbox
        WHEN NEW.branch_sequence IS NULL
        BEGIN
            SELECT RAISE(ABORT, 'Cloud outbox branch sequence is required');
        END;

        CREATE TRIGGER IF NOT EXISTS cloud_sync_outbox_sequence_immutable
        BEFORE UPDATE OF branch_id, branch_sequence ON cloud_sync_outbox
        BEGIN
            SELECT RAISE(ABORT, 'Cloud outbox branch sequence is immutable');
        END;
        """;

    private const string SchemaVersion17AfterColumns = """
        CREATE TRIGGER IF NOT EXISTS cloud_sync_outbox_lease_insert_consistent
        BEFORE INSERT ON cloud_sync_outbox
        WHEN (NEW.lease_owner IS NULL) != (NEW.claimed_at IS NULL)
          OR (NEW.lease_owner IS NULL) != (NEW.lease_expires_at IS NULL)
        BEGIN
            SELECT RAISE(ABORT, 'Cloud outbox lease fields must be set or cleared together');
        END;

        CREATE TRIGGER IF NOT EXISTS cloud_sync_outbox_lease_insert_window
        BEFORE INSERT ON cloud_sync_outbox
        WHEN NEW.lease_owner IS NOT NULL
         AND NEW.lease_expires_at <= NEW.claimed_at
        BEGIN
            SELECT RAISE(ABORT, 'Cloud outbox lease expiry must be later than claim time');
        END;

        CREATE TRIGGER IF NOT EXISTS cloud_sync_outbox_lease_update_consistent
        BEFORE UPDATE OF lease_owner, claimed_at, lease_expires_at
        ON cloud_sync_outbox
        WHEN (NEW.lease_owner IS NULL) != (NEW.claimed_at IS NULL)
          OR (NEW.lease_owner IS NULL) != (NEW.lease_expires_at IS NULL)
        BEGIN
            SELECT RAISE(ABORT, 'Cloud outbox lease fields must be set or cleared together');
        END;

        CREATE TRIGGER IF NOT EXISTS cloud_sync_outbox_lease_update_window
        BEFORE UPDATE OF lease_owner, claimed_at, lease_expires_at
        ON cloud_sync_outbox
        WHEN NEW.lease_owner IS NOT NULL
         AND NEW.lease_expires_at <= NEW.claimed_at
        BEGIN
            SELECT RAISE(ABORT, 'Cloud outbox lease expiry must be later than claim time');
        END;
        """;

    private const string SchemaVersion18 = """
        CREATE UNIQUE INDEX IF NOT EXISTS ux_cloud_sync_outbox_delivery_identity
            ON cloud_sync_outbox (branch_id, outbox_id, branch_sequence);

        CREATE TABLE IF NOT EXISTS cloud_sync_delivery_failures (
            failure_id TEXT NOT NULL PRIMARY KEY CHECK (
                length(trim(failure_id)) > 0),
            branch_id TEXT NOT NULL CHECK (length(trim(branch_id)) > 0),
            outbox_id TEXT NOT NULL,
            branch_sequence INTEGER NOT NULL CHECK (branch_sequence >= 1),
            lease_owner TEXT NOT NULL CHECK (length(trim(lease_owner)) > 0),
            claimed_at TEXT NOT NULL,
            lease_expires_at TEXT NOT NULL,
            failed_at TEXT NOT NULL,
            next_retry_at TEXT NOT NULL,
            error_code TEXT NOT NULL CHECK (length(trim(error_code)) > 0),
            retry_count_after INTEGER NOT NULL CHECK (retry_count_after >= 1),
            FOREIGN KEY (branch_id, outbox_id, branch_sequence)
                REFERENCES cloud_sync_outbox (
                    branch_id, outbox_id, branch_sequence)
                ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS ix_cloud_sync_delivery_failures_outbox
            ON cloud_sync_delivery_failures (
                branch_id, outbox_id, branch_sequence, failed_at);
        """;

    private const string SchemaVersion19 = """
        ALTER TABLE cloud_sync_delivery_failures
            ADD COLUMN expected_branch_sequence INTEGER NULL
            CHECK (
                expected_branch_sequence IS NULL
                OR (
                    expected_branch_sequence >= 1
                    AND expected_branch_sequence < branch_sequence));
        """;

    private const string SchemaVersion20 = """
        CREATE TABLE IF NOT EXISTS cloud_sync_sequence_replay_requests (
            recovery_id TEXT NOT NULL PRIMARY KEY CHECK (
                length(trim(recovery_id)) > 0),
            branch_id TEXT NOT NULL CHECK (length(trim(branch_id)) > 0),
            expected_branch_sequence INTEGER NOT NULL CHECK (
                expected_branch_sequence >= 1),
            received_branch_sequence INTEGER NOT NULL CHECK (
                received_branch_sequence > expected_branch_sequence),
            expected_outbox_id TEXT NOT NULL,
            requested_at TEXT NOT NULL,
            completed_at TEXT NULL,
            FOREIGN KEY (
                branch_id, expected_outbox_id, expected_branch_sequence)
                REFERENCES cloud_sync_outbox (
                    branch_id, outbox_id, branch_sequence)
                ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS ix_cloud_sync_sequence_replay_pending
            ON cloud_sync_sequence_replay_requests (
                branch_id, expected_branch_sequence, requested_at)
            WHERE completed_at IS NULL;

        CREATE UNIQUE INDEX IF NOT EXISTS
            ux_cloud_sync_sequence_replay_active
            ON cloud_sync_sequence_replay_requests (
                branch_id, expected_branch_sequence)
            WHERE completed_at IS NULL;
        """;

    private const string SchemaVersion21 = """
        CREATE TABLE IF NOT EXISTS cloud_sync_sequence_replay_leases (
            recovery_id TEXT NOT NULL PRIMARY KEY
                REFERENCES cloud_sync_sequence_replay_requests (recovery_id)
                ON DELETE CASCADE,
            retry_count INTEGER NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
            next_retry_at TEXT NULL,
            lease_owner TEXT NULL CHECK (
                lease_owner IS NULL OR length(trim(lease_owner)) > 0),
            claimed_at TEXT NULL,
            lease_expires_at TEXT NULL,
            CHECK (
                (lease_owner IS NULL AND claimed_at IS NULL AND lease_expires_at IS NULL)
                OR (lease_owner IS NOT NULL AND claimed_at IS NOT NULL
                    AND lease_expires_at IS NOT NULL
                    AND julianday(claimed_at) IS NOT NULL
                    AND julianday(lease_expires_at) IS NOT NULL
                    AND julianday(lease_expires_at) > julianday(claimed_at)))
        );
        """;

    private const string SchemaVersion27 = """
        CREATE TABLE IF NOT EXISTS cancellation_confirmations (
            branch_id TEXT NOT NULL,
            cancellation_request_id TEXT NOT NULL,
            employee_id TEXT NOT NULL,
            occurred_at TEXT NOT NULL,
            details_json TEXT NOT NULL CHECK (json_valid(details_json)),
            PRIMARY KEY (branch_id, cancellation_request_id),
            FOREIGN KEY (branch_id, cancellation_request_id)
                REFERENCES cancellation_requests (branch_id, cancellation_request_id)
        );
        CREATE TRIGGER IF NOT EXISTS cancellation_confirmations_no_update
        BEFORE UPDATE ON cancellation_confirmations BEGIN SELECT RAISE(ABORT, 'Immutable cancellation confirmation'); END;
        CREATE TRIGGER IF NOT EXISTS cancellation_confirmations_no_delete
        BEFORE DELETE ON cancellation_confirmations BEGIN SELECT RAISE(ABORT, 'Immutable cancellation confirmation'); END;
        """;

    private const string SchemaVersion26 = """
        CREATE TABLE IF NOT EXISTS cancellation_production_checks (
            branch_id TEXT NOT NULL,
            cancellation_request_id TEXT NOT NULL,
            order_line_id TEXT NOT NULL,
            not_started INTEGER NOT NULL CHECK (not_started >= 0),
            in_progress INTEGER NOT NULL CHECK (in_progress >= 0),
            completed INTEGER NOT NULL CHECK (completed >= 0),
            not_applicable INTEGER NOT NULL CHECK (not_applicable >= 0),
            recorded_by TEXT NOT NULL,
            recorded_at TEXT NOT NULL,
            PRIMARY KEY (branch_id, cancellation_request_id, order_line_id),
            FOREIGN KEY (branch_id, cancellation_request_id, order_line_id)
                REFERENCES cancellation_request_lines (branch_id, cancellation_request_id, order_line_id)
        );
        """;

    private const string SchemaVersion25 = """
        CREATE TABLE IF NOT EXISTS cancellation_inspection_snapshots (
            snapshot_id TEXT NOT NULL PRIMARY KEY,
            branch_id TEXT NOT NULL,
            request_id TEXT NOT NULL,
            table_session_id TEXT NOT NULL,
            content_schema_version INTEGER NOT NULL CHECK (content_schema_version = 1),
            content_json TEXT NOT NULL,
            content_sha256 TEXT NOT NULL CHECK (length(content_sha256) = 64),
            UNIQUE (branch_id, request_id)
        );

        CREATE TABLE print_jobs_v25 (
            print_job_id TEXT NOT NULL PRIMARY KEY,
            branch_id TEXT NOT NULL,
            request_id TEXT NOT NULL,
            table_session_id TEXT NOT NULL,
            snapshot_id TEXT NOT NULL,
            purpose TEXT NOT NULL CHECK (purpose IN ('BillPreview', 'KitchenOrder', 'CancellationInspection')),
            target_station TEXT NOT NULL CHECK (length(trim(target_station)) > 0),
            status TEXT NOT NULL CHECK (status IN (
                'PrintQueued', 'Dispatching', 'PrintDispatched', 'Failed', 'Unknown', 'Completed')),
            attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
            next_retry_at TEXT NULL,
            last_error TEXT NULL,
            blocked_reason TEXT NULL,
            created_at TEXT NOT NULL,
            original_print_job_id TEXT NULL,
            is_reprint INTEGER NOT NULL DEFAULT 0 CHECK (is_reprint IN (0, 1)),
            assigned_printer_id TEXT NULL REFERENCES printer_profiles (printer_id),
            lease_owner TEXT NULL CHECK (lease_owner IS NULL OR length(trim(lease_owner)) > 0),
            lease_expires_at TEXT NULL,
            FOREIGN KEY (original_print_job_id) REFERENCES print_jobs_v25 (print_job_id),
            UNIQUE (branch_id, request_id, purpose, target_station)
        );

        INSERT INTO print_jobs_v25 (
            print_job_id, branch_id, request_id, table_session_id, snapshot_id, purpose,
            target_station, status, attempt_count, next_retry_at, last_error, blocked_reason,
            created_at, original_print_job_id, is_reprint, assigned_printer_id, lease_owner, lease_expires_at)
        SELECT print_job_id, branch_id, request_id, table_session_id, snapshot_id, purpose,
               target_station, status, attempt_count, next_retry_at, last_error, blocked_reason,
               created_at, original_print_job_id, is_reprint, assigned_printer_id, lease_owner, lease_expires_at
        FROM print_jobs;

        DROP TABLE print_jobs;
        ALTER TABLE print_jobs_v25 RENAME TO print_jobs;
        CREATE INDEX ix_print_jobs_dispatch ON print_jobs (status, next_retry_at, created_at);
        """;

    private const string SchemaVersion24 = """
        CREATE TABLE IF NOT EXISTS cancellation_request_lines (
            branch_id TEXT NOT NULL,
            cancellation_request_id TEXT NOT NULL,
            order_line_id TEXT NOT NULL,
            requested_quantity INTEGER NOT NULL CHECK (requested_quantity > 0),
            PRIMARY KEY (branch_id, cancellation_request_id, order_line_id),
            FOREIGN KEY (branch_id, cancellation_request_id)
                REFERENCES cancellation_requests (branch_id, cancellation_request_id),
            FOREIGN KEY (branch_id, order_line_id)
                REFERENCES order_lines (branch_id, order_line_id)
        );

        CREATE INDEX IF NOT EXISTS ix_cancellation_request_lines_order_line
            ON cancellation_request_lines (branch_id, order_line_id);
        """;

    private const string SchemaVersion23 = """
        CREATE TABLE IF NOT EXISTS master_data_table_registries (
            branch_id TEXT NOT NULL,
            master_data_version TEXT NOT NULL,
            PRIMARY KEY (branch_id, master_data_version),
            FOREIGN KEY (branch_id, master_data_version)
                REFERENCES master_data_packages (branch_id, master_data_version)
        );

        CREATE TABLE IF NOT EXISTS master_data_tables (
            branch_id TEXT NOT NULL,
            master_data_version TEXT NOT NULL,
            table_id TEXT NOT NULL CHECK (length(trim(table_id)) > 0),
            display_name TEXT NOT NULL CHECK (length(trim(display_name)) > 0),
            zone TEXT NULL,
            display_order INTEGER NOT NULL CHECK (display_order >= 0),
            PRIMARY KEY (branch_id, master_data_version, table_id),
            FOREIGN KEY (branch_id, master_data_version)
                REFERENCES master_data_table_registries (branch_id, master_data_version)
        );
        """;

    private const string SchemaVersion22 = """
        CREATE UNIQUE INDEX IF NOT EXISTS ux_cloud_sync_replay_request_identity
            ON cloud_sync_sequence_replay_requests (
                recovery_id, branch_id, expected_outbox_id, expected_branch_sequence);

        CREATE TABLE IF NOT EXISTS cloud_sync_sequence_replay_failures (
            failure_id TEXT NOT NULL PRIMARY KEY CHECK (length(trim(failure_id)) > 0),
            recovery_id TEXT NOT NULL,
            branch_id TEXT NOT NULL,
            outbox_id TEXT NOT NULL,
            branch_sequence INTEGER NOT NULL CHECK (branch_sequence >= 1),
            lease_owner TEXT NOT NULL CHECK (length(trim(lease_owner)) > 0),
            claimed_at TEXT NOT NULL,
            lease_expires_at TEXT NOT NULL,
            failed_at TEXT NOT NULL,
            next_retry_at TEXT NOT NULL,
            error_code TEXT NOT NULL CHECK (length(trim(error_code)) > 0),
            retry_count_after INTEGER NOT NULL CHECK (retry_count_after >= 1),
            expected_branch_sequence INTEGER NULL CHECK (
                expected_branch_sequence IS NULL OR (
                    expected_branch_sequence >= 1 AND expected_branch_sequence < branch_sequence)),
            CHECK (julianday(claimed_at) IS NOT NULL
                AND julianday(lease_expires_at) IS NOT NULL
                AND julianday(failed_at) IS NOT NULL
                AND julianday(next_retry_at) IS NOT NULL
                AND julianday(failed_at) >= julianday(claimed_at)
                AND julianday(failed_at) < julianday(lease_expires_at)
                AND julianday(next_retry_at) > julianday(failed_at)),
            FOREIGN KEY (recovery_id, branch_id, outbox_id, branch_sequence)
                REFERENCES cloud_sync_sequence_replay_requests (
                    recovery_id, branch_id, expected_outbox_id, expected_branch_sequence)
                ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS ix_cloud_sync_replay_failures_recovery
            ON cloud_sync_sequence_replay_failures (recovery_id, failed_at);
        """;

    public static async Task InitializeAsync(
        SqliteConnection connection,
        CancellationToken cancellationToken)
    {
        using var settingsCommand = connection.CreateCommand();
        settingsCommand.CommandText = "PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;";
        await settingsCommand.ExecuteNonQueryAsync(cancellationToken);

        settingsCommand.CommandText = "PRAGMA foreign_keys;";
        var foreignKeysEnabled = (long)(await settingsCommand.ExecuteScalarAsync(cancellationToken))! == 1;
        if (foreignKeysEnabled)
        {
            settingsCommand.CommandText = "PRAGMA foreign_keys = OFF;";
            await settingsCommand.ExecuteNonQueryAsync(cancellationToken);
        }

        try
        {
            await MigrateAsync(connection, cancellationToken);
        }
        finally
        {
            if (foreignKeysEnabled)
            {
                settingsCommand.CommandText = "PRAGMA foreign_keys = ON;";
                await settingsCommand.ExecuteNonQueryAsync(CancellationToken.None);
            }
        }
    }

    private static async Task MigrateAsync(SqliteConnection connection, CancellationToken cancellationToken)
    {
        await using var transaction = connection.BeginTransaction(deferred: false);
        var storedVersion = await ReadVersionAsync(connection, transaction, cancellationToken);
        if (storedVersion > CurrentVersion || storedVersion < 0)
        {
            throw new InvalidOperationException(
                $"Unsupported branch database schema version {storedVersion}; expected at most {CurrentVersion}.");
        }

        if (storedVersion < 1)
        {
            await ExecuteAsync(connection, transaction, SchemaVersion1, cancellationToken);
        }

        if (storedVersion < 2)
        {
            await ExecuteAsync(connection, transaction, SchemaVersion2, cancellationToken);
        }

        if (storedVersion < 3)
        {
            await ExecuteAsync(connection, transaction, SchemaVersion3, cancellationToken);
        }

        if (storedVersion < 4)
        {
            await ExecuteAsync(connection, transaction, SchemaVersion4, cancellationToken);
        }

        if (storedVersion < 5)
        {
            await ExecuteAsync(connection, transaction, SchemaVersion5, cancellationToken);
        }

        if (storedVersion < 6)
        {
            await ExecuteAsync(connection, transaction, SchemaVersion6, cancellationToken);
        }

        if (storedVersion < 7)
        {
            await MigrateToVersion7Async(connection, transaction, cancellationToken);
        }

        if (storedVersion < 8)
        {
            await ExecuteAsync(connection, transaction, SchemaVersion8, cancellationToken);
        }

        if (storedVersion < 9)
        {
            await MigrateToVersion9Async(connection, transaction, cancellationToken);
        }

        if (storedVersion < 10)
        {
            await ExecuteAsync(connection, transaction, SchemaVersion10, cancellationToken);
        }

        if (storedVersion < 11)
        {
            await ExecuteAsync(connection, transaction, SchemaVersion11, cancellationToken);
        }

        if (storedVersion < 12)
        {
            await ExecuteAsync(connection, transaction, SchemaVersion12, cancellationToken);
        }

        if (storedVersion < 13)
        {
            await ExecuteAsync(connection, transaction, SchemaVersion13, cancellationToken);
        }

        if (storedVersion < 14)
        {
            await ExecuteAsync(connection, transaction, SchemaVersion14, cancellationToken);
        }

        if (storedVersion < 15)
        {
            await ExecuteAsync(connection, transaction, SchemaVersion15, cancellationToken);
        }

        if (storedVersion < 16)
        {
            await MigrateToVersion16Async(
                connection,
                transaction,
                cancellationToken);
        }

        if (storedVersion < 17)
        {
            await MigrateToVersion17Async(
                connection,
                transaction,
                cancellationToken);
        }

        if (storedVersion < 18)
        {
            await ExecuteAsync(
                connection,
                transaction,
                SchemaVersion18,
                cancellationToken);
        }

        if (storedVersion < 19)
        {
            await MigrateToVersion19Async(
                connection,
                transaction,
                cancellationToken);
        }

        if (storedVersion < 20)
        {
            await ExecuteAsync(
                connection,
                transaction,
                SchemaVersion20,
                cancellationToken);
        }

        if (storedVersion < 21)
        {
            await ExecuteAsync(
                connection,
                transaction,
                SchemaVersion21,
                cancellationToken);
        }

        if (storedVersion < 22)
        {
            await ExecuteAsync(connection, transaction, SchemaVersion22, cancellationToken);
        }

        if (storedVersion < 23)
        {
            await ExecuteAsync(connection, transaction, SchemaVersion23, cancellationToken);
        }

        if (storedVersion < 24)
        {
            await ExecuteAsync(connection, transaction, SchemaVersion24, cancellationToken);
        }

        if (storedVersion < 25)
        {
            await ExecuteAsync(connection, transaction, SchemaVersion25, cancellationToken);
            await ExecuteAsync(connection, transaction, SchemaVersion7PrintJobGuards, cancellationToken);
            await ExecuteAsync(connection, transaction, SchemaVersion9, cancellationToken);
            using var check = connection.CreateCommand();
            check.Transaction = transaction;
            check.CommandText = "PRAGMA foreign_key_check;";
            if (await check.ExecuteScalarAsync(cancellationToken) is not null)
            {
                throw new InvalidOperationException("Branch migration would leave invalid foreign keys.");
            }
        }

        if (storedVersion < 26)
        {
            await ExecuteAsync(connection, transaction, SchemaVersion26, cancellationToken);
        }

        if (storedVersion < 27)
        {
            await ExecuteAsync(connection, transaction, SchemaVersion27, cancellationToken);
        }

        if (storedVersion < 28)
        {
            await ExecuteAsync(connection, transaction, """
                CREATE TABLE IF NOT EXISTS cancellation_request_reasons (
                    branch_id TEXT NOT NULL,
                    cancellation_request_id TEXT NOT NULL,
                    reason TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND 500),
                    PRIMARY KEY (branch_id, cancellation_request_id),
                    FOREIGN KEY (branch_id, cancellation_request_id)
                        REFERENCES cancellation_requests (branch_id, cancellation_request_id)
                );
                """, cancellationToken);
        }

        if (storedVersion < 29)
        {
            await ExecuteAsync(connection, transaction, """
                CREATE TABLE IF NOT EXISTS cash_sale_open_shifts (
                    branch_id TEXT NOT NULL PRIMARY KEY,
                    shift_id TEXT NOT NULL,
                    store_session_id TEXT NOT NULL,
                    business_date TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS cash_sales (
                    branch_id TEXT NOT NULL,
                    request_id TEXT NOT NULL,
                    table_session_id TEXT NOT NULL,
                    result_json TEXT NOT NULL CHECK (json_valid(result_json)),
                    bill_snapshot_json TEXT NOT NULL CHECK (json_valid(bill_snapshot_json)),
                    PRIMARY KEY (branch_id, request_id),
                    UNIQUE (branch_id, table_session_id),
                    FOREIGN KEY (branch_id, table_session_id) REFERENCES table_sessions (branch_id, table_session_id)
                );
                CREATE TABLE IF NOT EXISTS simulated_cash_receipt_jobs (
                    branch_id TEXT NOT NULL,
                    request_id TEXT NOT NULL,
                    receipt_number TEXT NOT NULL,
                    queued_at TEXT NOT NULL,
                    PRIMARY KEY (branch_id, request_id),
                    UNIQUE (branch_id, receipt_number),
                    FOREIGN KEY (branch_id, request_id) REFERENCES cash_sales (branch_id, request_id)
                );
                """, cancellationToken);
        }

        if (storedVersion < 30)
        {
            await ExecuteAsync(connection, transaction, """
                CREATE TABLE IF NOT EXISTS store_lifecycle_sessions (
                    branch_id TEXT NOT NULL,
                    store_session_id TEXT NOT NULL,
                    is_closed INTEGER NOT NULL CHECK (is_closed IN (0, 1)),
                    PRIMARY KEY (branch_id, store_session_id)
                );
                CREATE UNIQUE INDEX IF NOT EXISTS ux_store_lifecycle_open
                    ON store_lifecycle_sessions(branch_id) WHERE is_closed = 0;
                CREATE TABLE IF NOT EXISTS store_lifecycle_commands (
                    sequence INTEGER PRIMARY KEY AUTOINCREMENT,
                    branch_id TEXT NOT NULL,
                    request_id TEXT NOT NULL,
                    store_session_id TEXT NOT NULL,
                    command_json TEXT NOT NULL CHECK (json_valid(command_json)),
                    result_json TEXT NOT NULL CHECK (json_valid(result_json)),
                    UNIQUE (branch_id, request_id),
                    FOREIGN KEY (branch_id, store_session_id)
                        REFERENCES store_lifecycle_sessions(branch_id, store_session_id)
                );
                CREATE INDEX IF NOT EXISTS ix_store_lifecycle_history ON store_lifecycle_commands(branch_id,store_session_id,sequence);
                """, cancellationToken);
        }

        if (storedVersion < 31)
        {
            await ExecuteAsync(connection, transaction, """
                CREATE TABLE IF NOT EXISTS store_lifecycle_retirements (
                    branch_id TEXT NOT NULL,
                    request_id TEXT NOT NULL,
                    device_id TEXT NOT NULL,
                    target_json TEXT NOT NULL CHECK (json_valid(target_json)),
                    retired_by_employee_id TEXT NOT NULL,
                    retired_at TEXT NOT NULL,
                    PRIMARY KEY (branch_id, request_id)
                );
                """, cancellationToken);
        }

        if (storedVersion < 32)
        {
            await ExecuteAsync(connection, transaction, """
                CREATE TABLE IF NOT EXISTS store_lifecycle_cash_snapshots (
                    branch_id TEXT NOT NULL,
                    request_id TEXT NOT NULL,
                    store_session_id TEXT NOT NULL,
                    shift_id TEXT NOT NULL,
                    summary_json TEXT NOT NULL CHECK (json_valid(summary_json)),
                    PRIMARY KEY (branch_id, request_id),
                    UNIQUE (branch_id, store_session_id, shift_id),
                    FOREIGN KEY (branch_id, request_id)
                        REFERENCES store_lifecycle_commands(branch_id, request_id)
                );
                """, cancellationToken);
        }

        if (storedVersion < 33)
        {
            await ExecuteAsync(connection, transaction, """
                CREATE TABLE IF NOT EXISTS closing_report_outbox (
                    sequence INTEGER PRIMARY KEY AUTOINCREMENT,
                    report_id TEXT NOT NULL UNIQUE,
                    branch_id TEXT NOT NULL,
                    request_id TEXT NOT NULL,
                    operation TEXT NOT NULL CHECK (operation IN ('CloseShift','CloseStore')),
                    payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
                    created_at TEXT NOT NULL,
                    available_at TEXT NOT NULL,
                    lease_id TEXT NULL,
                    lease_owner TEXT NULL,
                    lease_expires_at TEXT NULL,
                    attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
                    delivered_at TEXT NULL,
                    last_failure TEXT NULL,
                    UNIQUE (branch_id,request_id),
                    FOREIGN KEY (branch_id,request_id) REFERENCES store_lifecycle_commands(branch_id,request_id),
                    CHECK ((lease_id IS NULL AND lease_owner IS NULL AND lease_expires_at IS NULL) OR
                        (lease_id IS NOT NULL AND lease_owner IS NOT NULL AND lease_expires_at IS NOT NULL))
                );
                CREATE INDEX IF NOT EXISTS ix_closing_report_pending
                    ON closing_report_outbox(branch_id,sequence) WHERE delivered_at IS NULL;
                """, cancellationToken);
            await SqliteClosingReportOutboxWriter.EnqueueAsync(connection, transaction, null, null, cancellationToken);
        }

        if (storedVersion < 34)
        {
            await ExecuteAsync(connection, transaction, """
                CREATE TABLE IF NOT EXISTS closing_report_lifecycle_snapshots (
                    branch_id TEXT NOT NULL,
                    request_id TEXT NOT NULL,
                    store_session_id TEXT NOT NULL,
                    shift_id TEXT NOT NULL,
                    context_json TEXT NOT NULL CHECK (json_valid(context_json)),
                    PRIMARY KEY (branch_id, request_id),
                    UNIQUE (branch_id, store_session_id, shift_id),
                    FOREIGN KEY (branch_id, request_id)
                        REFERENCES closing_report_outbox(branch_id, request_id)
                );
                """, cancellationToken);
        }

        if (storedVersion < 35)
        {
            await ExecuteAsync(connection, transaction, """
                CREATE TABLE IF NOT EXISTS closing_report_context_outbox (
                    sequence INTEGER PRIMARY KEY AUTOINCREMENT,
                    context_id TEXT NOT NULL UNIQUE,
                    branch_id TEXT NOT NULL,
                    request_id TEXT NOT NULL,
                    payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
                    created_at TEXT NOT NULL,
                    available_at TEXT NOT NULL,
                    lease_id TEXT NULL,
                    lease_owner TEXT NULL,
                    lease_expires_at TEXT NULL,
                    attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
                    delivered_at TEXT NULL,
                    last_failure TEXT NULL,
                    UNIQUE (branch_id,request_id),
                    FOREIGN KEY (branch_id,request_id) REFERENCES closing_report_lifecycle_snapshots(branch_id,request_id),
                    CHECK ((lease_id IS NULL AND lease_owner IS NULL AND lease_expires_at IS NULL) OR
                        (lease_id IS NOT NULL AND lease_owner IS NOT NULL AND lease_expires_at IS NOT NULL))
                );
                CREATE INDEX IF NOT EXISTS ix_closing_context_pending
                    ON closing_report_context_outbox(branch_id,sequence) WHERE delivered_at IS NULL;
                """, cancellationToken);
            await SqliteClosingLifecycleOutboxWriter.EnqueueAsync(connection, transaction, null, null, cancellationToken);
        }

        if (storedVersion < 36)
        {
            await MigrateKitchenReprintAsync(connection, transaction, cancellationToken);
        }

        if (storedVersion < 37)
        {
            await MigrateManualDrawerAsync(connection, transaction, cancellationToken);
        }

        if (storedVersion < 38)
        {
            await MigrateManualDrawerDeliveryAsync(connection, transaction, cancellationToken);
        }

        if (storedVersion < 39)
        {
            await ExecuteAsync(connection, transaction, """
                CREATE TABLE IF NOT EXISTS cancel_payment_requests (
                    branch_id TEXT NOT NULL,
                    request_id TEXT NOT NULL,
                    request_json TEXT NOT NULL,
                    PRIMARY KEY (branch_id, request_id)
                );
                """, cancellationToken);
        }

        if (storedVersion < 40)
        {
            await ExecuteAsync(connection, transaction, """
                CREATE TABLE IF NOT EXISTS close_table_requests (
                    branch_id TEXT NOT NULL,
                    request_id TEXT NOT NULL,
                    request_json TEXT NOT NULL CHECK(json_valid(request_json)),
                    PRIMARY KEY(branch_id,request_id)
                );
                """, cancellationToken);
        }

        if (storedVersion < 41)
        {
            await ExecuteAsync(connection, transaction, """
                CREATE TABLE IF NOT EXISTS change_table_requests (
                    branch_id TEXT NOT NULL,
                    request_id TEXT NOT NULL,
                    request_json TEXT NOT NULL CHECK(json_valid(request_json)),
                    PRIMARY KEY(branch_id,request_id)
                );
                """, cancellationToken);
        }

        if (storedVersion < 42) await ExecuteAsync(connection, transaction, SchemaVersion42, cancellationToken);
        if (storedVersion < 43) await ExecuteAsync(connection, transaction, SchemaVersion43, cancellationToken);
        if (storedVersion < 44) await ExecuteAsync(connection, transaction, SchemaVersion44, cancellationToken);
        if (storedVersion < 45) await ExecuteAsync(connection, transaction, SchemaVersion45, cancellationToken);
        if (storedVersion < 46) await MigrateTransferItemsAsync(connection, transaction, cancellationToken);
        if (storedVersion < 47) await ExecuteAsync(connection, transaction, SchemaVersion47, cancellationToken);

        if (storedVersion < 48) await MigratePriceOverridesAsync(connection, transaction, cancellationToken);
        if (storedVersion < 49) await ExecuteAsync(connection, transaction, SchemaVersion49, cancellationToken);
        if (storedVersion < 50) await ExecuteAsync(connection, transaction, SchemaVersion50, cancellationToken);

        if (storedVersion != CurrentVersion)
        {
            await ExecuteAsync(
                connection,
                transaction,
                $"PRAGMA user_version = {CurrentVersion};",
                cancellationToken);
        }

        await transaction.CommitAsync(cancellationToken);
    }

    private static async Task MigrateToVersion19Async(
        SqliteConnection connection,
        SqliteTransaction transaction,
        CancellationToken cancellationToken)
    {
        if (!await ColumnExistsAsync(
                connection,
                transaction,
                "cloud_sync_delivery_failures",
                "expected_branch_sequence",
                cancellationToken))
        {
            await ExecuteAsync(
                connection,
                transaction,
                SchemaVersion19,
                cancellationToken);
        }
    }

    private static async Task<int> ReadVersionAsync(
        SqliteConnection connection,
        SqliteTransaction transaction,
        CancellationToken cancellationToken)
    {
        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = "PRAGMA user_version;";
        return Convert.ToInt32(
            await command.ExecuteScalarAsync(cancellationToken),
            CultureInfo.InvariantCulture);
    }

    private static async Task MigrateToVersion7Async(
        SqliteConnection connection,
        SqliteTransaction transaction,
        CancellationToken cancellationToken)
    {
        if (!await ColumnExistsAsync(
                connection,
                transaction,
                "master_data_sellable_items",
                "production_station_id",
                cancellationToken))
        {
            await ExecuteAsync(
                connection,
                transaction,
                """
                ALTER TABLE master_data_sellable_items
                    ADD COLUMN production_station_id TEXT NULL
                    CHECK (production_station_id IS NULL OR length(trim(production_station_id)) > 0);
                """,
                cancellationToken);
        }

        if (!await ColumnExistsAsync(
                connection,
                transaction,
                "order_lines",
                "production_station_id",
                cancellationToken))
        {
            await ExecuteAsync(
                connection,
                transaction,
                """
                ALTER TABLE order_lines
                    ADD COLUMN production_station_id TEXT NULL
                    CHECK (production_station_id IS NULL OR length(trim(production_station_id)) > 0);
                """,
                cancellationToken);
        }

        await ExecuteAsync(
            connection,
            transaction,
            SchemaVersion7ProductionSnapshots,
            cancellationToken);

        var printJobsSql = await ReadTableSqlAsync(
            connection,
            transaction,
            "print_jobs",
            cancellationToken);
        if (!printJobsSql.Contains("KitchenOrder", StringComparison.Ordinal))
        {
            await ExecuteAsync(
                connection,
                transaction,
                SchemaVersion7PrintJobs,
                cancellationToken);
        }

        await ExecuteAsync(
            connection,
            transaction,
            SchemaVersion7PrintJobGuards,
            cancellationToken);
    }

    private static async Task<bool> ColumnExistsAsync(
        SqliteConnection connection,
        SqliteTransaction transaction,
        string tableName,
        string columnName,
        CancellationToken cancellationToken)
    {
        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = $"PRAGMA table_info({tableName});";
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
        {
            if (string.Equals(reader.GetString(1), columnName, StringComparison.Ordinal))
            {
                return true;
            }
        }

        return false;
    }

    private static async Task MigrateToVersion9Async(
        SqliteConnection connection,
        SqliteTransaction transaction,
        CancellationToken cancellationToken)
    {
        if (!await ColumnExistsAsync(
                connection,
                transaction,
                "print_jobs",
                "assigned_printer_id",
                cancellationToken))
        {
            await ExecuteAsync(
                connection,
                transaction,
                """
                ALTER TABLE print_jobs
                    ADD COLUMN assigned_printer_id TEXT NULL
                    REFERENCES printer_profiles (printer_id);
                """,
                cancellationToken);
        }

        if (!await ColumnExistsAsync(
                connection,
                transaction,
                "print_jobs",
                "lease_owner",
                cancellationToken))
        {
            await ExecuteAsync(
                connection,
                transaction,
                """
                ALTER TABLE print_jobs
                    ADD COLUMN lease_owner TEXT NULL CHECK (
                        lease_owner IS NULL OR length(trim(lease_owner)) > 0);
                """,
                cancellationToken);
        }

        if (!await ColumnExistsAsync(
                connection,
                transaction,
                "print_jobs",
                "lease_expires_at",
                cancellationToken))
        {
            await ExecuteAsync(
                connection,
                transaction,
                "ALTER TABLE print_jobs ADD COLUMN lease_expires_at TEXT NULL;",
                cancellationToken);
        }

        await ExecuteAsync(connection, transaction, SchemaVersion9, cancellationToken);
    }

    private static async Task MigrateToVersion16Async(
        SqliteConnection connection,
        SqliteTransaction transaction,
        CancellationToken cancellationToken)
    {
        if (!await ColumnExistsAsync(
                connection,
                transaction,
                "cloud_sync_outbox",
                "branch_sequence",
                cancellationToken))
        {
            await ExecuteAsync(
                connection,
                transaction,
                """
                ALTER TABLE cloud_sync_outbox
                    ADD COLUMN branch_sequence INTEGER NULL
                    CHECK (branch_sequence >= 1);
                """,
                cancellationToken);
        }

        await ExecuteAsync(
            connection,
            transaction,
            SchemaVersion16AfterColumn,
            cancellationToken);
    }

    private static async Task MigrateToVersion17Async(
        SqliteConnection connection,
        SqliteTransaction transaction,
        CancellationToken cancellationToken)
    {
        if (!await ColumnExistsAsync(
                connection,
                transaction,
                "cloud_sync_outbox",
                "lease_owner",
                cancellationToken))
        {
            await ExecuteAsync(
                connection,
                transaction,
                """
                ALTER TABLE cloud_sync_outbox
                    ADD COLUMN lease_owner TEXT NULL
                    CHECK (lease_owner IS NULL OR length(trim(lease_owner)) > 0);
                """,
                cancellationToken);
        }

        if (!await ColumnExistsAsync(
                connection,
                transaction,
                "cloud_sync_outbox",
                "claimed_at",
                cancellationToken))
        {
            await ExecuteAsync(
                connection,
                transaction,
                "ALTER TABLE cloud_sync_outbox ADD COLUMN claimed_at TEXT NULL;",
                cancellationToken);
        }

        if (!await ColumnExistsAsync(
                connection,
                transaction,
                "cloud_sync_outbox",
                "lease_expires_at",
                cancellationToken))
        {
            await ExecuteAsync(
                connection,
                transaction,
                "ALTER TABLE cloud_sync_outbox ADD COLUMN lease_expires_at TEXT NULL;",
                cancellationToken);
        }

        await ExecuteAsync(
            connection,
            transaction,
            SchemaVersion17AfterColumns,
            cancellationToken);
    }

    private static async Task<string> ReadTableSqlAsync(
        SqliteConnection connection,
        SqliteTransaction transaction,
        string tableName,
        CancellationToken cancellationToken)
    {
        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = $name;";
        command.Parameters.AddWithValue("$name", tableName);
        return await command.ExecuteScalarAsync(cancellationToken) as string
            ?? throw new InvalidOperationException($"Required table '{tableName}' was not found.");
    }

    private static async Task ExecuteAsync(
        SqliteConnection connection,
        SqliteTransaction transaction,
        string sql,
        CancellationToken cancellationToken)
    {
        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = sql;
        await command.ExecuteNonQueryAsync(cancellationToken);
    }
}

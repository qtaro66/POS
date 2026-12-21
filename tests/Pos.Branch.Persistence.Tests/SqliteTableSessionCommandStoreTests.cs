using Microsoft.Data.Sqlite;
using Pos.Application.MasterData;
using Pos.Application.Orders;
using Pos.Application.Printing;
using Pos.Application.TableSessions;
using Pos.Application.Time;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Domain.TableSessions;
using Pos.Printing.Abstractions;

namespace Pos.Branch.Infrastructure.Sqlite.Tests;

public sealed partial class SqliteTableSessionCommandStoreTests
{
    private static readonly DateTimeOffset Now = new(2026, 10, 13, 10, 0, 0, TimeSpan.Zero);

    [Fact]
    public async Task Cancellation_reserves_available_quantity_once_and_rejects_a_batch_atomically()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync();
        var service = Service(store);
        await database.SeedCatalogAsync("BRANCH-01", "MASTER-1");
        await service.OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        Assert.Equal(BranchCommandOutcome.BranchAccepted,
            (await service.SubmitOrderAsync(SubmitCommand("ORDER-1", "BATCH-1"))).Outcome);
        var line = await database.ScalarAsync<string>("SELECT order_line_id FROM order_lines ORDER BY line_sequence LIMIT 1;");
        var quantity = await database.ScalarAsync<long>("SELECT active_quantity FROM order_lines ORDER BY line_sequence LIMIT 1;");
        var first = OpenCommand("CANCEL-1", "TS-1", "A04").Metadata;
        var second = OpenCommand("CANCEL-2", "TS-1", "A04").Metadata;

        var invalid = await service.RequestCancellationAsync(second,
            new Dictionary<string, int> { [line] = 1, ["missing"] = 1 });
        Assert.Equal("CancellationQuantityUnavailable", invalid.ErrorCode);
        Assert.Equal(0L, await database.ScalarAsync<long>("SELECT COUNT(*) FROM cancellation_requests;"));

        var selection = new Dictionary<string, int> { [line] = checked((int)quantity) };
        var accepted = await service.RequestCancellationAsync(first, selection, reason: "Customer changed their mind");
        Assert.Equal(BranchCommandOutcome.BranchAccepted, accepted.Outcome);
        Assert.Equal(accepted, await service.RequestCancellationAsync(first, selection));
        var third = OpenCommand("CANCEL-3", "TS-1", "A04").Metadata;
        Assert.Equal("CancellationQuantityUnavailable", (await service.RequestCancellationAsync(third, selection)).ErrorCode);
        Assert.Equal(1L, await database.ScalarAsync<long>("SELECT COUNT(*) FROM cancellation_request_lines;"));
        var job = await store.QueueCancellationInspectionAsync("BRANCH-01", "CANCEL-1", Now, default);
        Assert.NotNull(job);
        Assert.Equal(job, await store.QueueCancellationInspectionAsync("BRANCH-01", "CANCEL-1", Now, default));
        Assert.Null(await store.QueueCancellationInspectionAsync("BRANCH-02", "CANCEL-1", Now, default));
        Assert.Equal(1L, await database.ScalarAsync<long>("SELECT COUNT(*) FROM print_jobs WHERE purpose = 'CancellationInspection';"));
        Assert.Equal("ProductionStatusChecking", await database.ScalarAsync<string>("SELECT status FROM cancellation_requests;"));
        var hasProduction = await database.ScalarAsync<long>("SELECT production_station_id IS NOT NULL FROM order_lines ORDER BY line_sequence LIMIT 1;") == 1;
        var count = checked((int)quantity);
        CancellationProductionCheck check = new(line, hasProduction ? count : 0, 0, 0, hasProduction ? 0 : count);
        Assert.False(await store.RecordCancellationProductionAsync("BRANCH-02", "CANCEL-1", "EMP", Now, [check], default));
        Assert.False(await store.RecordCancellationProductionAsync("BRANCH-01", "CANCEL-1", "EMP", Now, [check with { Completed = 1 }], default));
        Assert.True(await store.RecordCancellationProductionAsync("BRANCH-01", "CANCEL-1", "EMP", Now, [check], default));
        Assert.True(await store.RecordCancellationProductionAsync("BRANCH-01", "CANCEL-1", "EMP", Now, [check], default));
        Assert.Equal("StatusRecorded", await database.ScalarAsync<string>("SELECT status FROM cancellation_requests;"));
        var queue = await new SqliteBranchOrderingQuery(database.Path).CancellationQueueAsync("BRANCH-01", default);
        Assert.Equal(check, Assert.Single(Assert.Single(queue).Lines).Checked);
        Assert.Equal("Customer changed their mind", Assert.Single(queue).Reason);
        Assert.Equal(1L, await database.ScalarAsync<long>("SELECT COUNT(*) FROM cancellation_production_checks;"));
        Assert.False(await store.RejectCancellationAsync("BRANCH-02", "CANCEL-1", default));
        Assert.True(await store.RejectCancellationAsync("BRANCH-01", "CANCEL-1", default));
        Assert.True(await store.RejectCancellationAsync("BRANCH-01", "CANCEL-1", default));
        Assert.Equal(quantity, await database.ScalarAsync<long>("SELECT active_quantity FROM order_lines ORDER BY line_sequence LIMIT 1;"));
        Assert.Equal(BranchCommandOutcome.BranchAccepted, (await service.RequestCancellationAsync(
            OpenCommand("CANCEL-4", "TS-1", "A04").Metadata, selection)).Outcome);
        Assert.NotNull(await store.QueueCancellationInspectionAsync("BRANCH-01", "CANCEL-4", Now, default));
        Assert.True(await store.RecordCancellationProductionAsync("BRANCH-01", "CANCEL-4", "EMP", Now, [check], default));
        var itemId = await database.ScalarAsync<string>("SELECT sellable_item_id FROM order_lines ORDER BY line_sequence LIMIT 1;");
        var untracked = new HashSet<string>(StringComparer.Ordinal) { itemId };
        Assert.Null(await store.ConfirmCancellationAsync("BRANCH-01", "CANCEL-4", "EMP", Now, [check], new HashSet<string>(), default));
        Assert.Null(await store.ConfirmCancellationAsync("BRANCH-01", "CANCEL-4", "EMP", Now, [check with { Completed = 1 }], untracked, default));
        Assert.Equal("Confirmed", await store.ConfirmCancellationAsync("BRANCH-01", "CANCEL-4", "EMP", Now, [check], untracked, default));
        Assert.Equal("Confirmed", await store.ConfirmCancellationAsync("BRANCH-01", "CANCEL-4", "EMP", Now, [check], untracked, default));
        Assert.Equal(0L, await database.ScalarAsync<long>("SELECT active_quantity FROM order_lines ORDER BY line_sequence LIMIT 1;"));
        Assert.Equal(1L, await database.ScalarAsync<long>("SELECT COUNT(*) FROM cancellation_confirmations;"));
        var detail = await new SqliteBranchOrderingQuery(database.Path).DetailAsync("BRANCH-01", "TS-1", Now);
        Assert.NotNull(detail);
        var confirmed = Assert.Single(detail.CancellationRequests, request => request.CancellationRequestId == "CANCEL-4");
        Assert.Equal("Confirmed", confirmed.Status);
        Assert.Equal(checked((int)quantity), confirmed.Quantities[line]);
        Assert.Contains(detail.CancellationRequests, request => request.Status == "Rejected");
    }

    [Fact]
    public async Task Version_twenty_three_upgrade_preserves_existing_cancellation_requests()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync();
        await database.ExecuteAsync(global::Pos.Branch.Persistence.Tests.LegacySchemaFixture.WithoutKitchenReprints("""
            DROP TABLE cancellation_request_lines;
            PRAGMA user_version = 23;
            INSERT INTO cancellation_requests VALUES ('BRANCH-01', 'C1', 'TS-1', 'CancellationRequested');
            """));

        await store.InitializeAsync();

        Assert.Equal(50L, await database.ScalarAsync<long>("PRAGMA user_version;"));
        Assert.Equal(1L, await database.ScalarAsync<long>("SELECT COUNT(*) FROM cancellation_requests;"));
        Assert.Equal(0L, await database.ScalarAsync<long>("SELECT COUNT(*) FROM cancellation_request_lines;"));
    }

    [Fact]
    public async Task Published_floor_plans_are_branch_scoped_and_reopening_keeps_the_session()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync();
        var registries = new SqliteTableRegistryStore(database.Path);
        var query = new SqliteBranchOrderingQuery(database.Path);
        await registries.ApplyAsync(new(1, "BRANCH-01", "MASTER-1", [new("A04", "Window", "Patio", 0)]), default);
        await registries.ApplyAsync(new(1, "BRANCH-02", "MASTER-1", [new("B01", "Counter", null, 0)]), default);
        await registries.ApplyAsync(new(1, "BRANCH-01", "STALE", [new("Z01", "Stale", null, 0)]), default);

        var firstBranch = Assert.Single((await query.FloorPlanAsync("BRANCH-01", default))!.Tables);
        Assert.Equal("A04", firstBranch.TableId);
        Assert.Equal("Available", firstBranch.Status);
        Assert.Equal("B01", Assert.Single((await query.FloorPlanAsync("BRANCH-02", default))!.Tables).TableId);

        var service = Service(store);
        var opened = await service.OpenTableAsync(OpenCommand("REQ-1", "TS-1", "A04"));
        var reopened = await service.OpenTableAsync(OpenCommand("REQ-2", "TS-2", "A04"));
        Assert.Equal("TS-1", opened.TableSessionId?.Value);
        Assert.Equal(opened.TableSessionId, reopened.TableSessionId);
        var occupied = Assert.Single((await query.FloorPlanAsync("BRANCH-01", default))!.Tables);
        Assert.Equal("Ordering", occupied.Status);
        Assert.Equal("TS-1", occupied.TableSessionId);
        Assert.Equal(1L, occupied.TableVersion);
    }

    [Fact]
    public async Task Initialize_creates_durable_schema_with_expected_pragmas()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync(initializeFromScratch: true);

        Assert.Equal(50L, await database.ScalarAsync<long>("PRAGMA user_version;"));
        Assert.Equal("wal", await database.ScalarAsync<string>("PRAGMA journal_mode;"));
        Assert.Equal(2L, await database.ScalarAsync<long>("PRAGMA synchronous;"));
        Assert.Equal(1L, await database.ScalarAsync<long>("""
            SELECT COUNT(*) FROM pragma_table_info('cloud_sync_outbox')
            WHERE name = 'successfully_sent_at';
            """));
        Assert.Equal(1L, await database.ScalarAsync<long>("""
            SELECT COUNT(*) FROM sqlite_master
            WHERE type = 'index' AND name = 'ix_cloud_sync_outbox_branch_sent';
            """));
        Assert.Equal(1L, await database.ScalarAsync<long>("""
            SELECT COUNT(*) FROM pragma_table_info('cloud_sync_outbox')
            WHERE name = 'branch_sequence';
            """));
        Assert.Equal(1L, await database.ScalarAsync<long>("""
            SELECT COUNT(*) FROM sqlite_master
            WHERE type = 'index'
              AND name = 'ux_cloud_sync_outbox_branch_sequence';
            """));
        Assert.Equal(2L, await database.ScalarAsync<long>("""
            SELECT COUNT(*) FROM sqlite_master
            WHERE type = 'trigger'
              AND name IN (
                  'cloud_sync_outbox_branch_sequence_required',
                  'cloud_sync_outbox_sequence_immutable');
            """));
        Assert.Equal(1L, await database.ScalarAsync<long>("""
            SELECT COUNT(*) FROM sqlite_master
            WHERE type = 'table'
              AND name = 'cloud_sync_branch_sequences';
            """));
        Assert.Equal(store.DatabasePath, Path.GetFullPath(database.Path));
    }

    [Fact]
    public async Task Active_printer_profile_is_resolved_by_branch_and_station()
    {
        await using var database = new TemporaryDatabase();
        await database.CreateStoreAsync();
        await database.ExecuteAsync("""
            INSERT INTO printer_profiles (
                printer_id, branch_id, display_name, production_station_id,
                host, port, protocol, compatibility_profile_id,
                manufacturer, model, product_code, firmware_version,
                paper_width_millimeters, dpi, printable_width_dots,
                render_mode, thai_encoding_mode, status_mode, supports_cash_drawer,
                cutter_command_hex, drawer_pulse_command_hex, status_command_profile,
                connect_timeout_ms, send_timeout_ms,
                maximum_automatic_retries_before_send, automatic_retry_backoff_ms,
                is_active, updated_at)
            VALUES (
                'PRINTER-01', 'BRANCH-01', 'ครัวร้อน', 'KITCHEN-HOT',
                'printer-hot.branch.test', 9100, 'RawTcpEscPos',
                'epson-tm-t82x-m352a-v1', 'Epson', 'TM-T82X', 'M352A',
                '13.07 ESC/POS', 80, 203, 576, 'BitmapRaster',
                'UnicodeRaster', 'SnmpPrinterMib', 0, '1D5601', NULL,
                'snmp-printer-mib-v1', 2000, 10000, 3, 1000, 1,
                '2026-10-15T08:00:00.0000000+00:00');
            """);
        var provider = new SqlitePrinterConfigurationProvider(database.Path);

        var profile = await provider.FindActivePrinterAsync(
            "BRANCH-01",
            "KITCHEN-HOT",
            CancellationToken.None);
        var missing = await provider.FindActivePrinterAsync(
            "BRANCH-02",
            "KITCHEN-HOT",
            CancellationToken.None);

        Assert.NotNull(profile);
        Assert.Equal("PRINTER-01", profile.PrinterId);
        Assert.Equal("printer-hot.branch.test", profile.Host);
        Assert.Equal(9100, profile.Port);
        Assert.Equal(PrinterProtocol.RawTcpEscPos, profile.Protocol);
        Assert.Equal(PrinterRenderMode.BitmapRaster, profile.RenderMode);
        Assert.Equal(PrinterThaiEncodingMode.UnicodeRaster, profile.ThaiEncodingMode);
        Assert.Equal(PrinterStatusMode.SnmpPrinterMib, profile.StatusMode);
        Assert.Equal("1D5601", profile.CutterCommandHex);
        Assert.Equal("snmp-printer-mib-v1", profile.StatusCommandProfile);
        Assert.Equal(TimeSpan.FromSeconds(1), profile.AutomaticRetryBackoff);
        Assert.Equal(576, profile.PrintableWidthDots);
        Assert.Null(missing);
    }

    [Fact]
    public async Task Database_rejects_two_active_printers_for_same_branch_station()
    {
        await using var database = new TemporaryDatabase();
        await database.CreateStoreAsync();
        const string columns = """
            printer_id, branch_id, display_name, production_station_id,
            host, port, protocol, compatibility_profile_id,
            manufacturer, model, paper_width_millimeters, dpi,
            printable_width_dots, render_mode, thai_encoding_mode, status_mode,
            supports_cash_drawer, cutter_command_hex, drawer_pulse_command_hex,
            status_command_profile, connect_timeout_ms, send_timeout_ms,
            maximum_automatic_retries_before_send, automatic_retry_backoff_ms,
            is_active, updated_at
            """;
        await database.ExecuteAsync($$"""
            INSERT INTO printer_profiles ({{columns}})
            VALUES (
                'PRINTER-01', 'BRANCH-01', 'เครื่องหนึ่ง', 'KITCHEN-HOT',
                'printer-1.branch.test', 9100, 'RawTcpEscPos', 'PROFILE-1',
                'Epson', 'TM-T82X', 80, 203, 576, 'BitmapRaster',
                'UnicodeRaster', 'Unsupported', 0, '1D5601', NULL, NULL,
                2000, 10000, 3, 1000, 1,
                '2026-10-15T08:00:00.0000000+00:00');
            """);

        await Assert.ThrowsAsync<Microsoft.Data.Sqlite.SqliteException>(() =>
            database.ExecuteAsync($$"""
                INSERT INTO printer_profiles ({{columns}})
                VALUES (
                    'PRINTER-02', 'BRANCH-01', 'เครื่องสอง', 'KITCHEN-HOT',
                    'printer-2.branch.test', 9100, 'RawTcpEscPos', 'PROFILE-1',
                    'Epson', 'TM-T82X', 80, 203, 576, 'BitmapRaster',
                    'UnicodeRaster', 'Unsupported', 0, '1D5601', NULL, NULL,
                    2000, 10000, 3, 1000, 1,
                    '2026-10-15T08:01:00.0000000+00:00');
                """));
    }

    [Fact]
    public async Task Open_table_survives_restart_and_duplicate_returns_original_receipt()
    {
        await using var database = new TemporaryDatabase();
        var firstStore = await database.CreateStoreAsync();
        var firstService = Service(firstStore);
        var command = OpenCommand("REQ-1", "TS-1", "A04");

        var first = await firstService.OpenTableAsync(command);

        var restartedStore = await database.CreateStoreAsync();
        var duplicate = await Service(restartedStore).OpenTableAsync(command);

        Assert.Equal(first, duplicate);
        Assert.Equal(1L, await database.CountAsync("table_sessions"));
        Assert.Equal(1L, await database.CountAsync("command_receipts"));
        Assert.Equal(1L, await database.CountAsync("table_session_audit"));
        Assert.Equal(1L, await database.CountAsync("cloud_sync_outbox"));
        Assert.Equal(1L, await database.CountAsync("table_session_billing_policy"));
        Assert.Equal("MASTER-1", await database.ScalarAsync<string>(
            "SELECT master_data_version FROM table_session_billing_policy WHERE table_session_id = 'TS-1';"));
    }

    [Fact]
    public async Task Open_table_without_active_master_data_is_idempotently_rejected()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync(seedActiveMasterData: false);
        var command = OpenCommand("REQ-1", "TS-1", "A04");

        var first = await Service(store).OpenTableAsync(command);
        var duplicate = await Service(store).OpenTableAsync(command);

        Assert.Equal(BranchCommandOutcome.Rejected, first.Outcome);
        Assert.Equal("ActiveMasterDataUnavailable", first.ErrorCode);
        Assert.Equal(first, duplicate);
        Assert.Equal(0L, await database.CountAsync("table_sessions"));
        Assert.Equal(0L, await database.CountAsync("table_session_billing_policy"));
        Assert.Equal(1L, await database.CountAsync("command_receipts"));
        Assert.Equal(0L, await database.CountAsync("table_session_audit"));
        Assert.Equal(0L, await database.CountAsync("cloud_sync_outbox"));
    }

    [Fact]
    public async Task Existing_session_keeps_original_version_and_new_session_uses_new_active_package()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync();
        await Service(store).OpenTableAsync(OpenCommand("REQ-1", "TS-1", "A04"));
        await database.ActivateMasterDataAsync("BRANCH-01", "MASTER-2", "CALC-2", 8m, 5m);

        var existing = await Service(store).OpenTableAsync(OpenCommand("REQ-2", "TS-2", "A04"));
        var newlyOpened = await Service(store).OpenTableAsync(OpenCommand("REQ-3", "TS-3", "A05"));
        await database.ActivateMasterDataAsync("BRANCH-01", "MASTER-3", "CALC-3", 9m, 6m);

        Assert.Equal("TS-1", existing.TableSessionId.Value);
        Assert.Equal("TS-3", newlyOpened.TableSessionId.Value);
        Assert.Equal("MASTER-1", await database.ScalarAsync<string>(
            "SELECT master_data_version FROM table_session_billing_policy WHERE table_session_id = 'TS-1';"));
        Assert.Equal("MASTER-2", await database.ScalarAsync<string>(
            "SELECT master_data_version FROM table_session_billing_policy WHERE table_session_id = 'TS-3';"));
        Assert.Equal("8", await database.ScalarAsync<string>(
            "SELECT vat_rate FROM table_session_billing_policy WHERE table_session_id = 'TS-3';"));
        Assert.Equal(2L, await database.CountAsync("table_session_billing_policy"));
        Assert.Equal(1L, await database.ScalarAsync<long>(
            "SELECT COUNT(*) FROM master_data_packages WHERE branch_id = 'BRANCH-01' AND lifecycle_status = 'Active';"));
        Assert.Equal("MASTER-3", await database.ScalarAsync<string>(
            "SELECT master_data_version FROM master_data_packages WHERE branch_id = 'BRANCH-01' AND lifecycle_status = 'Active';"));
        Assert.Equal(2L, await database.ScalarAsync<long>(
            "SELECT COUNT(*) FROM master_data_packages WHERE branch_id = 'BRANCH-01' AND lifecycle_status = 'Previous';"));
    }

    [Fact]
    public async Task Active_package_without_billing_policy_rolls_back_open_table()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync(seedActiveMasterData: false);
        await database.ExecuteAsync($$"""
            INSERT INTO master_data_packages (
                branch_id, master_data_version, package_schema_version, checksum_sha256,
                published_at, activated_at, lifecycle_status)
            VALUES ('BRANCH-01', 'MASTER-BROKEN', 1, '{{new string('B', 64)}}',
                    '2026-10-13T07:00:00.0000000+00:00',
                    '2026-10-13T08:00:00.0000000+00:00', 'Active');
            """);

        var exception = await Assert.ThrowsAsync<InvalidOperationException>(() =>
            Service(store).OpenTableAsync(OpenCommand("REQ-1", "TS-1", "A04")));

        Assert.Equal("The active Master Data package has no billing policy.", exception.Message);
        Assert.Equal(0L, await database.CountAsync("table_sessions"));
        Assert.Equal(0L, await database.CountAsync("table_session_billing_policy"));
        Assert.Equal(0L, await database.CountAsync("command_receipts"));
    }

    [Fact]
    public async Task Request_payment_rehydrates_updates_and_replays_after_restart()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync();
        await Service(store).OpenTableAsync(OpenCommand("REQ-1", "TS-1", "A04"));
        var payment = PaymentCommand("REQ-2", "TS-1", expectedVersion: 1);

        var accepted = await Service(await database.CreateStoreAsync()).RequestPaymentAsync(payment);
        var replayed = await Service(await database.CreateStoreAsync()).RequestPaymentAsync(payment);

        Assert.Equal(accepted, replayed);
        Assert.Equal(TableSessionStatus.PaymentPending, accepted.SessionStatus);
        Assert.Equal(2, accepted.TableVersion);
        Assert.Equal("PaymentPending", await database.ScalarAsync<string>(
            "SELECT status FROM table_sessions WHERE table_session_id = 'TS-1';"));
        Assert.Equal(2L, await database.CountAsync("command_receipts"));
        Assert.Equal(2L, await database.CountAsync("table_session_audit"));
        Assert.Equal(2L, await database.CountAsync("cloud_sync_outbox"));
        Assert.Equal(1L, await database.CountAsync("bill_preview_snapshots"));
        Assert.Equal(1L, await database.CountAsync("print_jobs"));
        Assert.Equal("Pending", await database.ScalarAsync<string>(
            "SELECT processing_status FROM cloud_sync_outbox WHERE request_id = 'REQ-2';"));
        Assert.Equal(0L, await database.ScalarAsync<long>(
            "SELECT retry_count FROM cloud_sync_outbox WHERE request_id = 'REQ-2';"));
        Assert.Equal("Cashier", await database.ScalarAsync<string>(
            "SELECT target_station FROM print_jobs WHERE request_id = 'REQ-2';"));
        Assert.Equal("PrintQueued", await database.ScalarAsync<string>(
            "SELECT status FROM print_jobs WHERE request_id = 'REQ-2';"));
        Assert.Equal(0L, await database.ScalarAsync<long>(
            "SELECT attempt_count FROM print_jobs WHERE request_id = 'REQ-2';"));
        Assert.Equal(64L, await database.ScalarAsync<long>(
            "SELECT length(content_sha256) FROM bill_preview_snapshots WHERE request_id = 'REQ-2';"));
    }

    [Fact]
    public async Task Callback_failure_rolls_back_all_prior_writes()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync();
        var receipt = Receipt("REQ-ROLLBACK");
        var session = TableSession.Open(
            TableSessionId.From("TS-1"),
            TableId.From("A04"),
            new TableSessionTransitionContext("EMPLOYEE-01", "DEVICE-01", Now));
        var transition = session.Transitions.Single();
        var previewContent = BillPreviewContent.FromJson(1, "{\"items\":[],\"netTotal\":0}");
        var snapshot = new BillPreviewSnapshot(
            "SNAPSHOT-ROLLBACK",
            "BRANCH-01",
            "REQ-ROLLBACK",
            session.Id,
            session.CurrentTableId,
            "ใบตรวจสอบรายการ / ยังไม่ใช่ใบเสร็จ",
            previewContent,
            Now);

        var exception = await Assert.ThrowsAsync<InvalidOperationException>(() =>
            store.ExecuteAtomicallyAsync<int>(async (transaction, token) =>
            {
                await transaction.InsertSessionAsync("BRANCH-01", session, token);
                var masterData = await transaction.FindActiveMasterDataSnapshotAsync("BRANCH-01", token);
                Assert.NotNull(masterData);
                await transaction.AddTableSessionBillingPolicyAsync(
                    "BRANCH-01",
                    session.Id,
                    masterData,
                    Now,
                    token);
                await transaction.AddOrderBatchAsync(
                    new OrderBatchSnapshot(
                        "BRANCH-01",
                        "BATCH-ROLLBACK",
                        "ORDER-REQ-ROLLBACK",
                        session.Id,
                        "DEVICE-01",
                        "EMPLOYEE-01",
                        1,
                        Now.AddMinutes(-1),
                        Now,
                        [new OrderLineSnapshot(
                            "LINE-ROLLBACK",
                            1,
                            "ITEM-1",
                            "รายการทดสอบ",
                            1,
                            10m,
                            FulfillmentType.DineIn,
                            null,
                            [])]),
                    token);
                await transaction.AddAuditAsync(
                    new TableSessionAuditRecord("AUDIT-ROLLBACK", "BRANCH-01", "REQ-ROLLBACK", transition),
                    token);
                await transaction.AddCloudOutboxAsync(
                    new CloudSyncOutboxRecord(
                        "OUTBOX-ROLLBACK",
                        "BRANCH-01",
                        "REQ-ROLLBACK",
                        session.Id,
                        transition.Action,
                        session.Version,
                        Now),
                    token);
                await transaction.AddBillPreviewSnapshotAsync(snapshot, token);
                await transaction.AddPrintJobAsync(
                    new PersistentPrintJob(
                        "PRINT-ROLLBACK",
                        "BRANCH-01",
                        "REQ-ROLLBACK",
                        session.Id,
                        snapshot.SnapshotId,
                        PrintJobPurpose.BillPreview,
                        PrintTargetStation.Cashier,
                        PersistentPrintJobStatus.PrintQueued,
                        0,
                        Now),
                    token);
                await transaction.AddReceiptAsync(receipt, token);
                throw new InvalidOperationException("Injected failure");
            }, CancellationToken.None));

        Assert.Equal("Injected failure", exception.Message);
        Assert.Equal(0L, await database.CountAsync("table_sessions"));
        Assert.Equal(0L, await database.CountAsync("command_receipts"));
        Assert.Equal(0L, await database.CountAsync("table_session_audit"));
        Assert.Equal(0L, await database.CountAsync("cloud_sync_outbox"));
        Assert.Equal(0L, await database.CountAsync("bill_preview_snapshots"));
        Assert.Equal(0L, await database.CountAsync("print_jobs"));
        Assert.Equal(0L, await database.CountAsync("table_session_billing_policy"));
        Assert.Equal(0L, await database.CountAsync("order_batches"));
        Assert.Equal(0L, await database.CountAsync("order_lines"));
    }

    [Fact]
    public async Task Invalid_production_print_route_rolls_back_batch_snapshot_and_job()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync();
        await Service(store).OpenTableAsync(OpenCommand("REQ-1", "TS-1", "A04"));
        var sessionId = TableSessionId.From("TS-1");
        var content = ProductionOrderContent.FromJson(
            1,
            "{\"schemaVersion\":1,\"productionStationId\":\"HOT\",\"lines\":[]}");

        await Assert.ThrowsAsync<Microsoft.Data.Sqlite.SqliteException>(() =>
            store.ExecuteAtomicallyAsync<int>(async (transaction, token) =>
            {
                await transaction.AddOrderBatchAsync(
                    new OrderBatchSnapshot(
                        "BRANCH-01",
                        "BATCH-ROLLBACK",
                        "REQ-ROLLBACK",
                        sessionId,
                        "DEVICE-01",
                        "EMPLOYEE-01",
                        1,
                        Now.AddMinutes(-1),
                        Now,
                        [new OrderLineSnapshot(
                            "LINE-ROLLBACK",
                            1,
                            "ITEM-1",
                            "รายการทดสอบ",
                            1,
                            10m,
                            FulfillmentType.DineIn,
                            null,
                            [],
                            "HOT")]),
                    token);
                await transaction.AddProductionOrderSnapshotAsync(
                    new ProductionOrderSnapshot(
                        "SNAPSHOT-ROLLBACK",
                        "BRANCH-01",
                        "REQ-ROLLBACK",
                        "BATCH-ROLLBACK",
                        sessionId,
                        TableId.From("A04"),
                        "HOT",
                        content,
                        Now),
                    token);
                await transaction.AddPrintJobAsync(
                    new PersistentPrintJob(
                        "PRINT-ROLLBACK",
                        "BRANCH-01",
                        "REQ-ROLLBACK",
                        sessionId,
                        "SNAPSHOT-ROLLBACK",
                        PrintJobPurpose.KitchenOrder,
                        new PrintTargetStation("CAKE"),
                        PersistentPrintJobStatus.PrintQueued,
                        0,
                        Now),
                    token);
                return 0;
            }, CancellationToken.None));

        Assert.Equal(0L, await database.ScalarAsync<long>(
            "SELECT COUNT(*) FROM order_batches WHERE request_id = 'REQ-ROLLBACK';"));
        Assert.Equal(0L, await database.ScalarAsync<long>(
            "SELECT COUNT(*) FROM production_order_snapshots WHERE request_id = 'REQ-ROLLBACK';"));
        Assert.Equal(0L, await database.ScalarAsync<long>(
            "SELECT COUNT(*) FROM print_jobs WHERE request_id = 'REQ-ROLLBACK';"));
    }

    [Fact]
    public async Task Version_fourteen_database_adds_nullable_successful_send_timestamp()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync();
        await Service(store).OpenTableAsync(OpenCommand("REQ-1", "TS-1", "A04"));
        await database.ExecuteAsync(global::Pos.Branch.Persistence.Tests.LegacySchemaFixture.WithoutKitchenReprints("""
            DROP INDEX ix_cloud_sync_outbox_branch_sent;
            ALTER TABLE cloud_sync_outbox DROP COLUMN successfully_sent_at;
            PRAGMA user_version = 14;
            """));

        var migratedStore = new SqliteTableSessionCommandStore(
            database.Path,
            new StaticBillPreviewContentSource());
        await migratedStore.InitializeAsync();

        Assert.Equal(50L, await database.ScalarAsync<long>("PRAGMA user_version;"));
        Assert.Equal(1L, await database.CountAsync("cloud_sync_outbox"));
        Assert.Equal(1L, await database.ScalarAsync<long>("""
            SELECT COUNT(*) FROM pragma_table_info('cloud_sync_outbox')
            WHERE name = 'successfully_sent_at';
            """));
        Assert.Equal(1L, await database.ScalarAsync<long>("""
            SELECT COUNT(*) FROM cloud_sync_outbox
            WHERE successfully_sent_at IS NULL;
            """));
        Assert.Equal(1L, await database.ScalarAsync<long>("""
            SELECT COUNT(*) FROM sqlite_master
            WHERE type = 'index' AND name = 'ix_cloud_sync_outbox_branch_sent';
            """));
        Assert.Equal(1L, await database.ScalarAsync<long>("""
            SELECT branch_sequence FROM cloud_sync_outbox
            WHERE request_id = 'REQ-1';
            """));
    }

    [Fact]
    public async Task Version_one_database_migrates_to_current_version_without_losing_sessions()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync();
        await Service(store).OpenTableAsync(OpenCommand("REQ-1", "TS-1", "A04"));
        await database.ExecuteAsync(global::Pos.Branch.Persistence.Tests.LegacySchemaFixture.WithoutKitchenReprints("""
            DROP TABLE master_data_billing_policy;
            DROP TABLE master_data_packages;
            DROP TABLE order_line_options;
            DROP TABLE order_lines;
            DROP TABLE order_batches;
            DROP TABLE table_session_billing_policy;
            DROP TABLE print_jobs;
            DROP TABLE bill_preview_snapshots;
            ALTER TABLE command_receipts DROP COLUMN error_details_json;
            ALTER TABLE command_receipts DROP COLUMN branch_sequence;
            DROP INDEX ix_cloud_sync_outbox_branch_sent;
            ALTER TABLE cloud_sync_outbox DROP COLUMN successfully_sent_at;
            PRAGMA user_version = 1;
            """));

        var migratedStore = new SqliteTableSessionCommandStore(
            database.Path,
            new StaticBillPreviewContentSource());
        await migratedStore.InitializeAsync();

        Assert.Equal(50L, await database.ScalarAsync<long>("PRAGMA user_version;"));
        Assert.Equal(1L, await database.CountAsync("table_sessions"));
        Assert.Equal(1L, await database.ScalarAsync<long>(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'bill_preview_snapshots';"));
        Assert.Equal(1L, await database.ScalarAsync<long>(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'print_jobs';"));
        Assert.Equal(1L, await database.ScalarAsync<long>(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'order_lines';"));
        Assert.Equal(1L, await database.ScalarAsync<long>(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'master_data_packages';"));
    }

    [Fact]
    public async Task Version_two_database_migrates_to_current_version_without_losing_preview_jobs()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync();
        await Service(store).OpenTableAsync(OpenCommand("REQ-1", "TS-1", "A04"));
        await Service(store).RequestPaymentAsync(PaymentCommand("REQ-2", "TS-1", 1));
        await database.ExecuteAsync(global::Pos.Branch.Persistence.Tests.LegacySchemaFixture.WithoutKitchenReprints("""
            DROP TABLE master_data_billing_policy;
            DROP TABLE master_data_packages;
            DROP TABLE order_line_options;
            DROP TABLE order_lines;
            DROP TABLE order_batches;
            DROP TABLE table_session_billing_policy;
            ALTER TABLE command_receipts DROP COLUMN error_details_json;
            ALTER TABLE command_receipts DROP COLUMN branch_sequence;
            DROP INDEX ix_cloud_sync_outbox_branch_sent;
            ALTER TABLE cloud_sync_outbox DROP COLUMN successfully_sent_at;
            PRAGMA user_version = 2;
            """));

        var migratedStore = new SqliteTableSessionCommandStore(
            database.Path,
            new StaticBillPreviewContentSource());
        await migratedStore.InitializeAsync();

        Assert.Equal(50L, await database.ScalarAsync<long>("PRAGMA user_version;"));
        Assert.Equal(1L, await database.CountAsync("bill_preview_snapshots"));
        Assert.Equal(1L, await database.CountAsync("print_jobs"));
        Assert.Equal(1L, await database.ScalarAsync<long>(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'table_session_billing_policy';"));
    }

    [Fact]
    public async Task Version_three_database_migrates_to_current_without_losing_session_policy()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync();
        await Service(store).OpenTableAsync(OpenCommand("REQ-1", "TS-1", "A04"));
        await database.ExecuteAsync(global::Pos.Branch.Persistence.Tests.LegacySchemaFixture.WithoutKitchenReprints("""
            DROP TABLE master_data_billing_policy;
            DROP TABLE master_data_packages;
            ALTER TABLE command_receipts DROP COLUMN error_details_json;
            ALTER TABLE command_receipts DROP COLUMN branch_sequence;
            ALTER TABLE order_line_options DROP COLUMN option_group_id;
            DROP INDEX ux_order_batches_branch_sequence;
            ALTER TABLE order_batches DROP COLUMN branch_sequence;
            ALTER TABLE order_batches DROP COLUMN client_created_at;
            ALTER TABLE order_batches DROP COLUMN server_received_at;
            DROP INDEX ix_cloud_sync_outbox_branch_sent;
            ALTER TABLE cloud_sync_outbox DROP COLUMN successfully_sent_at;
            PRAGMA user_version = 3;
            """));

        var migratedStore = new SqliteTableSessionCommandStore(
            database.Path,
            new StaticBillPreviewContentSource());
        await migratedStore.InitializeAsync();

        Assert.Equal(50L, await database.ScalarAsync<long>("PRAGMA user_version;"));
        Assert.Equal("MASTER-1", await database.ScalarAsync<string>(
            "SELECT master_data_version FROM table_session_billing_policy WHERE table_session_id = 'TS-1';"));
        Assert.Equal(1L, await database.ScalarAsync<long>(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'master_data_packages';"));
        Assert.Equal(1L, await database.ScalarAsync<long>(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'master_data_billing_policy';"));
    }

    [Fact]
    public async Task Version_four_database_migrates_to_current_without_replacing_active_package()
    {
        await using var database = new TemporaryDatabase();
        await database.CreateStoreAsync();
        await database.ExecuteAsync(global::Pos.Branch.Persistence.Tests.LegacySchemaFixture.WithoutKitchenReprints("""
            DROP TABLE branch_sold_out_audit;
            DROP TABLE branch_sold_out_overrides;
            DROP TABLE master_data_option_group_items;
            DROP TABLE master_data_option_groups;
            DROP TABLE master_data_sellable_items;
            ALTER TABLE command_receipts DROP COLUMN error_details_json;
            ALTER TABLE command_receipts DROP COLUMN branch_sequence;
            ALTER TABLE order_line_options DROP COLUMN option_group_id;
            DROP INDEX ux_order_batches_branch_sequence;
            ALTER TABLE order_batches DROP COLUMN branch_sequence;
            ALTER TABLE order_batches DROP COLUMN client_created_at;
            ALTER TABLE order_batches DROP COLUMN server_received_at;
            DROP INDEX ix_cloud_sync_outbox_branch_sent;
            ALTER TABLE cloud_sync_outbox DROP COLUMN successfully_sent_at;
            PRAGMA user_version = 4;
            """));

        var migratedStore = new SqliteTableSessionCommandStore(
            database.Path,
            new StaticBillPreviewContentSource());
        await migratedStore.InitializeAsync();

        Assert.Equal(50L, await database.ScalarAsync<long>("PRAGMA user_version;"));
        Assert.Equal("MASTER-1", await database.ScalarAsync<string>("""
            SELECT master_data_version FROM master_data_packages
            WHERE branch_id = 'BRANCH-01' AND lifecycle_status = 'Active';
            """));
        Assert.Equal(1L, await database.ScalarAsync<long>(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'master_data_sellable_items';"));
        Assert.Equal(1L, await database.ScalarAsync<long>(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'branch_sold_out_overrides';"));
    }

    [Fact]
    public async Task Version_five_database_backfills_existing_batch_sequence_and_timestamps()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync();
        await Service(store).OpenTableAsync(OpenCommand("REQ-1", "TS-1", "A04"));
        await database.ExecuteAsync(global::Pos.Branch.Persistence.Tests.LegacySchemaFixture.WithoutKitchenReprints("""
            INSERT INTO order_batches (
                branch_id, order_batch_id, request_id, table_session_id,
                device_id, employee_id, submitted_at)
            VALUES ('BRANCH-01', 'LEGACY-BATCH', 'LEGACY-REQ', 'TS-1',
                    'DEVICE-01', 'EMPLOYEE-01', '2026-10-13T08:30:00.0000000+00:00');

            DROP INDEX ux_order_batches_branch_sequence;
            ALTER TABLE command_receipts DROP COLUMN error_details_json;
            ALTER TABLE command_receipts DROP COLUMN branch_sequence;
            ALTER TABLE order_line_options DROP COLUMN option_group_id;
            ALTER TABLE order_batches DROP COLUMN branch_sequence;
            ALTER TABLE order_batches DROP COLUMN client_created_at;
            ALTER TABLE order_batches DROP COLUMN server_received_at;
            DROP INDEX ix_cloud_sync_outbox_branch_sent;
            ALTER TABLE cloud_sync_outbox DROP COLUMN successfully_sent_at;
            PRAGMA user_version = 5;
            """));

        var migratedStore = new SqliteTableSessionCommandStore(
            database.Path,
            new StaticBillPreviewContentSource());
        await migratedStore.InitializeAsync();

        Assert.Equal(50L, await database.ScalarAsync<long>("PRAGMA user_version;"));
        Assert.Equal(1L, await database.ScalarAsync<long>(
            "SELECT branch_sequence FROM order_batches WHERE order_batch_id = 'LEGACY-BATCH';"));
        Assert.Equal(
            "2026-10-13T08:30:00.0000000+00:00",
            await database.ScalarAsync<string>(
                "SELECT client_created_at FROM order_batches WHERE order_batch_id = 'LEGACY-BATCH';"));
        Assert.Equal(
            "2026-10-13T08:30:00.0000000+00:00",
            await database.ScalarAsync<string>(
                "SELECT server_received_at FROM order_batches WHERE order_batch_id = 'LEGACY-BATCH';"));
    }

    [Fact]
    public async Task Version_six_database_migrates_print_jobs_and_preserves_bill_preview()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync();
        await Service(store).OpenTableAsync(OpenCommand("REQ-1", "TS-1", "A04"));
        await Service(store).RequestPaymentAsync(PaymentCommand("REQ-2", "TS-1", 1));
        await database.ExecuteAsync(global::Pos.Branch.Persistence.Tests.LegacySchemaFixture.WithoutKitchenReprints("""
            DROP TRIGGER print_jobs_snapshot_insert_guard;
            DROP TRIGGER print_jobs_snapshot_update_guard;
            DROP TABLE production_order_snapshots;

            CREATE TABLE print_jobs_v6 (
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
                FOREIGN KEY (original_print_job_id) REFERENCES print_jobs_v6 (print_job_id),
                UNIQUE (branch_id, request_id, purpose, target_station)
            );

            INSERT INTO print_jobs_v6 (
                print_job_id, branch_id, request_id, table_session_id, snapshot_id,
                purpose, target_station, status, attempt_count, next_retry_at,
                last_error, blocked_reason, created_at, original_print_job_id, is_reprint)
            SELECT print_job_id, branch_id, request_id, table_session_id, snapshot_id,
                   purpose, target_station, status, attempt_count, next_retry_at,
                   last_error, blocked_reason, created_at, original_print_job_id, is_reprint
            FROM print_jobs;
            DROP TABLE print_jobs;
            ALTER TABLE print_jobs_v6 RENAME TO print_jobs;
            CREATE INDEX ix_print_jobs_dispatch
                ON print_jobs (status, next_retry_at, created_at);

            ALTER TABLE master_data_sellable_items DROP COLUMN production_station_id;
            ALTER TABLE order_lines DROP COLUMN production_station_id;
            DROP INDEX ix_cloud_sync_outbox_branch_sent;
            ALTER TABLE cloud_sync_outbox DROP COLUMN successfully_sent_at;
            PRAGMA user_version = 6;
            """));

        var migratedStore = new SqliteTableSessionCommandStore(
            database.Path,
            new StaticBillPreviewContentSource());
        await migratedStore.InitializeAsync();

        Assert.Equal(50L, await database.ScalarAsync<long>("PRAGMA user_version;"));
        Assert.Equal(1L, await database.CountAsync("bill_preview_snapshots"));
        Assert.Equal(1L, await database.CountAsync("print_jobs"));
        Assert.Equal("Cashier", await database.ScalarAsync<string>(
            "SELECT target_station FROM print_jobs WHERE request_id = 'REQ-2';"));
        Assert.Equal(1L, await database.ScalarAsync<long>("""
            SELECT COUNT(*) FROM pragma_table_info('master_data_sellable_items')
            WHERE name = 'production_station_id';
            """));
        Assert.Equal(1L, await database.ScalarAsync<long>("""
            SELECT COUNT(*) FROM sqlite_master
            WHERE type = 'table' AND name = 'production_order_snapshots';
            """));
        Assert.Contains(
            "KitchenOrder",
            await database.ScalarAsync<string>("""
                SELECT sql FROM sqlite_master
                WHERE type = 'table' AND name = 'print_jobs';
                """),
            StringComparison.Ordinal);
    }

    [Fact]
    public async Task Version_seven_database_adds_printer_configuration_tables()
    {
        await using var database = new TemporaryDatabase();
        await database.CreateStoreAsync();
        await database.ExecuteAsync(global::Pos.Branch.Persistence.Tests.LegacySchemaFixture.WithoutKitchenReprints("""
            DROP TABLE printer_profile_audit;
            DROP TABLE printer_profiles;
            DROP INDEX ix_cloud_sync_outbox_branch_sent;
            ALTER TABLE cloud_sync_outbox DROP COLUMN successfully_sent_at;
            PRAGMA user_version = 7;
            """));

        var migratedStore = new SqliteTableSessionCommandStore(
            database.Path,
            new StaticBillPreviewContentSource());
        await migratedStore.InitializeAsync();

        Assert.Equal(50L, await database.ScalarAsync<long>("PRAGMA user_version;"));
        Assert.Equal(1L, await database.ScalarAsync<long>("""
            SELECT COUNT(*) FROM sqlite_master
            WHERE type = 'table' AND name = 'printer_profiles';
            """));
        Assert.Equal(1L, await database.ScalarAsync<long>("""
            SELECT COUNT(*) FROM sqlite_master
            WHERE type = 'table' AND name = 'printer_profile_audit';
            """));
    }

    [Fact]
    public async Task Production_preview_source_uses_persisted_snapshots_and_authoritative_calculation()
    {
        await using var database = new TemporaryDatabase();
        var setupStore = await database.CreateStoreAsync();
        await database.ActivateMasterDataAsync(
            "BRANCH-01",
            "MASTER-7",
            "CALC-3",
            vatRate: 7m,
            serviceChargeRate: 10m);
        await Service(setupStore).OpenTableAsync(OpenCommand("REQ-1", "TS-1", "A04"));
        await database.ExecuteAsync("""
            UPDATE table_session_billing_policy
            SET bill_discount_kind = 'FixedAmount',
                bill_discount_requested_value = '20'
            WHERE branch_id = 'BRANCH-01' AND table_session_id = 'TS-1';

            INSERT INTO order_batches (
                branch_id, order_batch_id, request_id, table_session_id,
                device_id, employee_id, submitted_at)
            VALUES ('BRANCH-01', 'BATCH-1', 'ORDER-REQ-1', 'TS-1',
                    'DEVICE-01', 'EMPLOYEE-01', '2026-10-13T08:01:00.0000000+00:00');

            INSERT INTO order_lines (
                branch_id, order_line_id, order_batch_id, table_session_id, line_sequence,
                sellable_item_id, display_name, original_quantity, active_quantity, unit_price,
                fulfillment_type, comment, discount_kind, discount_requested_value, status, created_at)
            VALUES ('BRANCH-01', 'LINE-1', 'BATCH-1', 'TS-1', 1,
                    'ITEM-1', 'ข้าวผัดกุ้ง', 2, 2, '100', 'DineIn', 'ไม่ใส่ต้นหอม',
                    'Percentage', '10', 'Active', '2026-10-13T08:01:00.0000000+00:00');

            INSERT INTO order_line_options (
                branch_id, order_line_id, option_sequence, option_id,
                display_name, quantity_per_item, unit_price)
            VALUES ('BRANCH-01', 'LINE-1', 1, 'OPT-1', 'ไข่ดาว', 1, '15');
            """);
        var productionStore = new SqliteTableSessionCommandStore(database.Path);
        await productionStore.InitializeAsync();

        var result = await Service(productionStore).RequestPaymentAsync(
            PaymentCommand("REQ-2", "TS-1", 1));

        Assert.Equal(BranchCommandOutcome.BranchAccepted, result.Outcome);
        var json = await database.ScalarAsync<string>(
            "SELECT content_json FROM bill_preview_snapshots WHERE request_id = 'REQ-2';");
        using var document = System.Text.Json.JsonDocument.Parse(json);
        var root = document.RootElement;
        Assert.Equal("MASTER-7", root.GetProperty("masterDataVersion").GetString());
        Assert.Equal("CALC-3", root.GetProperty("calculationPolicyVersion").GetString());
        Assert.Equal(230m, root.GetProperty("itemGrossAmount").GetDecimal());
        Assert.Equal(23m, root.GetProperty("lineDiscountAmount").GetDecimal());
        Assert.Equal(205.70m, root.GetProperty("totalBeforeRounding").GetDecimal());
        Assert.Equal(-0.70m, root.GetProperty("roundingAdjustment").GetDecimal());
        Assert.Equal(205m, root.GetProperty("netTotal").GetDecimal());
        Assert.Equal("BATCH-1", root.GetProperty("items")[0].GetProperty("orderBatchId").GetString());
        Assert.Equal("ไข่ดาว", root.GetProperty("items")[0].GetProperty("options")[0]
            .GetProperty("displayName").GetString());
        Assert.Equal(10m, root.GetProperty("items")[0].GetProperty("discount")
            .GetProperty("requestedValue").GetDecimal());
        Assert.Equal(23m, root.GetProperty("items")[0].GetProperty("discount")
            .GetProperty("appliedAmount").GetDecimal());
        Assert.Equal(20m, root.GetProperty("billDiscount").GetProperty("appliedAmount").GetDecimal());
    }

    [Fact]
    public async Task Production_preview_source_rejects_session_without_billing_policy_and_rolls_back()
    {
        await using var database = new TemporaryDatabase();
        var setupStore = await database.CreateStoreAsync();
        await Service(setupStore).OpenTableAsync(OpenCommand("REQ-1", "TS-1", "A04"));
        await database.ExecuteAsync("""
            DELETE FROM table_session_billing_policy
            WHERE branch_id = 'BRANCH-01' AND table_session_id = 'TS-1';

            INSERT INTO order_batches (
                branch_id, order_batch_id, request_id, table_session_id,
                device_id, employee_id, submitted_at)
            VALUES ('BRANCH-01', 'BATCH-1', 'ORDER-REQ-1', 'TS-1',
                    'DEVICE-01', 'EMPLOYEE-01', '2026-10-13T08:01:00.0000000+00:00');

            INSERT INTO order_lines (
                branch_id, order_line_id, order_batch_id, table_session_id, line_sequence,
                sellable_item_id, display_name, original_quantity, active_quantity, unit_price,
                fulfillment_type, comment, discount_kind, discount_requested_value, status, created_at)
            VALUES ('BRANCH-01', 'LINE-1', 'BATCH-1', 'TS-1', 1,
                    'ITEM-1', 'Item', 1, 1, '100', 'DineIn', NULL,
                    NULL, NULL, 'Active', '2026-10-13T08:01:00.0000000+00:00');
            """);
        var productionStore = new SqliteTableSessionCommandStore(database.Path);
        await productionStore.InitializeAsync();

        var exception = await Assert.ThrowsAsync<InvalidOperationException>(() =>
            Service(productionStore).RequestPaymentAsync(PaymentCommand("REQ-2", "TS-1", 1)));

        Assert.Equal("The table session has no authoritative billing policy snapshot.", exception.Message);
        Assert.Equal("Ordering", await database.ScalarAsync<string>(
            "SELECT status FROM table_sessions WHERE table_session_id = 'TS-1';"));
        Assert.Equal(0L, await database.CountAsync("bill_preview_snapshots"));
        Assert.Equal(0L, await database.CountAsync("print_jobs"));
    }

    [Fact]
    public async Task Production_preview_source_rejects_session_without_active_order_lines()
    {
        await using var database = new TemporaryDatabase();
        var setupStore = await database.CreateStoreAsync();
        await Service(setupStore).OpenTableAsync(OpenCommand("REQ-1", "TS-1", "A04"));
        var productionStore = new SqliteTableSessionCommandStore(database.Path);
        await productionStore.InitializeAsync();

        var result = await Service(productionStore).RequestPaymentAsync(
            PaymentCommand("REQ-2", "TS-1", 1));

        Assert.Equal(BranchCommandOutcome.Rejected, result.Outcome);
        Assert.Equal("NoActiveOrderLines", result.ErrorCode);
        Assert.Equal("Ordering", await database.ScalarAsync<string>(
            "SELECT status FROM table_sessions WHERE table_session_id = 'TS-1';"));
        Assert.Equal(0L, await database.CountAsync("bill_preview_snapshots"));
        Assert.Equal(0L, await database.CountAsync("print_jobs"));
    }

    [Fact]
    public async Task Content_capture_failure_leaves_session_ordering_and_creates_no_command_records()
    {
        await using var database = new TemporaryDatabase();
        var initialStore = await database.CreateStoreAsync();
        await Service(initialStore).OpenTableAsync(OpenCommand("REQ-1", "TS-1", "A04"));
        var failingStore = await database.CreateStoreAsync(new ThrowingBillPreviewContentSource());

        var exception = await Assert.ThrowsAsync<InvalidOperationException>(() =>
            Service(failingStore).RequestPaymentAsync(PaymentCommand("REQ-2", "TS-1", 1)));

        Assert.Equal("Bill Preview source unavailable", exception.Message);
        Assert.Equal("Ordering", await database.ScalarAsync<string>(
            "SELECT status FROM table_sessions WHERE table_session_id = 'TS-1';"));
        Assert.Equal(1L, await database.CountAsync("command_receipts"));
        Assert.Equal(1L, await database.CountAsync("table_session_audit"));
        Assert.Equal(1L, await database.CountAsync("cloud_sync_outbox"));
        Assert.Equal(0L, await database.CountAsync("bill_preview_snapshots"));
        Assert.Equal(0L, await database.CountAsync("print_jobs"));
    }

    [Fact]
    public async Task Submit_order_persists_authoritative_snapshots_and_replays_after_restart()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync();
        await database.SeedCatalogAsync("BRANCH-01", "MASTER-1");
        await Service(store).OpenTableAsync(OpenCommand("REQ-1", "TS-1", "A04"));
        var command = SubmitCommand("REQ-2", "BATCH-1");

        var accepted = await Service(store).SubmitOrderAsync(command);
        var replayed = await Service(await database.CreateStoreAsync()).SubmitOrderAsync(command);

        Assert.Equal(accepted, replayed);
        Assert.Equal(BranchCommandOutcome.BranchAccepted, accepted.Outcome);
        Assert.Equal(1L, await database.CountAsync("order_batches"));
        Assert.Equal(1L, await database.CountAsync("order_lines"));
        Assert.Equal(1L, await database.CountAsync("order_line_options"));
        Assert.Equal("ผัดเปรี้ยวหวาน", await database.ScalarAsync<string>(
            "SELECT display_name FROM order_lines WHERE order_batch_id = 'BATCH-1';"));
        Assert.Equal("105", await database.ScalarAsync<string>(
            "SELECT unit_price FROM order_lines WHERE order_batch_id = 'BATCH-1';"));
        Assert.Equal("ไก่ชิ้น", await database.ScalarAsync<string>(
            "SELECT display_name FROM order_line_options LIMIT 1;"));
        Assert.Equal("GROUP-1", await database.ScalarAsync<string>(
            "SELECT option_group_id FROM order_line_options LIMIT 1;"));
        Assert.Equal("KITCHEN-HOT", await database.ScalarAsync<string>(
            "SELECT production_station_id FROM order_lines WHERE order_batch_id = 'BATCH-1';"));
        Assert.Equal("Takeaway", await database.ScalarAsync<string>(
            "SELECT fulfillment_type FROM order_lines WHERE order_batch_id = 'BATCH-1';"));
        Assert.Equal("SubmitOrder", await database.ScalarAsync<string>(
            "SELECT action FROM cloud_sync_outbox WHERE request_id = 'REQ-2';"));
        Assert.Equal(1L, accepted.BranchSequence);
        Assert.Equal(1L, await database.ScalarAsync<long>(
            "SELECT branch_sequence FROM order_batches WHERE request_id = 'REQ-2';"));
        Assert.Equal(1L, await database.ScalarAsync<long>(
            "SELECT branch_sequence FROM command_receipts WHERE request_id = 'REQ-2';"));
        Assert.Equal(
            "2026-10-13T09:59:00.0000000+00:00",
            await database.ScalarAsync<string>(
                "SELECT client_created_at FROM order_batches WHERE request_id = 'REQ-2';"));
        Assert.Equal(
            "2026-10-13T10:00:00.0000000+00:00",
            await database.ScalarAsync<string>(
                "SELECT server_received_at FROM order_batches WHERE request_id = 'REQ-2';"));
        Assert.Equal(1L, await database.ScalarAsync<long>(
            "SELECT table_version FROM cloud_sync_outbox WHERE request_id = 'REQ-2';"));
        Assert.Equal(1L, await database.CountAsync("production_order_snapshots"));
        Assert.Equal(1L, await database.ScalarAsync<long>("""
            SELECT COUNT(*) FROM print_jobs
            WHERE request_id = 'REQ-2'
              AND purpose = 'KitchenOrder'
              AND target_station = 'KITCHEN-HOT'
              AND status = 'PrintQueued';
            """));
        var productionJson = await database.ScalarAsync<string>("""
            SELECT content_json FROM production_order_snapshots
            WHERE order_batch_id = 'BATCH-1';
            """);
        using var productionDocument = System.Text.Json.JsonDocument.Parse(productionJson);
        Assert.Equal("A04", productionDocument.RootElement.GetProperty("tableId").GetString());
        Assert.Equal("ผัดเปรี้ยวหวาน", productionDocument.RootElement
            .GetProperty("lines")[0].GetProperty("displayName").GetString());
    }

    [Fact]
    public async Task Catalog_rejection_persists_details_but_no_partial_order_or_outbox()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync();
        await database.SeedCatalogAsync("BRANCH-01", "MASTER-1");
        await Service(store).OpenTableAsync(OpenCommand("REQ-1", "TS-1", "A04"));
        await database.ExecuteAsync("""
            INSERT INTO branch_sold_out_overrides (
                branch_id, sellable_item_id, is_sold_out,
                changed_by_employee_id, changed_by_device_id, changed_at)
            VALUES ('BRANCH-01', 'OPT-1', 1, 'EMPLOYEE-01', 'DEVICE-01',
                    '2026-10-13T09:30:00.0000000+00:00');
            """);
        var command = SubmitCommand("REQ-2", "BATCH-1");

        var first = await Service(store).SubmitOrderAsync(command);
        var replayed = await Service(await database.CreateStoreAsync()).SubmitOrderAsync(command);

        Assert.Equal(first, replayed);
        Assert.Equal(BranchCommandOutcome.Rejected, first.Outcome);
        Assert.Equal("CatalogValidationFailed", first.ErrorCode);
        Assert.Contains("optionSoldOut", first.ErrorDetailsJson, StringComparison.Ordinal);
        Assert.Equal(0L, await database.CountAsync("order_batches"));
        Assert.Equal(0L, await database.CountAsync("order_lines"));
        Assert.Equal(0L, await database.CountAsync("order_line_options"));
        Assert.Equal(0L, await database.ScalarAsync<long>(
            "SELECT COUNT(*) FROM cloud_sync_outbox WHERE request_id = 'REQ-2';"));
    }

    [Fact]
    public async Task Request_payment_after_submit_uses_persisted_order_snapshots()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync();
        await database.SeedCatalogAsync("BRANCH-01", "MASTER-1");
        await Service(store).OpenTableAsync(OpenCommand("REQ-1", "TS-1", "A04"));
        var productionStore = new SqliteTableSessionCommandStore(database.Path);
        await productionStore.InitializeAsync();
        await Service(productionStore).SubmitOrderAsync(SubmitCommand("REQ-2", "BATCH-1"));

        var payment = await Service(productionStore).RequestPaymentAsync(
            PaymentCommand("REQ-3", "TS-1", 1));

        Assert.Equal(BranchCommandOutcome.BranchAccepted, payment.Outcome);
        var json = await database.ScalarAsync<string>(
            "SELECT content_json FROM bill_preview_snapshots WHERE request_id = 'REQ-3';");
        using var document = System.Text.Json.JsonDocument.Parse(json);
        var item = document.RootElement.GetProperty("items")[0];
        Assert.Equal("ผัดเปรี้ยวหวาน", item.GetProperty("displayName").GetString());
        Assert.Equal(105m, item.GetProperty("unitPrice").GetDecimal());
        Assert.Equal("ไก่ชิ้น", item.GetProperty("options")[0]
            .GetProperty("displayName").GetString());
        Assert.Equal(120m, document.RootElement.GetProperty("itemGrossAmount").GetDecimal());
    }

    [Fact]
    public async Task Concurrent_submit_and_request_payment_follow_commit_order_without_partial_batch()
    {
        await using var database = new TemporaryDatabase();
        var setupStore = await database.CreateStoreAsync();
        await database.SeedCatalogAsync("BRANCH-01", "MASTER-1");
        await Service(setupStore).OpenTableAsync(OpenCommand("REQ-1", "TS-1", "A04"));
        var initialStore = new SqliteTableSessionCommandStore(database.Path);
        await initialStore.InitializeAsync();
        await Service(initialStore).SubmitOrderAsync(SubmitCommand("REQ-2", "BATCH-1"));

        var submitStore = new SqliteTableSessionCommandStore(database.Path);
        var paymentStore = new SqliteTableSessionCommandStore(database.Path);
        await Task.WhenAll(submitStore.InitializeAsync(), paymentStore.InitializeAsync());
        var submitTask = Service(submitStore).SubmitOrderAsync(
            SubmitCommand("REQ-3", "BATCH-2"));
        var paymentTask = Service(paymentStore).RequestPaymentAsync(
            PaymentCommand("REQ-4", "TS-1", 1));

        await Task.WhenAll(submitTask, paymentTask);
        var submit = await submitTask;
        var payment = await paymentTask;

        Assert.Equal(BranchCommandOutcome.BranchAccepted, payment.Outcome);
        var expectedBatchCount = submit.Outcome == BranchCommandOutcome.BranchAccepted ? 2L : 1L;
        Assert.Equal(expectedBatchCount, await database.CountAsync("order_batches"));
        Assert.Equal(expectedBatchCount, await database.CountAsync("order_lines"));
        Assert.Equal(expectedBatchCount, await database.CountAsync("order_line_options"));
        if (submit.Outcome == BranchCommandOutcome.Rejected)
        {
            Assert.Equal("InvalidTableSessionState", submit.ErrorCode);
        }

        var itemCount = await database.ScalarAsync<long>("""
            SELECT json_array_length(content_json, '$.items')
            FROM bill_preview_snapshots WHERE request_id = 'REQ-4';
            """);
        Assert.Equal(expectedBatchCount, itemCount);
    }

    [Fact]
    public async Task Twenty_concurrent_mobile_batches_are_appended_once_with_unique_branch_sequences()
    {
        await using var database = new TemporaryDatabase();
        var setupStore = await database.CreateStoreAsync();
        await database.SeedCatalogAsync("BRANCH-01", "MASTER-1");
        await Service(setupStore).OpenTableAsync(OpenCommand("REQ-OPEN", "TS-1", "A04"));
        var productionStore = new SqliteTableSessionCommandStore(database.Path);
        await productionStore.InitializeAsync();
        var service = Service(productionStore);

        var results = await Task.WhenAll(Enumerable.Range(1, 20).Select(index =>
            service.SubmitOrderAsync(SubmitCommand($"REQ-{index}", $"BATCH-{index}"))));

        Assert.All(results, result =>
            Assert.Equal(BranchCommandOutcome.BranchAccepted, result.Outcome));
        Assert.Equal(20, results.Select(result => result.BranchSequence).Distinct().Count());
        Assert.Equal(20L, await database.CountAsync("order_batches"));
        Assert.Equal(20L, await database.CountAsync("order_lines"));
        Assert.Equal(20L, await database.CountAsync("order_line_options"));
        Assert.Equal(20L, await database.ScalarAsync<long>("""
            SELECT COUNT(DISTINCT branch_sequence) FROM order_batches
            WHERE branch_id = 'BRANCH-01';
            """));
        Assert.Equal(1L, await database.ScalarAsync<long>(
            "SELECT MIN(branch_sequence) FROM order_batches WHERE branch_id = 'BRANCH-01';"));
        Assert.Equal(20L, await database.ScalarAsync<long>(
            "SELECT MAX(branch_sequence) FROM order_batches WHERE branch_id = 'BRANCH-01';"));
        Assert.Equal(21L, await database.CountAsync("cloud_sync_outbox"));
        Assert.Equal(21L, await database.ScalarAsync<long>("""
            SELECT COUNT(DISTINCT branch_sequence) FROM cloud_sync_outbox
            WHERE branch_id = 'BRANCH-01';
            """));
        Assert.Equal(1L, await database.ScalarAsync<long>(
            "SELECT MIN(branch_sequence) FROM cloud_sync_outbox WHERE branch_id = 'BRANCH-01';"));
        Assert.Equal(21L, await database.ScalarAsync<long>(
            "SELECT MAX(branch_sequence) FROM cloud_sync_outbox WHERE branch_id = 'BRANCH-01';"));
    }

    [Fact]
    public async Task Cloud_outbox_branch_sequence_is_required_and_immutable()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync();
        await Service(store).OpenTableAsync(OpenCommand("REQ-1", "TS-1", "A04"));

        await Assert.ThrowsAsync<SqliteException>(() => database.ExecuteAsync("""
            UPDATE cloud_sync_outbox
            SET branch_sequence = 2
            WHERE request_id = 'REQ-1';
            """));
        await Assert.ThrowsAsync<SqliteException>(() => database.ExecuteAsync("""
            INSERT INTO cloud_sync_outbox (
                outbox_id, branch_id, request_id, table_session_id,
                action, table_version, created_at)
            VALUES (
                'OUTBOX-MISSING-SEQUENCE', 'BRANCH-01', 'REQ-2', 'TS-1',
                'OpenTable', 1, '2026-10-24T05:00:00.0000000+00:00');
            """));
        Assert.Equal(1L, await database.ScalarAsync<long>("""
            SELECT branch_sequence FROM cloud_sync_outbox
            WHERE request_id = 'REQ-1';
            """));
    }

    [Fact]
    public async Task Cloud_outbox_sequence_is_not_reused_after_retention_deletion()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync();
        var service = Service(store);
        await service.OpenTableAsync(OpenCommand("REQ-1", "TS-1", "A04"));
        await database.ExecuteAsync("DELETE FROM cloud_sync_outbox;");

        await service.OpenTableAsync(OpenCommand("REQ-2", "TS-2", "A05"));

        Assert.Equal(2L, await database.ScalarAsync<long>("""
            SELECT branch_sequence FROM cloud_sync_outbox
            WHERE request_id = 'REQ-2';
            """));
        Assert.Equal(3L, await database.ScalarAsync<long>("""
            SELECT next_sequence FROM cloud_sync_branch_sequences
            WHERE branch_id = 'BRANCH-01';
            """));
    }

    [Fact]
    public async Task Cloud_outbox_lease_columns_are_nullable_and_guarded()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync();
        await Service(store).OpenTableAsync(OpenCommand("REQ-1", "TS-1", "A04"));

        Assert.Equal(3L, await database.ScalarAsync<long>("""
            SELECT COUNT(*)
            FROM pragma_table_info('cloud_sync_outbox')
            WHERE name IN ('lease_owner', 'claimed_at', 'lease_expires_at');
            """));
        Assert.Equal(4L, await database.ScalarAsync<long>("""
            SELECT COUNT(*)
            FROM sqlite_master
            WHERE type = 'trigger'
              AND name IN (
                  'cloud_sync_outbox_lease_insert_consistent',
                  'cloud_sync_outbox_lease_update_consistent',
                  'cloud_sync_outbox_lease_insert_window',
                  'cloud_sync_outbox_lease_update_window');
            """));
        Assert.Equal(1L, await database.ScalarAsync<long>("""
            SELECT COUNT(*)
            FROM cloud_sync_outbox
            WHERE request_id = 'REQ-1'
              AND lease_owner IS NULL
              AND claimed_at IS NULL
              AND lease_expires_at IS NULL;
            """));
    }

    [Fact]
    public async Task Cloud_outbox_lease_fields_must_be_set_or_cleared_together()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync();
        await Service(store).OpenTableAsync(OpenCommand("REQ-1", "TS-1", "A04"));

        await Assert.ThrowsAsync<SqliteException>(() => database.ExecuteAsync("""
            UPDATE cloud_sync_outbox
            SET lease_owner = 'WORKER-01'
            WHERE request_id = 'REQ-1';
            """));
        await Assert.ThrowsAsync<SqliteException>(() => database.ExecuteAsync("""
            UPDATE cloud_sync_outbox
            SET lease_owner = 'WORKER-01',
                claimed_at = '2026-10-24T10:40:00.0000000+00:00',
                lease_expires_at = '2026-10-24T10:40:00.0000000+00:00'
            WHERE request_id = 'REQ-1';
            """));

        await database.ExecuteAsync("""
            UPDATE cloud_sync_outbox
            SET lease_owner = 'WORKER-01',
                claimed_at = '2026-10-24T10:40:00.0000000+00:00',
                lease_expires_at = '2026-10-24T10:40:30.0000000+00:00'
            WHERE request_id = 'REQ-1';
            """);

        Assert.Equal("WORKER-01", await database.ScalarAsync<string>("""
            SELECT lease_owner FROM cloud_sync_outbox
            WHERE request_id = 'REQ-1';
            """));
        await Assert.ThrowsAsync<SqliteException>(() => database.ExecuteAsync("""
            UPDATE cloud_sync_outbox
            SET lease_owner = NULL
            WHERE request_id = 'REQ-1';
            """));
    }

    [Fact]
    public async Task Cloud_delivery_failure_idempotency_table_is_created_with_constraints()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync();
        await Service(store).OpenTableAsync(OpenCommand("REQ-1", "TS-1", "A04"));

        Assert.Equal(1L, await database.ScalarAsync<long>("""
            SELECT COUNT(*) FROM sqlite_master
            WHERE type = 'table'
              AND name = 'cloud_sync_delivery_failures';
            """));
        Assert.Equal(1L, await database.ScalarAsync<long>("""
            SELECT COUNT(*) FROM sqlite_master
            WHERE type = 'index'
              AND name = 'ix_cloud_sync_delivery_failures_outbox';
            """));
        Assert.Equal(1L, await database.ScalarAsync<long>("""
            SELECT COUNT(*)
            FROM pragma_table_info('cloud_sync_delivery_failures')
            WHERE name = 'expected_branch_sequence';
            """));

        await database.ExecuteAsync("""
            INSERT INTO cloud_sync_delivery_failures (
                failure_id, branch_id, outbox_id, branch_sequence,
                lease_owner, claimed_at, lease_expires_at, failed_at,
                next_retry_at, error_code, retry_count_after)
            SELECT 'FAILURE-01', branch_id, outbox_id, branch_sequence,
                   'WORKER-01',
                   '2026-10-24T12:00:00.0000000+00:00',
                   '2026-10-24T12:00:30.0000000+00:00',
                   '2026-10-24T12:00:10.0000000+00:00',
                   '2026-10-24T12:01:10.0000000+00:00',
                   'CLOUD-UNAVAILABLE', 1
            FROM cloud_sync_outbox
            WHERE request_id = 'REQ-1';
            """);

        await Assert.ThrowsAsync<SqliteException>(() => database.ExecuteAsync("""
            INSERT INTO cloud_sync_delivery_failures (
                failure_id, branch_id, outbox_id, branch_sequence,
                lease_owner, claimed_at, lease_expires_at, failed_at,
                next_retry_at, error_code, retry_count_after)
            SELECT 'FAILURE-01', branch_id, outbox_id, branch_sequence,
                   'WORKER-01',
                   '2026-10-24T12:00:00.0000000+00:00',
                   '2026-10-24T12:00:30.0000000+00:00',
                   '2026-10-24T12:00:10.0000000+00:00',
                   '2026-10-24T12:01:10.0000000+00:00',
                   'CLOUD-UNAVAILABLE', 1
            FROM cloud_sync_outbox
            WHERE request_id = 'REQ-1';
            """));
        await Assert.ThrowsAsync<SqliteException>(() => database.ExecuteAsync("""
            INSERT INTO cloud_sync_delivery_failures (
                failure_id, branch_id, outbox_id, branch_sequence,
                lease_owner, claimed_at, lease_expires_at, failed_at,
                next_retry_at, error_code, retry_count_after)
            SELECT 'FAILURE-02', branch_id, outbox_id, branch_sequence,
                   'WORKER-01',
                   '2026-10-24T12:00:00.0000000+00:00',
                   '2026-10-24T12:00:30.0000000+00:00',
                   '2026-10-24T12:00:10.0000000+00:00',
                   '2026-10-24T12:01:10.0000000+00:00',
                   'CLOUD-UNAVAILABLE', 0
            FROM cloud_sync_outbox
            WHERE request_id = 'REQ-1';
            """));
        await Assert.ThrowsAsync<SqliteException>(() => database.ExecuteAsync("""
            INSERT INTO cloud_sync_delivery_failures (
                failure_id, branch_id, outbox_id, branch_sequence,
                lease_owner, claimed_at, lease_expires_at, failed_at,
                next_retry_at, error_code, retry_count_after)
            SELECT 'FAILURE-03', branch_id, outbox_id, branch_sequence + 1,
                   'WORKER-01',
                   '2026-10-24T12:00:00.0000000+00:00',
                   '2026-10-24T12:00:30.0000000+00:00',
                   '2026-10-24T12:00:10.0000000+00:00',
                   '2026-10-24T12:01:10.0000000+00:00',
                   'CLOUD-UNAVAILABLE', 1
            FROM cloud_sync_outbox
            WHERE request_id = 'REQ-1';
            """));
        await Assert.ThrowsAsync<SqliteException>(() => database.ExecuteAsync("""
            INSERT INTO cloud_sync_delivery_failures (
                failure_id, branch_id, outbox_id, branch_sequence,
                lease_owner, claimed_at, lease_expires_at, failed_at,
                next_retry_at, error_code, retry_count_after,
                expected_branch_sequence)
            SELECT 'FAILURE-04', branch_id, outbox_id, branch_sequence,
                   'WORKER-01',
                   '2026-10-24T12:00:00.0000000+00:00',
                   '2026-10-24T12:00:30.0000000+00:00',
                   '2026-10-24T12:00:10.0000000+00:00',
                   '2026-10-24T12:01:10.0000000+00:00',
                   'BranchSequenceGap', 1, branch_sequence
            FROM cloud_sync_outbox
            WHERE request_id = 'REQ-1';
            """));
    }

    [Fact]
    public async Task Initialize_rejects_newer_schema_without_downgrading_version()
    {
        await using var database = new TemporaryDatabase();
        var futureVersion = new SqliteBranchCommandStatusReadinessProbe().ExpectedSchemaVersion + 1;
        await database.ExecuteAsync($"PRAGMA user_version = {futureVersion};");
        var store = new SqliteTableSessionCommandStore(database.Path, new StaticBillPreviewContentSource());

        var exception = await Assert.ThrowsAsync<InvalidOperationException>(
            () => store.InitializeAsync());

        Assert.Contains($"schema version {futureVersion}", exception.Message, StringComparison.Ordinal);
        Assert.Equal((long)futureVersion, await database.ScalarAsync<long>("PRAGMA user_version;"));
    }

    [Fact]
    public async Task Two_store_instances_opening_same_table_receive_one_session()
    {
        await using var database = new TemporaryDatabase();
        var firstStore = await database.CreateStoreAsync();
        var secondStore = await database.CreateStoreAsync();

        var results = await Task.WhenAll(
            Service(firstStore).OpenTableAsync(OpenCommand("REQ-1", "TS-1", "A04")),
            Service(secondStore).OpenTableAsync(OpenCommand("REQ-2", "TS-2", "A04")));

        Assert.Equal(results[0].TableSessionId, results[1].TableSessionId);
        Assert.Equal(1L, await database.CountAsync("table_sessions"));
        Assert.Equal(2L, await database.CountAsync("command_receipts"));
        Assert.Equal(1L, await database.CountAsync("table_session_audit"));
        Assert.Equal(1L, await database.CountAsync("cloud_sync_outbox"));
    }

    [Fact]
    public async Task Same_request_id_in_two_branches_has_independent_records()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync();

        var first = await Service(store).OpenTableAsync(new OpenTableCommand(
            Metadata("REQ-1", "TS-1", "BRANCH-01"),
            TableId.From("A04")));
        var second = await Service(store).OpenTableAsync(new OpenTableCommand(
            Metadata("REQ-1", "TS-2", "BRANCH-02"),
            TableId.From("A04")));

        Assert.NotEqual(first.TableSessionId, second.TableSessionId);
        Assert.Equal(2L, await database.CountAsync("table_sessions"));
        Assert.Equal(2L, await database.CountAsync("command_receipts"));
        Assert.Equal(2L, await database.CountAsync("table_session_audit"));
        Assert.Equal(2L, await database.CountAsync("cloud_sync_outbox"));
    }

    [Fact]
    public async Task Persisted_open_cancellation_request_blocks_payment()
    {
        await using var database = new TemporaryDatabase();
        var store = await database.CreateStoreAsync();
        await Service(store).OpenTableAsync(OpenCommand("REQ-1", "TS-1", "A04"));
        await database.ExecuteAsync("""
            INSERT INTO cancellation_requests (
                branch_id, cancellation_request_id, table_session_id, status)
            VALUES ('BRANCH-01', 'CANCEL-1', 'TS-1', 'ProductionStatusChecking');
            """);

        var result = await Service(await database.CreateStoreAsync())
            .RequestPaymentAsync(PaymentCommand("REQ-2", "TS-1", expectedVersion: 1));

        Assert.Equal(BranchCommandOutcome.Rejected, result.Outcome);
        Assert.Equal("OpenCancellationRequest", result.ErrorCode);
        Assert.Equal("Ordering", await database.ScalarAsync<string>(
            "SELECT status FROM table_sessions WHERE table_session_id = 'TS-1';"));
        Assert.Equal(1L, await database.CountAsync("table_session_audit"));
        Assert.Equal(1L, await database.CountAsync("cloud_sync_outbox"));
    }

    private static TableSessionCommandService Service(SqliteTableSessionCommandStore store) =>
        new(store, new FixedClock(Now));

    private static OpenTableCommand OpenCommand(string requestId, string sessionId, string tableId) =>
        new(Metadata(requestId, sessionId), TableId.From(tableId));

    private static RequestPaymentCommand PaymentCommand(
        string requestId,
        string sessionId,
        long expectedVersion) =>
        new(Metadata(requestId, sessionId), expectedVersion);

    private static SubmitOrderCommand SubmitCommand(string requestId, string orderBatchId) =>
        new(
            Metadata(requestId, "TS-1"),
            orderBatchId,
            [new SubmitOrderLine(
                "ITEM-1",
                1,
                FulfillmentType.Takeaway,
                "ไม่ใส่ต้นหอม",
                [new CatalogOptionSelection("GROUP-1", "OPT-1", 1)])]);

    private static BranchCommandMetadata Metadata(
        string requestId,
        string sessionId,
        string branchId = "BRANCH-01") =>
        new(
            requestId,
            branchId,
            "DEVICE-01",
            "EMPLOYEE-01",
            TableSessionId.From(sessionId),
            Now.AddMinutes(-1));

    private static BranchCommandReceipt Receipt(string requestId) =>
        new(
            requestId,
            "BRANCH-01",
            "DEVICE-01",
            "EMPLOYEE-01",
            Now.AddMinutes(-1),
            BranchCommandOutcome.Rejected,
            TableSessionId.From("TS-1"),
            null,
            null,
            "Injected",
            Now);

    private sealed class FixedClock(DateTimeOffset utcNow) : IBranchClock
    {
        public DateTimeOffset UtcNow { get; } = utcNow;
    }

    private sealed class TemporaryDatabase : IAsyncDisposable
    {
        private static readonly Lazy<Task<byte[]>> EmptyImage = new(() => CreateImageAsync(false));
        private static readonly Lazy<Task<byte[]>> SeededImage = new(() => CreateImageAsync(true));
        private readonly string _directory = System.IO.Path.Combine(
            System.IO.Path.GetTempPath(),
            "pos-sqlite-tests",
            Guid.NewGuid().ToString("N"));

        public string Path => System.IO.Path.Combine(_directory, "branch.db");

        public async Task<SqliteTableSessionCommandStore> CreateStoreAsync(
            ISqliteBillPreviewContentSource? contentSource = null,
            bool seedActiveMasterData = true, bool initializeFromScratch = false)
        {
            var store = new SqliteTableSessionCommandStore(
                Path,
                contentSource ?? new StaticBillPreviewContentSource());
            if (!initializeFromScratch && !File.Exists(Path))
            {
                Directory.CreateDirectory(_directory);
                // Share immutable backup bytes only; each test owns its database and connections.
                await File.WriteAllBytesAsync(Path, await (seedActiveMasterData ? SeededImage : EmptyImage).Value);
                return store;
            }
            await store.InitializeAsync();
            if (seedActiveMasterData)
            {
                await SeedActiveMasterDataAsync("BRANCH-01");
                await SeedActiveMasterDataAsync("BRANCH-02");
            }

            return store;
        }

        private static async Task<byte[]> CreateImageAsync(bool seeded)
        {
            await using var database = new TemporaryDatabase();
            await database.CreateStoreAsync(seedActiveMasterData: seeded, initializeFromScratch: true);
            var snapshot = database.Path + ".snapshot";
            await using (var source = database.Connection(SqliteOpenMode.ReadOnly))
            await using (var destination = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = snapshot, Pooling = false }.ToString()))
            {
                await source.OpenAsync(); await destination.OpenAsync(); source.BackupDatabase(destination);
            }
            return await File.ReadAllBytesAsync(snapshot);
        }

        public Task<long> CountAsync(string tableName)
        {
            var allowed = new HashSet<string>(StringComparer.Ordinal)
            {
                "table_sessions",
                "command_receipts",
                "table_session_audit",
                "cloud_sync_outbox",
                "bill_preview_snapshots",
                "production_order_snapshots",
                "print_jobs",
                "table_session_billing_policy",
                "order_batches",
                "order_lines",
                "order_line_options",
                "master_data_packages",
                "master_data_billing_policy"
            };
            if (!allowed.Contains(tableName))
            {
                throw new ArgumentOutOfRangeException(nameof(tableName));
            }

            return ScalarAsync<long>($"SELECT COUNT(*) FROM {tableName};");
        }

        public async Task<T> ScalarAsync<T>(string sql)
        {
            await using var connection = Connection(SqliteOpenMode.ReadOnly);
            await connection.OpenAsync();
            using var command = connection.CreateCommand();
            command.CommandText = sql;
            var result = await command.ExecuteScalarAsync();
            return (T)Convert.ChangeType(result!, typeof(T), System.Globalization.CultureInfo.InvariantCulture);
        }

        public async Task ExecuteAsync(string sql)
        {
            Directory.CreateDirectory(_directory);
            await using var connection = Connection(SqliteOpenMode.ReadWriteCreate);
            await connection.OpenAsync();
            using var command = connection.CreateCommand();
            command.CommandText = sql;
            await command.ExecuteNonQueryAsync();
        }

        public Task SeedActiveMasterDataAsync(
            string branchId,
            string masterDataVersion = "MASTER-1",
            string calculationPolicyVersion = "CALC-1",
            decimal vatRate = 7m,
            decimal serviceChargeRate = 0m)
        {
            var escapedBranchId = SqlLiteral(branchId);
            var escapedMasterDataVersion = SqlLiteral(masterDataVersion);
            var escapedCalculationPolicyVersion = SqlLiteral(calculationPolicyVersion);
            return ExecuteAsync($$"""
                INSERT INTO master_data_packages (
                    branch_id, master_data_version, package_schema_version, checksum_sha256,
                    published_at, activated_at, lifecycle_status)
                SELECT '{{escapedBranchId}}', '{{escapedMasterDataVersion}}', 1,
                       '{{new string('A', 64)}}',
                       '2026-10-13T07:00:00.0000000+00:00',
                       '2026-10-13T08:00:00.0000000+00:00', 'Active'
                WHERE NOT EXISTS (
                    SELECT 1 FROM master_data_packages
                    WHERE branch_id = '{{escapedBranchId}}' AND lifecycle_status = 'Active');

                INSERT OR IGNORE INTO master_data_billing_policy (
                    branch_id, master_data_version, calculation_policy_version,
                    vat_rate, service_charge_rate, currency_scale, midpoint_rounding)
                SELECT branch_id, master_data_version, '{{escapedCalculationPolicyVersion}}',
                       '{{vatRate.ToString(System.Globalization.CultureInfo.InvariantCulture)}}',
                       '{{serviceChargeRate.ToString(System.Globalization.CultureInfo.InvariantCulture)}}',
                       2, 'AwayFromZero'
                FROM master_data_packages
                WHERE branch_id = '{{escapedBranchId}}'
                  AND master_data_version = '{{escapedMasterDataVersion}}';
                """);
        }

        public async Task ActivateMasterDataAsync(
            string branchId,
            string masterDataVersion,
            string calculationPolicyVersion,
            decimal vatRate,
            decimal serviceChargeRate)
        {
            var escapedBranchId = SqlLiteral(branchId);
            await ExecuteAsync($$"""
                UPDATE master_data_packages
                SET lifecycle_status = 'Previous'
                WHERE branch_id = '{{escapedBranchId}}' AND lifecycle_status = 'Active';
                """);
            await SeedActiveMasterDataAsync(
                branchId,
                masterDataVersion,
                calculationPolicyVersion,
                vatRate,
                serviceChargeRate);
        }

        public Task SeedCatalogAsync(string branchId, string masterDataVersion)
        {
            var escapedBranchId = SqlLiteral(branchId);
            var escapedMasterDataVersion = SqlLiteral(masterDataVersion);
            return ExecuteAsync($$"""
                INSERT INTO master_data_sellable_items (
                    branch_id, master_data_version, sellable_item_id, item_kind,
                    display_name, resolved_price, central_active, branch_catalog_enabled,
                    production_station_id)
                VALUES
                    ('{{escapedBranchId}}', '{{escapedMasterDataVersion}}', 'ITEM-1',
                     'Item', 'ผัดเปรี้ยวหวาน', '105', 1, 1, 'KITCHEN-HOT'),
                    ('{{escapedBranchId}}', '{{escapedMasterDataVersion}}', 'OPT-1',
                     'SubItem', 'ไก่ชิ้น', '15', 1, 1, NULL);

                INSERT INTO master_data_option_groups (
                    branch_id, master_data_version, parent_sellable_item_id,
                    option_group_id, display_name, option_type, min_selections,
                    max_selections, allow_repeated_option, max_quantity_per_option,
                    display_order)
                VALUES ('{{escapedBranchId}}', '{{escapedMasterDataVersion}}', 'ITEM-1',
                        'GROUP-1', 'เลือกวัตถุดิบหลัก', 'SubItem', 1, 1, 0, 1, 1);

                INSERT INTO master_data_option_group_items (
                    branch_id, master_data_version, parent_sellable_item_id,
                    option_group_id, option_sellable_item_id, display_order, is_default)
                VALUES ('{{escapedBranchId}}', '{{escapedMasterDataVersion}}', 'ITEM-1',
                        'GROUP-1', 'OPT-1', 1, 0);
                """);
        }

        public ValueTask DisposeAsync()
        {
            if (Directory.Exists(_directory))
            {
                Directory.Delete(_directory, recursive: true);
            }

            return ValueTask.CompletedTask;
        }

        private SqliteConnection Connection(SqliteOpenMode mode) =>
            new(new SqliteConnectionStringBuilder
            {
                DataSource = Path,
                Mode = mode,
                Pooling = false
            }.ToString());

        private static string SqlLiteral(string value) => value.Replace("'", "''", StringComparison.Ordinal);
    }

    private sealed class StaticBillPreviewContentSource : ISqliteBillPreviewContentSource
    {
        public Task<bool> HasActiveOrderLinesAsync(
            SqliteConnection connection,
            SqliteTransaction transaction,
            string branchId,
            string tableSessionId,
            CancellationToken cancellationToken)
        {
            return Task.FromResult(true);
        }

        public Task<BillPreviewContent> CaptureAsync(
            SqliteConnection connection,
            SqliteTransaction transaction,
            BillPreviewCaptureRequest request,
            CancellationToken cancellationToken)
        {
            Assert.Same(connection, transaction.Connection);
            return Task.FromResult(BillPreviewContent.FromJson(
                1,
                """
                {"items":[],"discounts":[],"charges":[],"vat":0,"roundingAdjustment":0,"netTotal":0}
                """));
        }
    }

    private sealed class ThrowingBillPreviewContentSource : ISqliteBillPreviewContentSource
    {
        public Task<bool> HasActiveOrderLinesAsync(
            SqliteConnection connection,
            SqliteTransaction transaction,
            string branchId,
            string tableSessionId,
            CancellationToken cancellationToken)
        {
            return Task.FromResult(true);
        }

        public Task<BillPreviewContent> CaptureAsync(
            SqliteConnection connection,
            SqliteTransaction transaction,
            BillPreviewCaptureRequest request,
            CancellationToken cancellationToken)
        {
            throw new InvalidOperationException("Bill Preview source unavailable");
        }
    }
}

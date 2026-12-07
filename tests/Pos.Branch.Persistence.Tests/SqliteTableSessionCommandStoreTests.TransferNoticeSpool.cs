using Microsoft.Data.Sqlite;
using Pos.Printing.Abstractions;

namespace Pos.Branch.Infrastructure.Sqlite.Tests;

public sealed partial class SqliteTableSessionCommandStoreTests
{
    private static async Task<(SqliteTransferNoticeLeaseStore Spool, TransferNoticeLease Lease, PreparedTransferNotice Prepared)> NoticeSpoolFixture(TemporaryDatabase db, string station = "Cashier", int retries = 2)
    {
        await PrepareNoticeFixture(db); await SeedNoticePrinters(db);
        await db.ExecuteAsync($"UPDATE printer_profiles SET maximum_automatic_retries_before_send={retries};");
        var spool = new SqliteTransferNoticeLeaseStore(db.Path);
        var lease = (await spool.ClaimNextAsync("PRINTER-" + station, "WORKER", NoticeLeaseNow, NoticeLeaseDuration))!;
        var prepared = (await new TransferNoticePayloadPreparation(new(db.Path), new SqlitePrinterConfigurationProvider(db.Path), new NoticePreparationRenderer())
            .PrepareAsync(lease.BranchId, lease.PrintJobId)).Document!;
        return (spool, lease, prepared);
    }
    private static PrintDispatchResult NoticeDispatchResult(TransferNoticeLease lease, PrintDispatchOutcome outcome, bool firstByte, bool retry = false) =>
        new(lease.PrintJobId, lease.PrinterId, outcome, firstByte, retry, null, outcome == PrintDispatchOutcome.PrintDispatched ? null : "TestFailure");

    [Fact]
    public async Task Notice_spool_migration_from_43_preserves_leases_documents_and_has_no_implicit_attempts()
    {
        await using var db = new TemporaryDatabase(); var fixture = await NoticeSpoolFixture(db);
        await db.ExecuteAsync("DROP TABLE transfer_notice_attempts; DROP TABLE transfer_notice_payloads; PRAGMA user_version=43;");
        Assert.False(SqliteBranchOrderingReadinessProbe.IsReady(db.Path));
        var store = new SqliteTableSessionCommandStore(db.Path); await store.InitializeAsync(); await store.InitializeAsync();
        Assert.Equal(49L, await db.ScalarAsync<long>("PRAGMA user_version;")); Assert.True(SqliteBranchOrderingReadinessProbe.IsReady(db.Path));
        Assert.Equal(fixture.Lease.LeaseId, await db.ScalarAsync<string>("SELECT lease_id FROM transfer_notice_leases;"));
        Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_attempts;"));
        await fixture.Spool.SavePayloadAsync(fixture.Lease, fixture.Prepared, NoticeLeaseNow);
        Assert.Equal(fixture.Prepared.Payload.Sha256, (await fixture.Spool.ReadPayloadAsync(fixture.Lease, NoticeLeaseNow)).Sha256);
    }

    [Fact]
    public async Task Notice_spool_payload_survives_restart_and_is_immutable_with_exact_idempotent_save()
    {
        await using var db = new TemporaryDatabase(); var f = await NoticeSpoolFixture(db);
        await f.Spool.SavePayloadAsync(f.Lease, f.Prepared, NoticeLeaseNow); await f.Spool.SavePayloadAsync(f.Lease, f.Prepared, NoticeLeaseNow);
        var reopened = new SqliteTransferNoticeLeaseStore(db.Path);
        Assert.Equal(f.Prepared.Payload.Bytes.ToArray(), (await reopened.ReadPayloadAsync(f.Lease, NoticeLeaseNow)).Bytes.ToArray());
        var replacement = f.Prepared with { Payload = new(f.Prepared.Payload.DocumentId, new byte[] { 1, 2, 3 }) };
        await Assert.ThrowsAsync<InvalidDataException>(() => reopened.SavePayloadAsync(f.Lease, replacement, NoticeLeaseNow));
        await Assert.ThrowsAsync<SqliteException>(() => db.ExecuteAsync("UPDATE transfer_notice_payloads SET payload_bytes=X'01';"));
        await Assert.ThrowsAsync<SqliteException>(() => db.ExecuteAsync("DELETE FROM transfer_notice_payloads;"));
        await db.ExecuteAsync("INSERT OR REPLACE INTO transfer_notice_payloads SELECT print_job_id,printer_id,document_id,source_sha256,profile_sha256,maximum_automatic_retries,X'01',payload_sha256,created_at FROM transfer_notice_payloads;");
        Assert.Equal(f.Prepared.Payload.Bytes.ToArray(), (await reopened.ReadPayloadAsync(f.Lease, NoticeLeaseNow)).Bytes.ToArray());
        Assert.Equal(1L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_payloads;"));
        Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_attempts;"));
    }

    [Theory]
    [InlineData("job")]
    [InlineData("branch")]
    [InlineData("station")]
    [InlineData("source")]
    [InlineData("document")]
    [InlineData("profile")]
    public async Task Notice_spool_payload_binding_rejects_forged_preparation_before_writing(string field)
    {
        await using var db = new TemporaryDatabase(); var f = await NoticeSpoolFixture(db);
        var changed = field switch
        {
            "job" => f.Prepared with { PrintJobId = "OTHER" },
            "branch" => f.Prepared with { BranchId = "OTHER" },
            "station" => f.Prepared with { RoutingStationId = "OTHER" },
            "source" => f.Prepared with { SourceSha256 = new string('0', 64) },
            "document" => f.Prepared with { Payload = new("OTHER", new byte[] { 1 }) },
            _ => f.Prepared with { Printer = NoticePreparationProfile("OTHER", "Cashier") }
        };
        await Assert.ThrowsAsync<InvalidDataException>(() => f.Spool.SavePayloadAsync(f.Lease, changed, NoticeLeaseNow));
        Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_payloads;"));
    }

    [Fact]
    public async Task Notice_spool_start_requires_persisted_current_payload_and_never_releases_an_active_attempt()
    {
        await using var db = new TemporaryDatabase(); var f = await NoticeSpoolFixture(db, "KITCHEN-HOT");
        await Assert.ThrowsAsync<InvalidDataException>(() => f.Spool.StartAttemptAsync(f.Lease, "ATTEMPT", NoticeLeaseNow));
        await f.Spool.SavePayloadAsync(f.Lease, f.Prepared, NoticeLeaseNow);
        await f.Spool.StartAttemptAsync(f.Lease, "ATTEMPT", NoticeLeaseNow);
        Assert.False(await f.Spool.ReleaseAsync(f.Lease, NoticeLeaseNow));
        Assert.Null(await new SqlitePrintDispatchStore(db.Path).ClaimNextAsync(f.Lease.PrinterId, "OTHER", NoticeLeaseNow, NoticeLeaseDuration));
        await Assert.ThrowsAsync<SqliteException>(() => f.Spool.StartAttemptAsync(f.Lease, "DUPLICATE", NoticeLeaseNow));
        Assert.Equal(1L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_attempts;"));
    }

    [Fact]
    public async Task Notice_spool_first_byte_and_success_are_durable_without_claiming_paper_output_or_replaying_attempts()
    {
        await using var db = new TemporaryDatabase(); var f = await NoticeSpoolFixture(db);
        await f.Spool.SavePayloadAsync(f.Lease, f.Prepared, NoticeLeaseNow);
        await f.Spool.StartAttemptAsync(f.Lease, "ATTEMPT", NoticeLeaseNow);
        await f.Spool.MarkFirstByteAsync(f.Lease, "ATTEMPT", NoticeLeaseNow.AddSeconds(1));
        await Assert.ThrowsAsync<SqliteException>(() => db.ExecuteAsync("UPDATE transfer_notice_attempts SET first_byte_at=NULL;"));
        var renewed = await f.Spool.RenewAsync(f.Lease, NoticeLeaseNow.AddSeconds(2), TimeSpan.FromMinutes(2)); Assert.NotNull(renewed);
        await Assert.ThrowsAsync<InvalidOperationException>(() => f.Spool.CompleteAttemptAsync(f.Lease, "ATTEMPT", NoticeDispatchResult(f.Lease, PrintDispatchOutcome.PrintDispatched, true), NoticeLeaseNow.AddSeconds(3)));
        await f.Spool.CompleteAttemptAsync(renewed, "ATTEMPT", NoticeDispatchResult(renewed, PrintDispatchOutcome.PrintDispatched, true), NoticeLeaseNow.AddSeconds(3));
        var status = (await new SqliteTableSessionCommandStore(db.Path).ReadTransferNoticeStatusAsync("BRANCH-01", "MOVE-1"))!;
        Assert.False(status.DispatchEnabled); Assert.Contains(status.Jobs, job => job.PrintJobId == f.Lease.PrintJobId && job.Status == "PrintDispatched");
        Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_leases;"));
        await Assert.ThrowsAsync<InvalidOperationException>(() => f.Spool.CompleteAttemptAsync(renewed, "ATTEMPT", NoticeDispatchResult(renewed, PrintDispatchOutcome.PrintDispatched, true), NoticeLeaseNow.AddSeconds(4)));
        await Assert.ThrowsAsync<SqliteException>(() => db.ExecuteAsync("UPDATE transfer_notice_attempts SET status='Unknown';"));
        await Assert.ThrowsAsync<SqliteException>(() => db.ExecuteAsync("INSERT OR REPLACE INTO transfer_notice_attempts SELECT * FROM transfer_notice_attempts;"));
        Assert.Equal("A05", await db.ScalarAsync<string>("SELECT table_id FROM table_sessions;"));
        Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM cash_sales;"));
    }

    [Theory]
    [InlineData(false, false, PrintDispatchOutcome.Failed, "Failed", 1)]
    [InlineData(true, true, PrintDispatchOutcome.Failed, "Unknown", 0)]
    [InlineData(true, false, PrintDispatchOutcome.Failed, "Unknown", 0)]
    [InlineData(false, true, PrintDispatchOutcome.Failed, "Unknown", 0)]
    [InlineData(false, true, PrintDispatchOutcome.Unknown, "Unknown", 0)]
    public async Task Notice_spool_failure_classification_never_downgrades_first_byte_uncertainty(bool recorded, bool reported,
        PrintDispatchOutcome outcome, string expected, long retry)
    {
        await using var db = new TemporaryDatabase(); var f = await NoticeSpoolFixture(db);
        await f.Spool.SavePayloadAsync(f.Lease, f.Prepared, NoticeLeaseNow); await f.Spool.StartAttemptAsync(f.Lease, "ATTEMPT", NoticeLeaseNow);
        if (recorded) await f.Spool.MarkFirstByteAsync(f.Lease, "ATTEMPT", NoticeLeaseNow);
        await f.Spool.CompleteAttemptAsync(f.Lease, "ATTEMPT", NoticeDispatchResult(f.Lease, outcome, reported, true), NoticeLeaseNow);
        Assert.Equal(expected, await db.ScalarAsync<string>("SELECT status FROM transfer_notice_attempts;"));
        Assert.Equal(retry, await db.ScalarAsync<long>("SELECT automatic_retry_allowed FROM transfer_notice_attempts;"));
        Assert.Null(await f.Spool.ClaimNextAsync(f.Lease.PrinterId, "OTHER", NoticeLeaseNow, NoticeLeaseDuration));
        Assert.Equal(1L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_attempts;"));
    }

    [Theory]
    [InlineData(false, false)]
    [InlineData(true, false)]
    [InlineData(false, true)]
    [InlineData(true, true)]
    public async Task Notice_spool_expiry_reconciles_attempt_before_freeing_printer_for_either_queue(bool firstByte, bool genericRecovery)
    {
        await using var db = new TemporaryDatabase(); var f = await NoticeSpoolFixture(db, "KITCHEN-HOT");
        await f.Spool.SavePayloadAsync(f.Lease, f.Prepared, NoticeLeaseNow); await f.Spool.StartAttemptAsync(f.Lease, "ATTEMPT", NoticeLeaseNow);
        if (firstByte) await f.Spool.MarkFirstByteAsync(f.Lease, "ATTEMPT", NoticeLeaseNow);
        if (genericRecovery) Assert.NotNull(await new SqlitePrintDispatchStore(db.Path).ClaimNextAsync(f.Lease.PrinterId, "PRODUCTION", f.Lease.ExpiresAt, NoticeLeaseDuration));
        else Assert.Equal(1, await new SqliteTransferNoticeLeaseStore(db.Path).RecoverExpiredAsync(f.Lease.ExpiresAt));
        Assert.Equal(firstByte ? "Unknown" : "Failed", await db.ScalarAsync<string>("SELECT status FROM transfer_notice_attempts;"));
        Assert.Equal(firstByte ? 0L : 1L, await db.ScalarAsync<long>("SELECT automatic_retry_allowed FROM transfer_notice_attempts;"));
        Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_leases;"));
        await Assert.ThrowsAsync<InvalidOperationException>(() => f.Spool.MarkFirstByteAsync(f.Lease, "ATTEMPT", f.Lease.ExpiresAt));
        await Assert.ThrowsAsync<InvalidOperationException>(() => f.Spool.CompleteAttemptAsync(f.Lease, "ATTEMPT", NoticeDispatchResult(f.Lease, PrintDispatchOutcome.Unknown, true), f.Lease.ExpiresAt));
        Assert.Equal(f.Prepared.Payload.Sha256, await db.ScalarAsync<string>("SELECT payload_sha256 FROM transfer_notice_payloads;"));
    }

    [Theory]
    [InlineData("worker")]
    [InlineData("nonce")]
    [InlineData("branch")]
    [InlineData("expiry")]
    public async Task Notice_spool_stale_tokens_cannot_save_start_or_cross_first_byte(string field)
    {
        await using var db = new TemporaryDatabase(); var f = await NoticeSpoolFixture(db);
        await f.Spool.SavePayloadAsync(f.Lease, f.Prepared, NoticeLeaseNow);
        var wrong = field switch
        {
            "worker" => f.Lease with { WorkerId = "OTHER" },
            "nonce" => f.Lease with { LeaseId = "OTHER" },
            "branch" => f.Lease with { BranchId = "OTHER" },
            _ => f.Lease with { ExpiresAt = f.Lease.ExpiresAt.AddSeconds(1) }
        };
        await Assert.ThrowsAsync<InvalidOperationException>(() => f.Spool.SavePayloadAsync(wrong, f.Prepared, NoticeLeaseNow));
        await Assert.ThrowsAsync<InvalidOperationException>(() => f.Spool.StartAttemptAsync(wrong, "WRONG", NoticeLeaseNow));
        await f.Spool.StartAttemptAsync(f.Lease, "ATTEMPT", NoticeLeaseNow);
        await Assert.ThrowsAsync<InvalidOperationException>(() => f.Spool.MarkFirstByteAsync(wrong, "ATTEMPT", NoticeLeaseNow));
        Assert.Equal("Connecting", await db.ScalarAsync<string>("SELECT status FROM transfer_notice_attempts;"));
    }

    [Fact]
    public async Task Notice_spool_rejects_success_without_first_byte_and_wrong_completion_binding()
    {
        await using var db = new TemporaryDatabase(); var f = await NoticeSpoolFixture(db);
        await f.Spool.SavePayloadAsync(f.Lease, f.Prepared, NoticeLeaseNow); await f.Spool.StartAttemptAsync(f.Lease, "ATTEMPT", NoticeLeaseNow);
        var good = NoticeDispatchResult(f.Lease, PrintDispatchOutcome.PrintDispatched, true);
        await Assert.ThrowsAsync<InvalidOperationException>(() => f.Spool.CompleteAttemptAsync(f.Lease, "ATTEMPT", good, NoticeLeaseNow));
        foreach (var wrong in new[] { good with { PrintJobId = "OTHER" }, good with { PrinterId = "OTHER" }, good with { Outcome = PrintDispatchOutcome.Blocked } })
            await Assert.ThrowsAsync<ArgumentException>(() => f.Spool.CompleteAttemptAsync(f.Lease, "ATTEMPT", wrong, NoticeLeaseNow));
        Assert.Equal("Connecting", await db.ScalarAsync<string>("SELECT status FROM transfer_notice_attempts;"));
    }

    [Theory]
    [InlineData("Dispatching")]
    [InlineData("PrintDispatched")]
    [InlineData("Unknown")]
    public async Task Notice_spool_transaction_fault_preserves_boundary_and_restart_is_conservative(string failedState)
    {
        await using var db = new TemporaryDatabase(); var f = await NoticeSpoolFixture(db);
        await f.Spool.SavePayloadAsync(f.Lease, f.Prepared, NoticeLeaseNow); await f.Spool.StartAttemptAsync(f.Lease, "ATTEMPT", NoticeLeaseNow);
        if (failedState != "Dispatching") await f.Spool.MarkFirstByteAsync(f.Lease, "ATTEMPT", NoticeLeaseNow);
        await db.ExecuteAsync($"CREATE TRIGGER fail_notice_state BEFORE UPDATE ON transfer_notice_outbox WHEN NEW.status='{failedState}' BEGIN SELECT RAISE(ABORT,'Test fault'); END;");
        if (failedState == "Dispatching") await Assert.ThrowsAsync<SqliteException>(() => f.Spool.MarkFirstByteAsync(f.Lease, "ATTEMPT", NoticeLeaseNow));
        else if (failedState == "PrintDispatched") await Assert.ThrowsAsync<SqliteException>(() => f.Spool.CompleteAttemptAsync(f.Lease, "ATTEMPT", NoticeDispatchResult(f.Lease, PrintDispatchOutcome.PrintDispatched, true), NoticeLeaseNow));
        else await Assert.ThrowsAsync<SqliteException>(() => f.Spool.RecoverExpiredAsync(f.Lease.ExpiresAt));
        Assert.Equal(failedState == "Dispatching" ? "Connecting" : "Dispatching", await db.ScalarAsync<string>("SELECT status FROM transfer_notice_attempts;"));
        Assert.Equal(1L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_leases;"));
        await db.ExecuteAsync("DROP TRIGGER fail_notice_state;");
        Assert.Equal(1, await new SqliteTransferNoticeLeaseStore(db.Path).RecoverExpiredAsync(f.Lease.ExpiresAt));
        Assert.Equal(failedState == "Dispatching" ? "Failed" : "Unknown", await db.ScalarAsync<string>("SELECT status FROM transfer_notice_attempts;"));
    }

    [Fact]
    public async Task Notice_spool_orphan_active_attempt_blocks_both_queues_without_guessing_no_send()
    {
        await using var db = new TemporaryDatabase(); var f = await NoticeSpoolFixture(db, "KITCHEN-HOT");
        await f.Spool.SavePayloadAsync(f.Lease, f.Prepared, NoticeLeaseNow); await f.Spool.StartAttemptAsync(f.Lease, "ATTEMPT", NoticeLeaseNow);
        await db.ExecuteAsync("DELETE FROM transfer_notice_leases;");
        Assert.Null(await f.Spool.ClaimNextAsync(f.Lease.PrinterId, "OTHER", f.Lease.ExpiresAt, NoticeLeaseDuration));
        Assert.Null(await new SqlitePrintDispatchStore(db.Path).ClaimNextAsync(f.Lease.PrinterId, "OTHER", f.Lease.ExpiresAt, NoticeLeaseDuration));
        Assert.Equal(0, await f.Spool.RecoverExpiredAsync(f.Lease.ExpiresAt));
    }

    [Fact]
    public async Task Notice_spool_profile_changes_and_corrupt_persisted_bytes_fail_before_attempt()
    {
        await using var db = new TemporaryDatabase(); var f = await NoticeSpoolFixture(db);
        await f.Spool.SavePayloadAsync(f.Lease, f.Prepared, NoticeLeaseNow);
        await db.ExecuteAsync("UPDATE printer_profiles SET printable_width_dots=512 WHERE production_station_id='Cashier';");
        await Assert.ThrowsAsync<InvalidDataException>(() => f.Spool.StartAttemptAsync(f.Lease, "ATTEMPT", NoticeLeaseNow));
        await db.ExecuteAsync("UPDATE printer_profiles SET printable_width_dots=576 WHERE production_station_id='Cashier'; DROP TRIGGER transfer_notice_payload_no_update; UPDATE transfer_notice_payloads SET payload_bytes=X'01';");
        await Assert.ThrowsAsync<InvalidDataException>(() => f.Spool.StartAttemptAsync(f.Lease, "ATTEMPT", NoticeLeaseNow));
        Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_attempts;"));
    }

    [Fact]
    public async Task Notice_spool_cancelled_write_creates_no_payload_or_attempt()
    {
        await using var db = new TemporaryDatabase(); var f = await NoticeSpoolFixture(db);
        using var cancel = new CancellationTokenSource(); cancel.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => f.Spool.SavePayloadAsync(f.Lease, f.Prepared, NoticeLeaseNow, cancel.Token));
        Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_payloads;"));
        Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_attempts;"));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Notice_spool_disabled_retry_policy_is_respected_for_completion_and_recovery(bool recovery)
    {
        await using var db = new TemporaryDatabase(); var f = await NoticeSpoolFixture(db, retries: 0);
        await f.Spool.SavePayloadAsync(f.Lease, f.Prepared, NoticeLeaseNow); await f.Spool.StartAttemptAsync(f.Lease, "ATTEMPT", NoticeLeaseNow);
        if (recovery) await f.Spool.RecoverExpiredAsync(f.Lease.ExpiresAt);
        else await f.Spool.CompleteAttemptAsync(f.Lease, "ATTEMPT", NoticeDispatchResult(f.Lease, PrintDispatchOutcome.Failed, false, true), NoticeLeaseNow);
        Assert.Equal("Failed", await db.ScalarAsync<string>("SELECT status FROM transfer_notice_attempts;"));
        Assert.Equal(0L, await db.ScalarAsync<long>("SELECT automatic_retry_allowed FROM transfer_notice_attempts;"));
        Assert.Equal(1L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_attempts;"));
    }

    [Fact]
    public async Task Notice_spool_profile_change_after_connecting_is_rejected_before_first_byte()
    {
        await using var db = new TemporaryDatabase(); var f = await NoticeSpoolFixture(db);
        await f.Spool.SavePayloadAsync(f.Lease, f.Prepared, NoticeLeaseNow); await f.Spool.StartAttemptAsync(f.Lease, "ATTEMPT", NoticeLeaseNow);
        await db.ExecuteAsync("UPDATE printer_profiles SET printable_width_dots=512 WHERE production_station_id='Cashier';");
        await Assert.ThrowsAsync<InvalidDataException>(() => f.Spool.MarkFirstByteAsync(f.Lease, "ATTEMPT", NoticeLeaseNow));
        Assert.Equal("Connecting", await db.ScalarAsync<string>("SELECT status FROM transfer_notice_attempts;"));
        Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_attempts WHERE first_byte_at IS NOT NULL;"));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Notice_spool_terminal_send_history_cannot_be_reclaimed_even_if_queue_marker_is_reset(bool dispatched)
    {
        await using var db = new TemporaryDatabase(); var f = await NoticeSpoolFixture(db);
        await f.Spool.SavePayloadAsync(f.Lease, f.Prepared, NoticeLeaseNow); await f.Spool.StartAttemptAsync(f.Lease, "ATTEMPT", NoticeLeaseNow);
        if (dispatched) await f.Spool.MarkFirstByteAsync(f.Lease, "ATTEMPT", NoticeLeaseNow);
        await f.Spool.CompleteAttemptAsync(f.Lease, "ATTEMPT", NoticeDispatchResult(f.Lease, dispatched ? PrintDispatchOutcome.PrintDispatched : PrintDispatchOutcome.Unknown, true), NoticeLeaseNow);
        // Simulate an inconsistent queue marker; immutable attempt evidence must still prevent resend.
        await db.ExecuteAsync("UPDATE transfer_notice_outbox SET status='PrintQueued';");
        Assert.Null(await f.Spool.ClaimNextAsync(f.Lease.PrinterId, "OTHER", NoticeLeaseNow, NoticeLeaseDuration));
        Assert.Equal(1L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_attempts;"));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Notice_spool_retry_budget_is_not_extended_by_completion_or_recovery(bool recovery)
    {
        await using var db = new TemporaryDatabase(); var f = await NoticeSpoolFixture(db, retries: 1);
        await f.Spool.SavePayloadAsync(f.Lease, f.Prepared, NoticeLeaseNow); await f.Spool.StartAttemptAsync(f.Lease, "FIRST", NoticeLeaseNow);
        await f.Spool.CompleteAttemptAsync(f.Lease, "FIRST", NoticeDispatchResult(f.Lease, PrintDispatchOutcome.Failed, false, true), NoticeLeaseNow);
        // Model a later safe retry enqueue; this round exposes no enqueue API or automatic loop.
        await db.ExecuteAsync("UPDATE transfer_notice_outbox SET status='PrintQueued' WHERE target_station_id IS NULL;");
        var next = (await f.Spool.ClaimNextAsync(f.Lease.PrinterId, "WORKER", NoticeLeaseNow, NoticeLeaseDuration))!;
        await f.Spool.StartAttemptAsync(next, "SECOND", NoticeLeaseNow);
        if (recovery) await f.Spool.RecoverExpiredAsync(next.ExpiresAt);
        else await f.Spool.CompleteAttemptAsync(next, "SECOND", NoticeDispatchResult(next, PrintDispatchOutcome.Failed, false, true), NoticeLeaseNow);
        Assert.Equal(0L, await db.ScalarAsync<long>("SELECT automatic_retry_allowed FROM transfer_notice_attempts WHERE attempt_id='SECOND';"));
        Assert.Equal(2L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_attempts;"));
    }
}

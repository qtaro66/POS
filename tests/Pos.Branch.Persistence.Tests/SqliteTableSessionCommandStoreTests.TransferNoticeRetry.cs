using Microsoft.Data.Sqlite;
using Pos.Printing.Abstractions;

namespace Pos.Branch.Infrastructure.Sqlite.Tests;

public sealed partial class SqliteTableSessionCommandStoreTests
{
    private static async Task<(SqliteTransferNoticeLeaseStore Spool, TransferNoticeLease Lease, PreparedTransferNotice Prepared)> RetryNoticeFixture(
        TemporaryDatabase db, int maximum = 2, string station = "Cashier")
    {
        var fixture = await NoticeSpoolFixture(db, station, maximum);
        await fixture.Spool.SavePayloadAsync(fixture.Lease, fixture.Prepared, NoticeLeaseNow);
        await fixture.Spool.StartAttemptAsync(fixture.Lease, "RETRY-0", NoticeLeaseNow);
        await fixture.Spool.CompleteAttemptAsync(fixture.Lease, "RETRY-0", NoticeDispatchResult(fixture.Lease, PrintDispatchOutcome.Failed, false, true), NoticeLeaseNow);
        return fixture;
    }

    public sealed partial class NoticeRetryCases
    {
        [Theory]
        [InlineData(-1, false)]
        [InlineData(999, false)]
        [InlineData(1000, true)]
        [InlineData(1001, true)]
        public async Task Notice_retry_respects_exact_backoff_and_clock_regression_without_creating_an_attempt(int milliseconds, bool due)
        {
            await using var db = new TemporaryDatabase(); var f = await RetryNoticeFixture(db);
            var claim = await new SqliteTransferNoticeLeaseStore(db.Path).ClaimNextAsync(f.Lease.PrinterId, "RESTART", NoticeLeaseNow.AddMilliseconds(milliseconds), NoticeLeaseDuration);
            Assert.Equal(due, claim is not null);
            Assert.Equal(due ? "PrintQueued" : "Failed", await db.ScalarAsync<string>("SELECT status FROM transfer_notice_outbox WHERE target_station_id IS NULL;"));
            Assert.Equal(1L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_attempts;"));
            Assert.Equal(1L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_payloads;"));
            if (claim is not null) Assert.Equal(f.Prepared.Payload.Sha256, (await f.Spool.ReadPayloadAsync(claim, NoticeLeaseNow.AddMilliseconds(milliseconds))).Sha256);
        }
        [Theory]
        [InlineData(0)]
        [InlineData(1)]
        [InlineData(2)]
        public async Task Notice_retry_budget_is_initial_attempt_plus_captured_maximum_and_exhaustion_is_terminal(int maximum)
        {
            await using var db = new TemporaryDatabase(); var f = await RetryNoticeFixture(db, maximum);
            var now = NoticeLeaseNow;
            for (var index = 1; index <= maximum; index++)
            {
                now = now.AddSeconds(1);
                var lease = await f.Spool.ClaimNextAsync(f.Lease.PrinterId, "RESTART", now, NoticeLeaseDuration);
                Assert.NotNull(lease);
                await f.Spool.StartAttemptAsync(lease, "RETRY-" + index, now);
                await f.Spool.CompleteAttemptAsync(lease, "RETRY-" + index, NoticeDispatchResult(lease, PrintDispatchOutcome.Failed, false, true), now);
            }
            Assert.Null(await f.Spool.ClaimNextAsync(f.Lease.PrinterId, "RESTART", now.AddDays(1), NoticeLeaseDuration));
            Assert.Equal(maximum + 1, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_attempts;"));
            Assert.Equal(0L, await db.ScalarAsync<long>("SELECT automatic_retry_allowed FROM transfer_notice_attempts ORDER BY rowid DESC LIMIT 1;"));
            Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_leases;"));
        }
        [Fact]
        public async Task Notice_retry_due_claims_from_two_instances_have_one_winner_and_do_not_duplicate_history()
        {
            await using var db = new TemporaryDatabase(); var f = await RetryNoticeFixture(db);
            var start = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            Task<TransferNoticeLease?> Claim(string worker) => Task.Run(async () =>
            { await start.Task; return await new SqliteTransferNoticeLeaseStore(db.Path).ClaimNextAsync(f.Lease.PrinterId, worker, NoticeLeaseNow.AddSeconds(1), NoticeLeaseDuration); });
            var first = Claim("FIRST"); var second = Claim("SECOND"); start.SetResult();
            var leases = await Task.WhenAll(first, second);
            Assert.Single(leases, lease => lease is not null);
            Assert.Equal(1L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_leases;"));
            Assert.Equal(1L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_attempts;"));
        }
        [Fact]
        public async Task Notice_retry_promotion_waits_for_a_generic_printer_lease_without_resetting_failed_evidence()
        {
            await using var db = new TemporaryDatabase(); var f = await RetryNoticeFixture(db, station: "KITCHEN-HOT");
            var now = NoticeLeaseNow.AddSeconds(1); var generic = new SqlitePrintDispatchStore(db.Path);
            var held = await generic.ClaimNextAsync(f.Lease.PrinterId, "GENERIC", now, NoticeLeaseDuration);
            Assert.NotNull(held);
            Assert.Null(await f.Spool.ClaimNextAsync(f.Lease.PrinterId, "NOTICE", now, NoticeLeaseDuration));
            Assert.Equal("Failed", await db.ScalarAsync<string>("SELECT status FROM transfer_notice_outbox WHERE target_station_id='KITCHEN-HOT';"));
            await generic.ReleaseBlockedAsync(held, "Synthetic");
            Assert.NotNull(await f.Spool.ClaimNextAsync(f.Lease.PrinterId, "NOTICE", now, NoticeLeaseDuration));
        }
        [Theory]
        [InlineData("automatic_retry_backoff_ms=2000")]
        [InlineData("maximum_automatic_retries_before_send=8")]
        [InlineData("printable_width_dots=512")]
        [InlineData("host='changed.invalid'")]
        [InlineData("is_active=0")]
        public async Task Notice_retry_never_adopts_changed_profile_or_budget_and_preserves_failed_job(string change)
        {
            await using var db = new TemporaryDatabase(); var f = await RetryNoticeFixture(db);
            await db.ExecuteAsync($"UPDATE printer_profiles SET {change} WHERE production_station_id='Cashier';");
            Assert.Null(await f.Spool.ClaimNextAsync(f.Lease.PrinterId, "NOTICE", NoticeLeaseNow.AddDays(1), NoticeLeaseDuration));
            Assert.Equal("Failed", await db.ScalarAsync<string>("SELECT status FROM transfer_notice_outbox WHERE target_station_id IS NULL;"));
            Assert.Equal(1L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_payloads;"));
            Assert.Equal(1L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_attempts;"));
            Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_leases;"));
        }
        [Fact]
        public async Task Notice_retry_corrupt_payload_is_not_promoted_or_repaired()
        {
            await using var db = new TemporaryDatabase(); var f = await RetryNoticeFixture(db);
            await db.ExecuteAsync("DROP TRIGGER transfer_notice_payload_no_update; UPDATE transfer_notice_payloads SET payload_bytes=X'00';");
            Assert.Null(await f.Spool.ClaimNextAsync(f.Lease.PrinterId, "NOTICE", NoticeLeaseNow.AddSeconds(1), NoticeLeaseDuration));
            Assert.Equal("Failed", await db.ScalarAsync<string>("SELECT status FROM transfer_notice_outbox WHERE target_station_id IS NULL;"));
            Assert.Equal("00", await db.ScalarAsync<string>("SELECT hex(payload_bytes) FROM transfer_notice_payloads;"));
        }
        [Theory]
        [InlineData("invalid")]
        [InlineData("2026-12-04T00:00:00Z")]
        [InlineData("2026-12-05T07:00:00+07:00")]
        public async Task Notice_retry_invalid_finish_evidence_cannot_be_promoted(string finish)
        {
            await using var db = new TemporaryDatabase(); var f = await RetryNoticeFixture(db);
            await db.ExecuteAsync($"DROP TRIGGER transfer_notice_attempt_terminal; UPDATE transfer_notice_attempts SET finished_at='{finish}';");
            Assert.Null(await f.Spool.ClaimNextAsync(f.Lease.PrinterId, "NOTICE", NoticeLeaseNow.AddDays(1), NoticeLeaseDuration));
            Assert.Equal("Failed", await db.ScalarAsync<string>("SELECT status FROM transfer_notice_outbox WHERE target_station_id IS NULL;"));
        }
        [Theory]
        [InlineData("Unknown", false)]
        [InlineData("PrintDispatched", true)]
        public async Task Notice_retry_newer_failed_record_cannot_hide_prior_uncertainty_or_dispatched_evidence(string unsafeState, bool firstByte)
        {
            await using var db = new TemporaryDatabase(); var f = await RetryNoticeFixture(db, 5);
            // Synthetic inconsistent history: safety must not depend only on the latest row.
            await db.ExecuteAsync($"""
                INSERT INTO transfer_notice_attempts(attempt_id,print_job_id,printer_id,lease_id,payload_sha256,status,first_byte_at,started_at,finished_at)
                SELECT 'UNSAFE-HISTORY',print_job_id,printer_id,lease_id,payload_sha256,'{unsafeState}',{(firstByte ? "started_at" : "NULL")},started_at,finished_at
                FROM transfer_notice_attempts WHERE attempt_id='RETRY-0';
                INSERT INTO transfer_notice_attempts(attempt_id,print_job_id,printer_id,lease_id,payload_sha256,status,started_at,finished_at,automatic_retry_allowed)
                SELECT 'NEWER-FAILED',print_job_id,printer_id,lease_id,payload_sha256,'Failed',started_at,finished_at,1
                FROM transfer_notice_attempts WHERE attempt_id='RETRY-0';
                """);
            Assert.Null(await f.Spool.ClaimNextAsync(f.Lease.PrinterId, "NOTICE", NoticeLeaseNow.AddDays(1), NoticeLeaseDuration));
            Assert.Equal("Failed", await db.ScalarAsync<string>("SELECT status FROM transfer_notice_outbox WHERE target_station_id IS NULL;"));
            Assert.Equal(3L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_attempts;"));
            Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_leases;"));
        }
        [Fact]
        public async Task Notice_retry_cancelled_claim_does_not_promote_or_acquire_ownership()
        {
            await using var db = new TemporaryDatabase(); var f = await RetryNoticeFixture(db);
            using var cancellation = new CancellationTokenSource(); cancellation.Cancel();
            await Assert.ThrowsAnyAsync<OperationCanceledException>(() => f.Spool.ClaimNextAsync(f.Lease.PrinterId, "NOTICE", NoticeLeaseNow.AddSeconds(1), NoticeLeaseDuration, cancellation.Token));
            Assert.Equal("Failed", await db.ScalarAsync<string>("SELECT status FROM transfer_notice_outbox WHERE target_station_id IS NULL;"));
            Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_leases;"));
        }
        [Fact]
        public async Task Notice_retry_promotion_and_claim_are_one_transaction_when_lease_insertion_fails()
        {
            await using var db = new TemporaryDatabase(); var f = await RetryNoticeFixture(db);
            await db.ExecuteAsync("CREATE TRIGGER fail_retry_claim BEFORE INSERT ON transfer_notice_leases BEGIN SELECT RAISE(ABORT,'Synthetic'); END;");
            await Assert.ThrowsAsync<SqliteException>(() => f.Spool.ClaimNextAsync(f.Lease.PrinterId, "NOTICE", NoticeLeaseNow.AddSeconds(1), NoticeLeaseDuration));
            Assert.Equal("Failed", await db.ScalarAsync<string>("SELECT status FROM transfer_notice_outbox WHERE target_station_id IS NULL;"));
            Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_leases;"));
            await db.ExecuteAsync("DROP TRIGGER fail_retry_claim;");
            Assert.NotNull(await f.Spool.ClaimNextAsync(f.Lease.PrinterId, "NOTICE", NoticeLeaseNow.AddSeconds(1), NoticeLeaseDuration));
        }
        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public async Task Notice_retry_recovery_backoff_starts_at_recorded_failure_and_never_retries_after_first_byte(bool firstByte)
        {
            await using var db = new TemporaryDatabase(); var f = await NoticeSpoolFixture(db);
            await f.Spool.SavePayloadAsync(f.Lease, f.Prepared, NoticeLeaseNow); await f.Spool.StartAttemptAsync(f.Lease, "EXPIRED", NoticeLeaseNow);
            if (firstByte) await f.Spool.MarkFirstByteAsync(f.Lease, "EXPIRED", NoticeLeaseNow);
            Assert.Null(await f.Spool.ClaimNextAsync(f.Lease.PrinterId, "RESTART", f.Lease.ExpiresAt, NoticeLeaseDuration));
            var next = await f.Spool.ClaimNextAsync(f.Lease.PrinterId, "RESTART", f.Lease.ExpiresAt.AddSeconds(1), NoticeLeaseDuration);
            Assert.Equal(!firstByte, next is not null);
            Assert.Equal(firstByte ? "Unknown" : "Failed", await db.ScalarAsync<string>("SELECT status FROM transfer_notice_attempts;"));
        }
        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public async Task Notice_retry_unknown_is_never_eligible_even_without_first_byte_or_after_delay(bool firstByte)
        {
            await using var db = new TemporaryDatabase(); var f = await NoticeSpoolFixture(db);
            await f.Spool.SavePayloadAsync(f.Lease, f.Prepared, NoticeLeaseNow); await f.Spool.StartAttemptAsync(f.Lease, "UNKNOWN", NoticeLeaseNow);
            if (firstByte) await f.Spool.MarkFirstByteAsync(f.Lease, "UNKNOWN", NoticeLeaseNow);
            await f.Spool.CompleteAttemptAsync(f.Lease, "UNKNOWN", NoticeDispatchResult(f.Lease, PrintDispatchOutcome.Unknown, firstByte), NoticeLeaseNow);
            Assert.Null(await f.Spool.ClaimNextAsync(f.Lease.PrinterId, "RESTART", NoticeLeaseNow.AddDays(1), NoticeLeaseDuration));
            Assert.Equal("Unknown", await db.ScalarAsync<string>("SELECT status FROM transfer_notice_outbox WHERE target_station_id IS NULL;"));
        }
    }
}

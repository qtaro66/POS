using Microsoft.Data.Sqlite;

namespace Pos.Branch.Infrastructure.Sqlite.Tests;

public sealed partial class SqliteTableSessionCommandStoreTests
{
    private static readonly DateTimeOffset NoticeLeaseNow = DateTimeOffset.Parse("2026-12-05T00:00:00Z");
    private static readonly TimeSpan NoticeLeaseDuration = TimeSpan.FromMinutes(1);

    [Fact]
    public async Task Notice_lease_migration_from_42_is_additive_idempotent_and_readiness_requires_the_table()
    {
        await using var db = new TemporaryDatabase(); var store = await PrepareNoticeFixture(db);
        var before = await db.ScalarAsync<string>("SELECT group_concat(content_sha256) FROM transfer_notice_outbox;");
        await db.ExecuteAsync("DROP TABLE transfer_notice_leases; PRAGMA user_version=42;");
        Assert.False(SqliteBranchOrderingReadinessProbe.IsReady(db.Path));
        await store.InitializeAsync(); await store.InitializeAsync();
        Assert.Equal(47L, await db.ScalarAsync<long>("PRAGMA user_version;"));
        Assert.True(SqliteBranchOrderingReadinessProbe.IsReady(db.Path));
        Assert.Equal(before, await db.ScalarAsync<string>("SELECT group_concat(content_sha256) FROM transfer_notice_outbox;"));
        Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_leases;"));
        Assert.Equal(1L, await db.CountAsync("print_jobs"));
        await AssertPreparationDidNotWrite(db, store);
    }

    [Fact]
    public async Task Notice_lease_missing_database_invalid_arguments_and_cancellation_never_create_storage()
    {
        await using var db = new TemporaryDatabase(); var leases = new SqliteTransferNoticeLeaseStore(db.Path);
        await Assert.ThrowsAsync<ArgumentException>(() => leases.ClaimNextAsync(" PRINTER", "WORKER", NoticeLeaseNow, NoticeLeaseDuration));
        await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => leases.ClaimNextAsync("PRINTER", "WORKER", NoticeLeaseNow, TimeSpan.Zero));
        await Assert.ThrowsAsync<SqliteException>(() => leases.ClaimNextAsync("PRINTER", "WORKER", NoticeLeaseNow, NoticeLeaseDuration));
        using var cancel = new CancellationTokenSource(); cancel.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => leases.RecoverExpiredAsync(NoticeLeaseNow, cancel.Token));
        Assert.False(File.Exists(db.Path));
    }

    [Fact]
    public async Task Notice_lease_is_exclusive_per_printer_and_independent_across_printers()
    {
        await using var db = new TemporaryDatabase(); var store = await PrepareNoticeFixture(db); await SeedNoticePrinters(db);
        var leases = new SqliteTransferNoticeLeaseStore(db.Path);
        var first = await leases.ClaimNextAsync("PRINTER-Cashier", "WORKER", NoticeLeaseNow, NoticeLeaseDuration);
        Assert.NotNull(first); Assert.Equal("Cashier", first.StationId); Assert.Equal("BRANCH-01", first.BranchId);
        Assert.Equal(await NoticeCashierId(db), first.PrintJobId);
        Assert.Null(await leases.ClaimNextAsync("PRINTER-Cashier", "OTHER", NoticeLeaseNow, NoticeLeaseDuration));
        Assert.NotNull(await leases.ClaimNextAsync("PRINTER-KITCHEN-HOT", "OTHER", NoticeLeaseNow, NoticeLeaseDuration));
        Assert.Equal(2L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_leases;"));
        await AssertPreparationDidNotWrite(db, store);
    }

    [Theory]
    [InlineData("worker")]
    [InlineData("nonce")]
    [InlineData("printer")]
    [InlineData("branch")]
    [InlineData("station")]
    [InlineData("expiry")]
    public async Task Notice_lease_owner_nonce_scope_and_expiry_are_fenced(string changed)
    {
        await using var db = new TemporaryDatabase(); await PrepareNoticeFixture(db); await SeedNoticePrinters(db);
        var leases = new SqliteTransferNoticeLeaseStore(db.Path);
        var lease = (await leases.ClaimNextAsync("PRINTER-Cashier", "WORKER", NoticeLeaseNow, NoticeLeaseDuration))!;
        var wrong = changed switch
        {
            "worker" => lease with { WorkerId = "OTHER" },
            "nonce" => lease with { LeaseId = new string('0', 32) },
            "printer" => lease with { PrinterId = "PRINTER-KITCHEN-HOT" },
            "branch" => lease with { BranchId = "OTHER" },
            "station" => lease with { StationId = "OTHER" },
            _ => lease with { ExpiresAt = lease.ExpiresAt.AddSeconds(-1) }
        };
        Assert.Null(await leases.RenewAsync(wrong, NoticeLeaseNow.AddSeconds(10), TimeSpan.FromMinutes(2)));
        Assert.False(await leases.ReleaseAsync(wrong, NoticeLeaseNow.AddSeconds(10)));
        Assert.True(await leases.ReleaseAsync(lease, NoticeLeaseNow.AddSeconds(10)));
    }

    [Fact]
    public async Task Notice_lease_renewal_and_expiry_recovery_survive_restart_without_reusing_old_token()
    {
        await using var db = new TemporaryDatabase(); var store = await PrepareNoticeFixture(db); await SeedNoticePrinters(db);
        var firstStore = new SqliteTransferNoticeLeaseStore(db.Path);
        var first = (await firstStore.ClaimNextAsync("PRINTER-Cashier", "WORKER", NoticeLeaseNow, NoticeLeaseDuration))!;
        var reopened = new SqliteTransferNoticeLeaseStore(db.Path);
        var renewed = await reopened.RenewAsync(first, NoticeLeaseNow.AddSeconds(30), TimeSpan.FromMinutes(2));
        Assert.NotNull(renewed); Assert.Equal(first.LeaseId, renewed.LeaseId);
        Assert.False(await reopened.ReleaseAsync(first, NoticeLeaseNow.AddSeconds(31)));
        Assert.Equal(0, await reopened.RecoverExpiredAsync(first.ExpiresAt));
        Assert.Equal(1, await reopened.RecoverExpiredAsync(renewed.ExpiresAt));
        Assert.Null(await reopened.RenewAsync(renewed, renewed.ExpiresAt, TimeSpan.FromMinutes(3)));
        var next = (await reopened.ClaimNextAsync("PRINTER-Cashier", "WORKER", renewed.ExpiresAt, NoticeLeaseDuration))!;
        Assert.Equal(first.PrintJobId, next.PrintJobId); Assert.NotEqual(first.LeaseId, next.LeaseId);
        Assert.False(await reopened.ReleaseAsync(renewed, next.ExpiresAt.AddSeconds(-1)));
        await AssertPreparationDidNotWrite(db, store);
    }

    [Theory]
    [InlineData("Dispatching")]
    [InlineData("Unknown")]
    [InlineData("Failed")]
    [InlineData("PrintDispatched")]
    [InlineData("Completed")]
    public async Task Notice_lease_never_claims_releases_or_recovers_nonqueued_job_as_safe_before_send(string state)
    {
        await using var db = new TemporaryDatabase(); await PrepareNoticeFixture(db); await SeedNoticePrinters(db);
        var leases = new SqliteTransferNoticeLeaseStore(db.Path);
        var lease = (await leases.ClaimNextAsync("PRINTER-Cashier", "WORKER", NoticeLeaseNow, NoticeLeaseDuration))!;
        await db.ExecuteAsync($"UPDATE transfer_notice_outbox SET status='{state}';");
        Assert.False(await leases.ReleaseAsync(lease, NoticeLeaseNow.AddSeconds(1)));
        Assert.Null(await leases.RenewAsync(lease, NoticeLeaseNow.AddSeconds(1), TimeSpan.FromMinutes(2)));
        Assert.Equal(0, await leases.RecoverExpiredAsync(lease.ExpiresAt));
        Assert.Null(await leases.ClaimNextAsync("PRINTER-Cashier", "OTHER", lease.ExpiresAt, NoticeLeaseDuration));
        Assert.Equal(state, await db.ScalarAsync<string>("SELECT status FROM transfer_notice_outbox LIMIT 1;"));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Notice_lease_and_existing_production_queue_exclude_each_other_in_both_directions(bool noticeFirst)
    {
        await using var db = new TemporaryDatabase(); await PrepareNoticeFixture(db); await SeedNoticePrinters(db);
        var notices = new SqliteTransferNoticeLeaseStore(db.Path); var generic = new SqlitePrintDispatchStore(db.Path);
        if (noticeFirst)
        {
            var lease = (await notices.ClaimNextAsync("PRINTER-KITCHEN-HOT", "NOTICE", NoticeLeaseNow, NoticeLeaseDuration))!;
            Assert.Null(await generic.ClaimNextAsync("PRINTER-KITCHEN-HOT", "PRODUCTION", NoticeLeaseNow, NoticeLeaseDuration));
            Assert.NotNull(await generic.ClaimNextAsync("PRINTER-KITCHEN-HOT", "PRODUCTION", lease.ExpiresAt, NoticeLeaseDuration));
            Assert.False(await notices.ReleaseAsync(lease, lease.ExpiresAt));
        }
        else
        {
            var lease = (await generic.ClaimNextAsync("PRINTER-KITCHEN-HOT", "PRODUCTION", NoticeLeaseNow, NoticeLeaseDuration))!;
            Assert.Null(await notices.ClaimNextAsync("PRINTER-KITCHEN-HOT", "NOTICE", NoticeLeaseNow, NoticeLeaseDuration));
            // The notice queue never guesses whether an expired generic lease has sent bytes.
            Assert.Null(await notices.ClaimNextAsync("PRINTER-KITCHEN-HOT", "NOTICE", lease.LeaseExpiresAt, NoticeLeaseDuration));
            await generic.RecoverExpiredLeasesAsync(lease.LeaseExpiresAt);
            Assert.NotNull(await notices.ClaimNextAsync("PRINTER-KITCHEN-HOT", "NOTICE", lease.LeaseExpiresAt, NoticeLeaseDuration));
        }
        Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM print_attempts;"));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Notice_lease_racing_claims_produce_exactly_one_printer_owner(bool includeProduction)
    {
        await using var db = new TemporaryDatabase(); await PrepareNoticeFixture(db); await SeedNoticePrinters(db);
        var barrier = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var notice = Task.Run(async () => { await barrier.Task; return await new SqliteTransferNoticeLeaseStore(db.Path).ClaimNextAsync("PRINTER-KITCHEN-HOT", "NOTICE", NoticeLeaseNow, NoticeLeaseDuration); });
        var competitor = Task.Run(async () =>
        {
            await barrier.Task;
            if (includeProduction) return await new SqlitePrintDispatchStore(db.Path).ClaimNextAsync("PRINTER-KITCHEN-HOT", "PRODUCTION", NoticeLeaseNow, NoticeLeaseDuration) is not null;
            return await new SqliteTransferNoticeLeaseStore(db.Path).ClaimNextAsync("PRINTER-KITCHEN-HOT", "OTHER", NoticeLeaseNow, NoticeLeaseDuration) is not null;
        });
        barrier.SetResult(); await Task.WhenAll(notice, competitor);
        var noticeResult = await notice;
        var competitorResult = await competitor;
        Assert.Equal(1, (noticeResult is null ? 0 : 1) + (competitorResult ? 1 : 0));
        Assert.Equal(1L, await db.ScalarAsync<long>("SELECT (SELECT COUNT(*) FROM transfer_notice_leases WHERE printer_id='PRINTER-KITCHEN-HOT')+(SELECT COUNT(*) FROM print_jobs WHERE assigned_printer_id='PRINTER-KITCHEN-HOT' AND lease_owner IS NOT NULL);"));
    }

    [Fact]
    public async Task Notice_lease_order_is_stable_and_inactive_foreign_or_missing_printers_are_not_claimed()
    {
        await using var db = new TemporaryDatabase(); var store = await PrepareNoticeFixture(db); await SeedNoticePrinters(db);
        await Service(store).ChangeTableAsync(Move("MOVE-2", destination: "A04", version: 2));
        var expected = await db.ScalarAsync<string>("SELECT print_job_id FROM transfer_notice_outbox WHERE target_station_id IS NULL ORDER BY created_at,print_job_id LIMIT 1;");
        var leases = new SqliteTransferNoticeLeaseStore(db.Path);
        Assert.Null(await leases.ClaimNextAsync("MISSING", "WORKER", NoticeLeaseNow, NoticeLeaseDuration));
        await db.ExecuteAsync("UPDATE printer_profiles SET is_active=0 WHERE production_station_id='Cashier';");
        Assert.Null(await leases.ClaimNextAsync("PRINTER-Cashier", "WORKER", NoticeLeaseNow, NoticeLeaseDuration));
        await db.ExecuteAsync("UPDATE printer_profiles SET is_active=1,branch_id='OTHER' WHERE production_station_id='Cashier';");
        Assert.Null(await leases.ClaimNextAsync("PRINTER-Cashier", "WORKER", NoticeLeaseNow, NoticeLeaseDuration));
        await db.ExecuteAsync("UPDATE printer_profiles SET branch_id='BRANCH-01' WHERE production_station_id='Cashier';");
        var lease = await leases.ClaimNextAsync("PRINTER-Cashier", "WORKER", NoticeLeaseNow, NoticeLeaseDuration);
        Assert.NotNull(lease); Assert.Equal(expected, lease.PrintJobId);
    }
}

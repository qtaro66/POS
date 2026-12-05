using Microsoft.Data.Sqlite;
using Pos.Printing.Abstractions;

namespace Pos.Branch.Infrastructure.Sqlite.Tests;

public sealed partial class SqliteTableSessionCommandStoreTests
{
    private static readonly TimeSpan NoticeWorkerWait = TimeSpan.FromSeconds(30);
    private static async Task SetupNoticeWorker(TemporaryDatabase db)
    { await PrepareNoticeFixture(db); await SeedNoticePrinters(db); await db.ExecuteAsync("UPDATE printer_profiles SET maximum_automatic_retries_before_send=2;"); }

    private static PersistedTransferNoticeWorker NoticeWorker(TemporaryDatabase db, NoticeWorkerAdapter adapter,
        NoticeWorkerTime time, IPrintPayloadRenderer? renderer = null, PrinterCondition condition = PrinterCondition.Ready,
        IPrinterConfigurationProvider? dispatcherProfiles = null, NoticeWorkerDelay? delay = null, IPrintDispatcher? dispatcher = null,
        Func<string>? attempt = null) => new(new(db.Path),
            new(new(db.Path), new SqlitePrinterConfigurationProvider(db.Path), renderer ?? new NoticePreparationRenderer()),
            dispatcher ?? new SafePrintDispatcher(dispatcherProfiles ?? new SqlitePrinterConfigurationProvider(db.Path), new NoticeWorkerProbe(condition), [adapter]),
            time, attempt ?? (() => "WORKER-ATTEMPT"), delay is null ? null : delay.WaitAsync);

    [Fact]
    public async Task Notice_worker_persists_before_transport_and_journals_first_byte_before_fake_send()
    {
        await using var db = new TemporaryDatabase(); await SetupNoticeWorker(db);
        var adapter = new NoticeWorkerAdapter
        {
            Before = async () =>
            {
                Assert.Equal(1L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_payloads;"));
                Assert.Equal("Connecting", await db.ScalarAsync<string>("SELECT status FROM transfer_notice_attempts;"));
                Assert.Equal(1L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_leases;"));
                Assert.Null(await new SqlitePrintDispatchStore(db.Path).ClaimNextAsync("PRINTER-KITCHEN-HOT", "COMPETITOR", NoticeLeaseNow, NoticeLeaseDuration));
                Assert.Null(await new SqliteTransferNoticeLeaseStore(db.Path).ClaimNextAsync("PRINTER-KITCHEN-HOT", "COMPETITOR", NoticeLeaseNow, NoticeLeaseDuration));
            },
            After = async () =>
            {
                Assert.Equal("Dispatching", await db.ScalarAsync<string>("SELECT status FROM transfer_notice_attempts;"));
                Assert.Equal(1L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_attempts WHERE first_byte_at IS NOT NULL;"));
            }
        };
        var time = new NoticeWorkerTime(NoticeLeaseNow);
        var result = await NoticeWorker(db, adapter, time).ProcessNextAsync("PRINTER-KITCHEN-HOT", "WORKER", NoticeLeaseDuration);
        Assert.Equal(PrintSpoolCycleOutcome.PrintDispatched, result.Outcome); Assert.Equal("WORKER-ATTEMPT", result.PrintAttemptId);
        Assert.Equal(1, adapter.Calls); Assert.Equal(1, adapter.BytesStarted);
        Assert.Equal("PrintDispatched", await db.ScalarAsync<string>("SELECT status FROM transfer_notice_attempts;"));
        Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_leases;"));
        Assert.Equal(PrintSpoolCycleOutcome.NoWork, (await NoticeWorker(db, adapter, time).ProcessNextAsync("PRINTER-KITCHEN-HOT", "WORKER", NoticeLeaseDuration)).Outcome);
        Assert.Equal(1, adapter.Calls); Assert.Equal("A05", await db.ScalarAsync<string>("SELECT table_id FROM table_sessions;"));
    }

    [Theory]
    [InlineData(PrinterCondition.Offline)]
    [InlineData(PrinterCondition.PaperOut)]
    [InlineData(PrinterCondition.CoverOpen)]
    public async Task Notice_worker_blocked_preflight_retains_spool_and_reuses_exact_bytes_without_rerender(PrinterCondition condition)
    {
        await using var db = new TemporaryDatabase(); await SetupNoticeWorker(db);
        var adapter = new NoticeWorkerAdapter(); var time = new NoticeWorkerTime(NoticeLeaseNow); var renderer = new NoticePreparationRenderer();
        var blocked = await NoticeWorker(db, adapter, time, renderer, condition).ProcessNextAsync("PRINTER-Cashier", "WORKER", NoticeLeaseDuration);
        Assert.Equal(PrintSpoolCycleOutcome.Blocked, blocked.Outcome); Assert.Equal(0, adapter.Calls); Assert.Equal(1, renderer.Calls);
        Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_attempts;"));
        var hash = await db.ScalarAsync<string>("SELECT payload_sha256 FROM transfer_notice_payloads;");
        await db.ExecuteAsync("UPDATE order_lines SET comment='LATER'; UPDATE master_data_sellable_items SET production_station_id='LATER';");
        var forbidden = new NoticePreparationRenderer { Failure = "renderer-failure" };
        Assert.Equal(PrintSpoolCycleOutcome.PrintDispatched, (await NoticeWorker(db, adapter, time, forbidden).ProcessNextAsync("PRINTER-Cashier", "OTHER", NoticeLeaseDuration)).Outcome);
        Assert.Equal(0, forbidden.Calls); Assert.Equal(hash, adapter.PayloadHash);
    }

    [Theory]
    [InlineData("before", PrintSpoolCycleOutcome.Failed, "Failed", 1)]
    [InlineData("after", PrintSpoolCycleOutcome.Unknown, "Unknown", 0)]
    [InlineData("unobserved", PrintSpoolCycleOutcome.Unknown, "Unknown", 0)]
    public async Task Notice_worker_failure_uses_durable_first_byte_rules_and_does_not_retry(string fault, PrintSpoolCycleOutcome outcome, string state, long retry)
    {
        await using var db = new TemporaryDatabase(); await SetupNoticeWorker(db);
        var adapter = new NoticeWorkerAdapter { Fault = fault }; var time = new NoticeWorkerTime(NoticeLeaseNow);
        var result = await NoticeWorker(db, adapter, time).ProcessNextAsync("PRINTER-Cashier", "WORKER", NoticeLeaseDuration);
        Assert.Equal(outcome, result.Outcome); Assert.Equal(state, await db.ScalarAsync<string>("SELECT status FROM transfer_notice_attempts;"));
        Assert.Equal(retry, await db.ScalarAsync<long>("SELECT automatic_retry_allowed FROM transfer_notice_attempts;"));
        Assert.Equal(PrintSpoolCycleOutcome.NoWork, (await NoticeWorker(db, adapter, time).ProcessNextAsync("PRINTER-Cashier", "OTHER", NoticeLeaseDuration)).Outcome);
        Assert.Equal(1, adapter.Calls);
    }

    [Fact]
    public async Task Notice_worker_reports_normalized_unknown_when_dispatcher_result_contradicts_recorded_sending()
    {
        await using var db = new TemporaryDatabase(); await SetupNoticeWorker(db);
        var adapter = new NoticeWorkerAdapter(); var time = new NoticeWorkerTime(NoticeLeaseNow);
        var real = new SafePrintDispatcher(new SqlitePrinterConfigurationProvider(db.Path), new NoticeWorkerProbe(PrinterCondition.Ready), [adapter]);
        var changed = new NoticeWorkerDispatcher(async (request, lifecycle, token) =>
            (await real.DispatchAsync(request, lifecycle, token)) with { Outcome = PrintDispatchOutcome.Failed, AttemptStarted = false, AutomaticRetryAllowed = true });
        var result = await NoticeWorker(db, adapter, time, dispatcher: changed).ProcessNextAsync("PRINTER-Cashier", "WORKER", NoticeLeaseDuration);
        Assert.Equal(PrintSpoolCycleOutcome.Unknown, result.Outcome);
        Assert.Equal("Unknown", await db.ScalarAsync<string>("SELECT status FROM transfer_notice_attempts;"));
        Assert.Equal(0L, await db.ScalarAsync<long>("SELECT automatic_retry_allowed FROM transfer_notice_attempts;"));
    }

    [Fact]
    public async Task Notice_worker_corrupt_source_blocks_before_dispatch_and_releases_pre_attempt_ownership()
    {
        await using var db = new TemporaryDatabase(); await SetupNoticeWorker(db);
        await db.ExecuteAsync("DROP TRIGGER transfer_notice_snapshot_no_update; UPDATE transfer_notice_outbox SET content_sha256=printf('%064d',0);");
        var adapter = new NoticeWorkerAdapter(); var renderer = new NoticePreparationRenderer();
        var result = await NoticeWorker(db, adapter, new(NoticeLeaseNow), renderer).ProcessNextAsync("PRINTER-Cashier", "WORKER", NoticeLeaseDuration);
        Assert.Equal(PrintSpoolCycleOutcome.Blocked, result.Outcome); Assert.Equal(0, adapter.Calls); Assert.Equal(0, renderer.Calls);
        Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_leases;"));
        Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_attempts;"));
    }

    [Fact]
    public async Task Notice_worker_changed_dispatcher_profile_is_rejected_before_adapter_or_attempt()
    {
        await using var db = new TemporaryDatabase(); await SetupNoticeWorker(db);
        var changed = new NoticePreparationPrinters(async (branch, station, token) =>
        {
            await db.ExecuteAsync("UPDATE printer_profiles SET printable_width_dots=512 WHERE production_station_id='Cashier';");
            return await new SqlitePrinterConfigurationProvider(db.Path).FindActivePrinterAsync(branch, station, token);
        });
        var adapter = new NoticeWorkerAdapter();
        await Assert.ThrowsAsync<InvalidDataException>(() => NoticeWorker(db, adapter, new(NoticeLeaseNow), dispatcherProfiles: changed)
            .ProcessNextAsync("PRINTER-Cashier", "WORKER", NoticeLeaseDuration));
        Assert.Equal(0, adapter.Calls); Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_attempts;"));
        Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_leases;"));
    }

    [Fact]
    public async Task Notice_worker_profile_change_at_first_byte_never_authorizes_fake_bytes_and_is_conservatively_unknown()
    {
        await using var db = new TemporaryDatabase(); await SetupNoticeWorker(db);
        var adapter = new NoticeWorkerAdapter { Before = () => db.ExecuteAsync("UPDATE printer_profiles SET printable_width_dots=512 WHERE production_station_id='Cashier';") };
        var result = await NoticeWorker(db, adapter, new(NoticeLeaseNow)).ProcessNextAsync("PRINTER-Cashier", "WORKER", NoticeLeaseDuration);
        Assert.Equal(PrintSpoolCycleOutcome.Unknown, result.Outcome); Assert.Equal(0, adapter.BytesStarted);
        Assert.Equal("Unknown", await db.ScalarAsync<string>("SELECT status FROM transfer_notice_attempts;"));
    }

    [Fact]
    public async Task Notice_worker_completion_fault_preserves_dispatching_until_restart_recovery()
    {
        await using var db = new TemporaryDatabase(); await SetupNoticeWorker(db);
        var adapter = new NoticeWorkerAdapter { After = () => db.ExecuteAsync("CREATE TRIGGER fail_worker_complete BEFORE UPDATE ON transfer_notice_outbox WHEN NEW.status='PrintDispatched' BEGIN SELECT RAISE(ABORT,'Test fault'); END;") };
        await Assert.ThrowsAsync<SqliteException>(() => NoticeWorker(db, adapter, new(NoticeLeaseNow)).ProcessNextAsync("PRINTER-Cashier", "WORKER", NoticeLeaseDuration));
        Assert.Equal("Dispatching", await db.ScalarAsync<string>("SELECT status FROM transfer_notice_attempts;"));
        Assert.Equal(1, await new SqliteTransferNoticeLeaseStore(db.Path).RecoverExpiredAsync(NoticeLeaseNow + NoticeLeaseDuration));
        Assert.Equal("Unknown", await db.ScalarAsync<string>("SELECT status FROM transfer_notice_attempts;")); Assert.Equal(1, adapter.Calls);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Notice_worker_heartbeat_renews_during_render_or_send_and_callbacks_use_latest_token(bool sending)
    {
        await using var db = new TemporaryDatabase(); await SetupNoticeWorker(db);
        var time = new NoticeWorkerTime(NoticeLeaseNow); var delay = new NoticeWorkerDelay();
        var renderer = new NoticeWorkerBlockingRenderer(); var adapter = new NoticeWorkerAdapter { Block = sending };
        var worker = NoticeWorker(db, adapter, time, sending ? null : renderer, delay: delay);
        var cycle = worker.ProcessNextAsync("PRINTER-Cashier", "WORKER", TimeSpan.FromSeconds(30));
        try
        {
            await (sending ? adapter.Blocked.Task : renderer.Entered.Task).WaitAsync(NoticeWorkerWait);
            await delay.First.Task.WaitAsync(NoticeWorkerWait); time.Advance(TimeSpan.FromSeconds(10)); delay.Release.TrySetResult();
            await delay.Second.Task.WaitAsync(NoticeWorkerWait);
            Assert.Equal("2026-12-05T00:00:40.0000000+00:00", await db.ScalarAsync<string>("SELECT lease_expires_at FROM transfer_notice_leases;"));
            renderer.Release.TrySetResult(); adapter.Release.TrySetResult();
            Assert.Equal(PrintSpoolCycleOutcome.PrintDispatched, (await cycle.WaitAsync(NoticeWorkerWait)).Outcome);
        }
        finally { renderer.Release.TrySetResult(); adapter.Release.TrySetResult(); await cycle.WaitAsync(NoticeWorkerWait); }
        Assert.Equal(1, adapter.Calls); Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_leases;"));
    }

    [Fact]
    public async Task Notice_worker_lost_lease_cancels_send_and_defers_first_byte_uncertainty_to_recovery()
    {
        await using var db = new TemporaryDatabase(); await SetupNoticeWorker(db);
        var time = new NoticeWorkerTime(NoticeLeaseNow); var delay = new NoticeWorkerDelay(); var adapter = new NoticeWorkerAdapter { Block = true };
        var cycle = NoticeWorker(db, adapter, time, delay: delay).ProcessNextAsync("PRINTER-Cashier", "WORKER", TimeSpan.FromSeconds(30));
        await adapter.Blocked.Task.WaitAsync(NoticeWorkerWait); await delay.First.Task.WaitAsync(NoticeWorkerWait);
        await db.ExecuteAsync("UPDATE transfer_notice_leases SET lease_expires_at='2026-12-05T00:00:20.0000000+00:00';");
        time.Advance(TimeSpan.FromSeconds(10)); delay.Release.TrySetResult();
        await Assert.ThrowsAsync<InvalidOperationException>(() => cycle.WaitAsync(NoticeWorkerWait));
        Assert.Equal("Dispatching", await db.ScalarAsync<string>("SELECT status FROM transfer_notice_attempts;"));
        Assert.Equal(1, await new SqliteTransferNoticeLeaseStore(db.Path).RecoverExpiredAsync(NoticeLeaseNow.AddSeconds(30)));
        Assert.Equal("Unknown", await db.ScalarAsync<string>("SELECT status FROM transfer_notice_attempts;")); Assert.Equal(1, adapter.Calls);
    }

    [Fact]
    public async Task Notice_worker_cancel_during_preparation_releases_without_attempt_or_transport()
    {
        await using var db = new TemporaryDatabase(); await SetupNoticeWorker(db);
        using var cancel = new CancellationTokenSource(); var renderer = new NoticeWorkerBlockingRenderer(); var adapter = new NoticeWorkerAdapter();
        var cycle = NoticeWorker(db, adapter, new(NoticeLeaseNow), renderer).ProcessNextAsync("PRINTER-Cashier", "WORKER", NoticeLeaseDuration, cancel.Token);
        await renderer.Entered.Task.WaitAsync(NoticeWorkerWait); await cancel.CancelAsync();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => cycle.WaitAsync(NoticeWorkerWait));
        Assert.Equal(0, adapter.Calls); Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_attempts;"));
        Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_leases;"));
    }

    [Theory]
    [InlineData("")]
    [InlineData(" bad ")]
    public async Task Notice_worker_invalid_attempt_factory_never_reaches_transport(string id)
    {
        await using var db = new TemporaryDatabase(); await SetupNoticeWorker(db); var adapter = new NoticeWorkerAdapter();
        await Assert.ThrowsAsync<InvalidOperationException>(() => NoticeWorker(db, adapter, new(NoticeLeaseNow), attempt: () => id).ProcessNextAsync("PRINTER-Cashier", "WORKER", NoticeLeaseDuration));
        Assert.Equal(0, adapter.Calls); Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_leases;"));
    }

    [Fact]
    public async Task Notice_worker_heartbeat_between_connecting_and_first_byte_uses_renewed_token()
    {
        await using var db = new TemporaryDatabase(); await SetupNoticeWorker(db);
        var time = new NoticeWorkerTime(NoticeLeaseNow); var delay = new NoticeWorkerDelay();
        var adapter = new NoticeWorkerAdapter
        {
            Before = async () =>
        {
            await delay.First.Task.WaitAsync(NoticeWorkerWait); time.Advance(TimeSpan.FromSeconds(10)); delay.Release.TrySetResult();
            await delay.Second.Task.WaitAsync(NoticeWorkerWait);
            Assert.Equal("Connecting", await db.ScalarAsync<string>("SELECT status FROM transfer_notice_attempts;"));
        }
        };
        var result = await NoticeWorker(db, adapter, time, delay: delay).ProcessNextAsync("PRINTER-Cashier", "WORKER", TimeSpan.FromSeconds(30)).WaitAsync(NoticeWorkerWait);
        Assert.Equal(PrintSpoolCycleOutcome.PrintDispatched, result.Outcome); Assert.Equal(1, adapter.BytesStarted);
    }

    [Fact]
    public async Task Notice_worker_lost_lease_during_render_cancels_before_attempt_and_recovery_releases_only_unsent_work()
    {
        await using var db = new TemporaryDatabase(); await SetupNoticeWorker(db);
        var time = new NoticeWorkerTime(NoticeLeaseNow); var delay = new NoticeWorkerDelay(); var renderer = new NoticeWorkerBlockingRenderer(); var adapter = new NoticeWorkerAdapter();
        var cycle = NoticeWorker(db, adapter, time, renderer, delay: delay).ProcessNextAsync("PRINTER-Cashier", "WORKER", TimeSpan.FromSeconds(30));
        await renderer.Entered.Task.WaitAsync(NoticeWorkerWait); await delay.First.Task.WaitAsync(NoticeWorkerWait);
        await db.ExecuteAsync("UPDATE transfer_notice_leases SET lease_expires_at='2026-12-05T00:00:20.0000000+00:00';");
        time.Advance(TimeSpan.FromSeconds(10)); delay.Release.TrySetResult();
        await Assert.ThrowsAsync<InvalidOperationException>(() => cycle.WaitAsync(NoticeWorkerWait));
        Assert.Equal(0, adapter.Calls); Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_attempts;"));
        Assert.Equal(1, await new SqliteTransferNoticeLeaseStore(db.Path).RecoverExpiredAsync(NoticeLeaseNow.AddSeconds(30)));
    }

    [Fact]
    public async Task Notice_worker_cancel_after_first_byte_preserves_evidence_until_recovery_marks_unknown()
    {
        await using var db = new TemporaryDatabase(); await SetupNoticeWorker(db);
        using var cancel = new CancellationTokenSource(); var adapter = new NoticeWorkerAdapter { Block = true };
        var cycle = NoticeWorker(db, adapter, new(NoticeLeaseNow)).ProcessNextAsync("PRINTER-Cashier", "WORKER", NoticeLeaseDuration, cancel.Token);
        await adapter.Blocked.Task.WaitAsync(NoticeWorkerWait); await cancel.CancelAsync();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => cycle.WaitAsync(NoticeWorkerWait));
        Assert.Equal("Dispatching", await db.ScalarAsync<string>("SELECT status FROM transfer_notice_attempts;"));
        await new SqliteTransferNoticeLeaseStore(db.Path).RecoverExpiredAsync(NoticeLeaseNow + NoticeLeaseDuration);
        Assert.Equal("Unknown", await db.ScalarAsync<string>("SELECT status FROM transfer_notice_attempts;"));
    }

    [Fact]
    public async Task Notice_worker_invalid_blocked_result_after_journaling_cannot_discard_send_evidence()
    {
        await using var db = new TemporaryDatabase(); await SetupNoticeWorker(db);
        var adapter = new NoticeWorkerAdapter(); var time = new NoticeWorkerTime(NoticeLeaseNow);
        var real = new SafePrintDispatcher(new SqlitePrinterConfigurationProvider(db.Path), new NoticeWorkerProbe(PrinterCondition.Ready), [adapter]);
        var changed = new NoticeWorkerDispatcher(async (request, lifecycle, token) => (await real.DispatchAsync(request, lifecycle, token)) with { Outcome = PrintDispatchOutcome.Blocked });
        await Assert.ThrowsAsync<InvalidOperationException>(() => NoticeWorker(db, adapter, time, dispatcher: changed).ProcessNextAsync("PRINTER-Cashier", "WORKER", NoticeLeaseDuration));
        Assert.Equal("Dispatching", await db.ScalarAsync<string>("SELECT status FROM transfer_notice_attempts;"));
        Assert.Equal(1L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_leases;"));
        await new SqliteTransferNoticeLeaseStore(db.Path).RecoverExpiredAsync(NoticeLeaseNow + NoticeLeaseDuration);
        Assert.Equal("Unknown", await db.ScalarAsync<string>("SELECT status FROM transfer_notice_attempts;"));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Notice_worker_failed_render_or_corrupt_spool_never_rerenders_or_sends_corrupt_work(bool cached)
    {
        await using var db = new TemporaryDatabase();
        if (cached)
        {
            var f = await NoticeSpoolFixture(db); await f.Spool.SavePayloadAsync(f.Lease, f.Prepared, NoticeLeaseNow); await f.Spool.ReleaseAsync(f.Lease, NoticeLeaseNow);
            await db.ExecuteAsync("DROP TRIGGER transfer_notice_payload_no_update; UPDATE transfer_notice_payloads SET payload_bytes=X'01';");
        }
        else await SetupNoticeWorker(db);
        var renderer = new NoticePreparationRenderer { Failure = "renderer-failure" }; var adapter = new NoticeWorkerAdapter();
        var result = await NoticeWorker(db, adapter, new(NoticeLeaseNow), renderer).ProcessNextAsync("PRINTER-Cashier", "WORKER", NoticeLeaseDuration);
        Assert.Equal(PrintSpoolCycleOutcome.Blocked, result.Outcome); Assert.Equal("PayloadPreparationFailed:InvalidDataException", result.Detail);
        Assert.Equal(cached ? 0 : 1, renderer.Calls); Assert.Equal(0, adapter.Calls);
        Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_leases;"));
    }

    private sealed class NoticeWorkerTime(DateTimeOffset now) : TimeProvider
    {
        private long _ticks = now.UtcTicks;
        public override DateTimeOffset GetUtcNow() => new(Interlocked.Read(ref _ticks), TimeSpan.Zero);
        public void Advance(TimeSpan duration) => Interlocked.Add(ref _ticks, duration.Ticks);
    }
    private sealed class NoticeWorkerDelay
    {
        public TaskCompletionSource First { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Second { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Release { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        private int _calls;
        public async Task WaitAsync(TimeSpan duration, CancellationToken token)
        {
            if (Interlocked.Increment(ref _calls) == 1) { First.TrySetResult(); await Release.Task.WaitAsync(token); }
            else { Second.TrySetResult(); await Task.Delay(Timeout.InfiniteTimeSpan, token); }
        }
    }
    private sealed class NoticeWorkerBlockingRenderer : IPrintPayloadRenderer
    {
        public TaskCompletionSource Entered { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Release { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public async Task<RenderedPrintPayload> RenderAsync(PrintRenderRequest request, CancellationToken token)
        { Entered.TrySetResult(); await Release.Task.WaitAsync(token); return new(request.Document.DocumentId, new byte[] { 27, 64, 10 }); }
    }
    private sealed class NoticeWorkerProbe(PrinterCondition condition) : IPrinterConditionProbe
    { public Task<PrinterCondition> GetConditionAsync(PrinterProfile profile, CancellationToken token) => Task.FromResult(condition); }
    private sealed class NoticeWorkerDispatcher(Func<PrintDispatchRequest, IPrintDispatchLifecycle?, CancellationToken, Task<PrintDispatchResult>> dispatch) : IPrintDispatcher
    { public Task<PrintDispatchResult> DispatchAsync(PrintDispatchRequest request, IPrintDispatchLifecycle? lifecycle = null, CancellationToken cancellationToken = default) => dispatch(request, lifecycle, cancellationToken); }
    private sealed class NoticeWorkerAdapter : IPrintTransportAdapter
    {
        public PrinterProtocol Protocol => PrinterProtocol.RawTcpEscPos;
        public int Calls { get; private set; }
        public int BytesStarted { get; private set; }
        public string? PayloadHash { get; private set; }
        public string? Fault { get; init; }
        public Func<Task>? Before { get; init; }
        public Func<Task>? After { get; init; }
        public bool Block { get; init; }
        public TaskCompletionSource Blocked { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Release { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public async Task SendAsync(PrinterProfile profile, RenderedPrintPayload payload, IPrintSendObserver observer, CancellationToken token)
        {
            Calls++; PayloadHash = payload.Sha256; if (Before is not null) await Before();
            if (Fault == "before") throw new IOException("Synthetic before-byte failure");
            if (Fault == "unobserved") return;
            await observer.OnFirstByteSendingAsync(token); BytesStarted++;
            if (After is not null) await After();
            if (Fault == "after") throw new IOException("Synthetic after-byte failure");
            if (Block) { Blocked.TrySetResult(); await Release.Task.WaitAsync(token); }
        }
    }
}

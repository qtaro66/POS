using Pos.Printing.Abstractions;
using Pos.Printing.EscPosTcp;

namespace Pos.Branch.Infrastructure.Sqlite.Tests;

public sealed partial class SqliteTableSessionCommandStoreTests
{
    [Fact]
    public async Task Notice_preparation_routes_persisted_cashier_and_station_documents_and_tracks_current_profile_without_writing()
    {
        await using var db = new TemporaryDatabase(); var store = await PrepareNoticeFixture(db);
        await SeedNoticePrinters(db);
        await db.ExecuteAsync("UPDATE master_data_sellable_items SET production_station_id='LATER'; UPDATE order_lines SET comment='LATER';");
        var renderer = new EscPosRasterPayloadRenderer(new NoticeSourceRasterizer());
        var prepare = new TransferNoticePayloadPreparation(new(db.Path), new SqlitePrinterConfigurationProvider(db.Path), renderer);
        var jobs = (await store.ReadTransferNoticeStatusAsync("BRANCH-01", "MOVE-1"))!.Jobs;
        var results = await Task.WhenAll(jobs.Select(job => prepare.PrepareAsync("BRANCH-01", job.PrintJobId)));
        Assert.Equal(2, results.Length);
        Assert.Equal(2, results.Select(row => row.Document!.Payload.DocumentId).Distinct().Count());
        foreach (var result in results)
        {
            Assert.Equal(TransferNoticePreparationOutcome.Prepared, result.Outcome); Assert.Null(result.BlockedReason);
            var document = Assert.IsType<PreparedTransferNotice>(result.Document);
            var job = Assert.Single(jobs, job => job.PrintJobId == document.PrintJobId);
            Assert.Equal(job.TargetStationId ?? "Cashier", document.RoutingStationId);
            Assert.Equal(document.RoutingStationId, document.Printer.ProductionStationId);
            Assert.Equal("BRANCH-01", document.Printer.BranchId);
            Assert.Equal("PRINTER-" + document.RoutingStationId, document.Printer.PrinterId);
            var repeated = (await prepare.PrepareAsync("BRANCH-01", job.PrintJobId)).Document!;
            Assert.Equal(document.Payload.Sha256, repeated.Payload.Sha256);
            Assert.Equal(document.Payload.Bytes.ToArray(), repeated.Payload.Bytes.ToArray());
            Assert.NotEqual(document.PrintJobId, document.Payload.DocumentId);
        }
        var cashier = results.Single(row => row.Document!.RoutingStationId == "Cashier").Document!;
        await db.ExecuteAsync("UPDATE printer_profiles SET printable_width_dots=512 WHERE production_station_id='Cashier';");
        var changed = (await prepare.PrepareAsync("BRANCH-01", cashier.PrintJobId)).Document!;
        Assert.Equal(cashier.SourceSha256, changed.SourceSha256); Assert.NotEqual(cashier.Payload.Sha256, changed.Payload.Sha256);
        Assert.Equal(512, changed.Printer.PrintableWidthDots);
        await AssertPreparationDidNotWrite(db, store);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Notice_preparation_blocks_missing_or_inactive_printer_without_rendering(bool inactive)
    {
        await using var db = new TemporaryDatabase(); var store = await PrepareNoticeFixture(db);
        if (inactive) { await SeedNoticePrinters(db); await db.ExecuteAsync("UPDATE printer_profiles SET is_active=0;"); }
        var renderer = new NoticePreparationRenderer();
        var prepare = new TransferNoticePayloadPreparation(new(db.Path), new SqlitePrinterConfigurationProvider(db.Path), renderer);
        var id = await NoticeCashierId(db);
        var result = await prepare.PrepareAsync("BRANCH-01", id);
        Assert.Equal(TransferNoticePreparationOutcome.Blocked, result.Outcome);
        Assert.Equal("NoActivePrinter", result.BlockedReason); Assert.Null(result.Document); Assert.Equal(0, renderer.Calls);
        await AssertPreparationDidNotWrite(db, store);
    }

    [Theory]
    [InlineData("FOREIGN", "Cashier")]
    [InlineData("BRANCH-01", "FOREIGN")]
    public async Task Notice_preparation_rejects_provider_scope_mismatch_before_renderer(string branch, string station)
    {
        await using var db = new TemporaryDatabase(); var store = await PrepareNoticeFixture(db);
        var provider = new NoticePreparationPrinters((_, _, _) => Task.FromResult<PrinterProfile?>(NoticePreparationProfile(branch, station)));
        var renderer = new NoticePreparationRenderer();
        var result = await new TransferNoticePayloadPreparation(new(db.Path), provider, renderer).PrepareAsync("BRANCH-01", await NoticeCashierId(db));
        Assert.Equal(TransferNoticePreparationOutcome.Blocked, result.Outcome); Assert.Equal("PrinterConfigurationMismatch", result.BlockedReason);
        Assert.Null(result.Document); Assert.Equal(0, renderer.Calls); Assert.Equal(1, provider.Calls);
        await AssertPreparationDidNotWrite(db, store);
    }

    [Theory]
    [InlineData("OTHER-BRANCH", false)]
    [InlineData("BRANCH-01", true)]
    public async Task Notice_preparation_missing_or_foreign_job_does_no_configuration_or_renderer_work(string branch, bool missing)
    {
        await using var db = new TemporaryDatabase(); var store = await PrepareNoticeFixture(db);
        var provider = new NoticePreparationPrinters((_, _, _) => throw new InvalidOperationException("Must not resolve"));
        var renderer = new NoticePreparationRenderer();
        var result = await new TransferNoticePayloadPreparation(new(db.Path), provider, renderer)
            .PrepareAsync(branch, missing ? "MISSING" : await NoticeCashierId(db));
        Assert.Equal(TransferNoticePreparationOutcome.NotFound, result.Outcome); Assert.Null(result.Document); Assert.Null(result.BlockedReason);
        Assert.Equal(0, provider.Calls); Assert.Equal(0, renderer.Calls);
        await AssertPreparationDidNotWrite(db, store);
    }

    [Fact]
    public async Task Notice_preparation_source_damage_prevents_configuration_or_rendering()
    {
        await using var db = new TemporaryDatabase(); var store = await PrepareNoticeFixture(db);
        await db.ExecuteAsync("DROP TRIGGER transfer_notice_snapshot_no_update; UPDATE transfer_notice_outbox SET content_sha256=printf('%064d',0);");
        var provider = new NoticePreparationPrinters((_, _, _) => throw new InvalidOperationException("Must not resolve"));
        var renderer = new NoticePreparationRenderer();
        var id = await NoticeCashierId(db);
        await Assert.ThrowsAsync<InvalidDataException>(() => new TransferNoticePayloadPreparation(new(db.Path), provider, renderer)
            .PrepareAsync("BRANCH-01", id));
        Assert.Equal(0, provider.Calls); Assert.Equal(0, renderer.Calls);
        await AssertPreparationDidNotWrite(db, store);
    }

    [Theory]
    [InlineData("renderer-failure")]
    [InlineData("wrong-document")]
    [InlineData("null-payload")]
    [InlineData("provider-failure")]
    public async Task Notice_preparation_failure_cannot_produce_a_prepared_document_or_change_jobs(string failure)
    {
        await using var db = new TemporaryDatabase(); var store = await PrepareNoticeFixture(db);
        var provider = new NoticePreparationPrinters((_, _, _) => failure == "provider-failure" ? throw new InvalidDataException("Invalid profile")
            : Task.FromResult<PrinterProfile?>(NoticePreparationProfile("BRANCH-01", "Cashier")));
        var renderer = new NoticePreparationRenderer { Failure = failure };
        var prepare = new TransferNoticePayloadPreparation(new(db.Path), provider, renderer);
        var id = await NoticeCashierId(db);
        await Assert.ThrowsAsync<InvalidDataException>(() => prepare.PrepareAsync("BRANCH-01", id));
        Assert.Equal(failure == "provider-failure" ? 0 : 1, renderer.Calls);
        await AssertPreparationDidNotWrite(db, store);
    }

    [Theory]
    [InlineData("PrintQueued")]
    [InlineData("Dispatching")]
    [InlineData("PrintDispatched")]
    [InlineData("Failed")]
    [InlineData("Unknown")]
    [InlineData("Completed")]
    public async Task Notice_preparation_is_transient_for_every_historical_state_and_does_not_retry(string state)
    {
        await using var db = new TemporaryDatabase(); var store = await PrepareNoticeFixture(db);
        await SeedNoticePrinters(db); await db.ExecuteAsync($"UPDATE transfer_notice_outbox SET status='{state}';");
        var prepare = new TransferNoticePayloadPreparation(new(db.Path), new SqlitePrinterConfigurationProvider(db.Path), new NoticePreparationRenderer());
        var id = await NoticeCashierId(db);
        Assert.Equal(TransferNoticePreparationOutcome.Prepared, (await prepare.PrepareAsync("BRANCH-01", id)).Outcome);
        Assert.Equal(state, await db.ScalarAsync<string>("SELECT status FROM transfer_notice_outbox LIMIT 1;"));
        Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM print_attempts;"));
        Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM rendered_print_payloads;"));
        Assert.False((await store.ReadTransferNoticeStatusAsync("BRANCH-01", "MOVE-1"))!.DispatchEnabled);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Notice_preparation_cancellation_during_provider_or_renderer_never_returns_payload(bool duringRender)
    {
        await using var db = new TemporaryDatabase(); var store = await PrepareNoticeFixture(db);
        using var cancel = new CancellationTokenSource();
        var provider = new NoticePreparationPrinters((_, _, token) =>
        {
            if (!duringRender) { cancel.Cancel(); token.ThrowIfCancellationRequested(); }
            return Task.FromResult<PrinterProfile?>(NoticePreparationProfile("BRANCH-01", "Cashier"));
        });
        var renderer = new NoticePreparationRenderer { AfterRender = () => cancel.Cancel() };
        var id = await NoticeCashierId(db);
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => new TransferNoticePayloadPreparation(new(db.Path), provider, renderer).PrepareAsync("BRANCH-01", id, cancel.Token));
        Assert.Equal(duringRender ? 1 : 0, renderer.Calls);
        await AssertPreparationDidNotWrite(db, store);
    }

    [Theory]
    [InlineData("protocol='Ipp'")]
    [InlineData("render_mode='NativeTextExperimental'")]
    [InlineData("thai_encoding_mode='NativeCodePageExperimental'")]
    public async Task Notice_preparation_real_renderer_rejects_unsupported_profile_without_state_changes(string configuration)
    {
        await using var db = new TemporaryDatabase(); var store = await PrepareNoticeFixture(db);
        await SeedNoticePrinters(db); await db.ExecuteAsync($"UPDATE printer_profiles SET {configuration} WHERE production_station_id='Cashier';");
        var prepare = new TransferNoticePayloadPreparation(new(db.Path), new SqlitePrinterConfigurationProvider(db.Path),
            new EscPosRasterPayloadRenderer(new NoticeSourceRasterizer()));
        var id = await NoticeCashierId(db);
        await Assert.ThrowsAsync<InvalidOperationException>(() => prepare.PrepareAsync("BRANCH-01", id));
        await AssertPreparationDidNotWrite(db, store);
    }

    [Fact]
    public async Task Notice_preparation_honors_cancellation_even_when_provider_returns_without_observing_token()
    {
        await using var db = new TemporaryDatabase(); var store = await PrepareNoticeFixture(db);
        using var cancel = new CancellationTokenSource();
        var provider = new NoticePreparationPrinters((_, _, _) => { cancel.Cancel(); return Task.FromResult<PrinterProfile?>(null); });
        var renderer = new NoticePreparationRenderer();
        var id = await NoticeCashierId(db);
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => new TransferNoticePayloadPreparation(new(db.Path), provider, renderer).PrepareAsync("BRANCH-01", id, cancel.Token));
        Assert.Equal(0, renderer.Calls); await AssertPreparationDidNotWrite(db, store);
    }

    private static async Task<SqliteTableSessionCommandStore> PrepareNoticeFixture(TemporaryDatabase db)
    {
        var store = await db.CreateStoreAsync(new SqliteBillPreviewContentSource());
        await MoveRegistry(db); await db.SeedCatalogAsync("BRANCH-01", "MASTER-1");
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        await Service(store).SubmitOrderAsync(SubmitCommand("ORDER-1", "BATCH-1"));
        await Service(store).ChangeTableAsync(Move()); return store;
    }
    private static Task<string> NoticeCashierId(TemporaryDatabase db) => db.ScalarAsync<string>("SELECT print_job_id FROM transfer_notice_outbox WHERE target_station_id IS NULL;");
    private static async Task AssertPreparationDidNotWrite(TemporaryDatabase db, SqliteTableSessionCommandStore store)
    {
        Assert.Equal(2L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_outbox;"));
        Assert.Equal(2L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_outbox WHERE status='PrintQueued';"));
        Assert.Equal(1L, await db.CountAsync("print_jobs")); Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM print_attempts;"));
        Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM rendered_print_payloads;"));
        Assert.False((await store.ReadTransferNoticeStatusAsync("BRANCH-01", "MOVE-1"))!.DispatchEnabled);
    }
    private static async Task SeedNoticePrinters(TemporaryDatabase db)
    {
        foreach (var station in new[] { "Cashier", "KITCHEN-HOT" })
            await db.ExecuteAsync($"""
                INSERT INTO printer_profiles(printer_id,branch_id,display_name,production_station_id,host,port,protocol,
                    compatibility_profile_id,manufacturer,model,paper_width_millimeters,dpi,printable_width_dots,
                    render_mode,thai_encoding_mode,status_mode,supports_cash_drawer,cutter_command_hex,
                    connect_timeout_ms,send_timeout_ms,maximum_automatic_retries_before_send,automatic_retry_backoff_ms,is_active,updated_at)
                VALUES('PRINTER-{station}','BRANCH-01','Test','{station}','printer.invalid',9100,'RawTcpEscPos',
                    'epson-tm-t82x-m352a-v1','Epson','TM-T82X',80,203,576,'BitmapRaster','UnicodeRaster','Unsupported',0,'1D5601',1000,1000,0,1000,1,'2026-12-05T00:00:00Z');
                """);
    }
    private static PrinterProfile NoticePreparationProfile(string branch, string station) => new("PRINTER", "Test", branch, station,
        "printer.invalid", 9100, PrinterProtocol.RawTcpEscPos, "epson-tm-t82x-m352a-v1", "Epson", "TM-T82X", null, null,
        80, 203, 576, PrinterRenderMode.BitmapRaster, PrinterThaiEncodingMode.UnicodeRaster, PrinterStatusMode.Unsupported, false,
        "1D5601", null, null, TimeSpan.FromSeconds(1), TimeSpan.FromSeconds(1), 0, TimeSpan.FromSeconds(1));
    private sealed class NoticePreparationPrinters(Func<string, string, CancellationToken, Task<PrinterProfile?>> find) : IPrinterConfigurationProvider
    {
        public int Calls { get; private set; }
        public Task<PrinterProfile?> FindActivePrinterAsync(string branch, string station, CancellationToken token) { Calls++; return find(branch, station, token); }
    }
    private sealed class NoticePreparationRenderer : IPrintPayloadRenderer
    {
        public int Calls { get; private set; }
        public string? Failure { get; init; }
        public Action? AfterRender { get; init; }
        public Task<RenderedPrintPayload> RenderAsync(PrintRenderRequest request, CancellationToken token)
        {
            Calls++;
            if (Failure == "renderer-failure") throw new InvalidDataException("Rendering failed");
            var payload = Failure == "null-payload" ? null! : new RenderedPrintPayload(Failure == "wrong-document" ? "OTHER" : request.Document.DocumentId, new byte[] { 27, 64, 10 });
            AfterRender?.Invoke(); return Task.FromResult(payload);
        }
    }
}

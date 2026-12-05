using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.Data.Sqlite;
using Pos.Printing.Abstractions;
using Pos.Printing.EscPosTcp;

namespace Pos.Branch.Infrastructure.Sqlite.Tests;

public sealed partial class SqliteTableSessionCommandStoreTests
{
    [Fact]
    public async Task Notice_source_never_creates_database_and_missing_or_foreign_jobs_return_null()
    {
        await using var db = new TemporaryDatabase();
        var source = new SqliteTransferNoticeContentSource(db.Path);
        await Assert.ThrowsAsync<SqliteException>(() => source.ReadAsync("BRANCH-01", "MISSING"));
        Assert.False(File.Exists(db.Path));
        var store = await db.CreateStoreAsync(); await MoveRegistry(db);
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        await Service(store).ChangeTableAsync(Move());
        var id = await db.ScalarAsync<string>("SELECT print_job_id FROM transfer_notice_outbox;");
        Assert.Null(await source.ReadAsync("OTHER-BRANCH", id));
        Assert.Null(await source.ReadAsync("BRANCH-01", "MISSING"));
        Assert.NotNull(await source.ReadAsync("BRANCH-01", id));
    }

    [Theory]
    [InlineData("PrintQueued")]
    [InlineData("Dispatching")]
    [InlineData("PrintDispatched")]
    [InlineData("Failed")]
    [InlineData("Unknown")]
    [InlineData("Completed")]
    public async Task Notice_source_is_historical_read_only_even_for_uncertain_job_states(string state)
    {
        await using var db = new TemporaryDatabase(); var store = await db.CreateStoreAsync(); await MoveRegistry(db);
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        await Service(store).ChangeTableAsync(Move());
        await Service(store).CloseTableAsync(new(Metadata("CLOSE", "TS-1"), 2, "Empty"));
        await db.ExecuteAsync($"UPDATE transfer_notice_outbox SET status='{state}';");
        var id = await db.ScalarAsync<string>("SELECT print_job_id FROM transfer_notice_outbox;");
        var first = await new SqliteTransferNoticeContentSource(db.Path).ReadAsync("BRANCH-01", id);
        Assert.NotNull(first); Assert.Equal(PrintDocumentKind.TransferNotice, first.Kind);
        Assert.Empty(TransferNoticeDocuments.Parse(first.ContentJson).Lines);
        Assert.Equal(first, await new SqliteTransferNoticeContentSource(db.Path).ReadAsync("BRANCH-01", id));
        Assert.Equal(state, await db.ScalarAsync<string>("SELECT status FROM transfer_notice_outbox;"));
        Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM print_jobs;")); Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM print_attempts;"));
        Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM rendered_print_payloads;"));
        Assert.False((await store.ReadTransferNoticeStatusAsync("BRANCH-01", "MOVE-1"))!.DispatchEnabled);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(1)]
    public async Task Notice_source_renders_captured_cashier_and_station_choices_without_transport(int notify)
    {
        await using var db = new TemporaryDatabase(); var store = await db.CreateStoreAsync(new SqliteBillPreviewContentSource());
        await MoveRegistry(db); await db.SeedCatalogAsync("BRANCH-01", "MASTER-1");
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        await Service(store).SubmitOrderAsync(SubmitCommand("ORDER-1", "BATCH-1"));
        await db.ExecuteAsync("UPDATE order_lines SET active_quantity=3,original_quantity=3,comment='Captured note';");
        var lineId = await db.ScalarAsync<string>("SELECT order_line_id FROM order_lines;");
        await Service(store).ChangeTableAsync(Move() with { NotificationSelections = [new(lineId, notify)] });
        await db.ExecuteAsync("UPDATE order_lines SET comment='LATER'; UPDATE master_data_sellable_items SET production_station_id='LATER';");
        var jobs = (await store.ReadTransferNoticeStatusAsync("BRANCH-01", "MOVE-1"))!.Jobs;
        Assert.Equal(notify == 0 ? 1 : 2, jobs.Count);
        var raster = new NoticeSourceRasterizer(); var renderer = new EscPosRasterPayloadRenderer(raster);
        foreach (var job in jobs)
        {
            var document = await new SqliteTransferNoticeContentSource(db.Path).ReadAsync("BRANCH-01", job.PrintJobId);
            Assert.NotNull(document);
            var content = TransferNoticeDocuments.Parse(document.ContentJson);
            Assert.Equal(job.TargetStationId, content.TargetStationId);
            Assert.Equal(notify, Assert.Single(content.Lines).NotifyQuantity);
            Assert.Equal("Captured note", content.Lines[0].Comment);
            Assert.DoesNotContain("LATER", document.ContentJson);
            Assert.DoesNotContain("EMPLOYEE-01", document.ContentJson); Assert.DoesNotContain("DEVICE-01", document.ContentJson);
            var profile = new PrinterProfile("PRINTER", "Test", "BRANCH-01", job.TargetStationId ?? "Cashier", "printer.invalid", 9100,
                PrinterProtocol.RawTcpEscPos, "epson-tm-t82x-m352a-v1", "Epson", "TM-T82X", null, null, 80, 203, 576,
                PrinterRenderMode.BitmapRaster, PrinterThaiEncodingMode.UnicodeRaster, PrinterStatusMode.Unsupported, false,
                "1D5601", null, null, TimeSpan.FromSeconds(1), TimeSpan.FromSeconds(1), 0, TimeSpan.FromSeconds(1));
            var first = await renderer.RenderAsync(new(document, profile), default);
            var second = await renderer.RenderAsync(new(document, profile), default);
            Assert.Equal(document.DocumentId, first.DocumentId); Assert.Equal(first.Sha256, second.Sha256);
            Assert.Equal(first.Bytes.ToArray(), second.Bytes.ToArray());
            Assert.Contains(raster.Lines, line => line.Text.Contains("Captured note", StringComparison.Ordinal));
            Assert.Contains(raster.Lines, line => line.Text.Contains("TRF-000001", StringComparison.Ordinal));
        }
        Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM print_attempts;"));
        Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM rendered_print_payloads;"));
        Assert.Equal(1L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM print_jobs;")); // Only the original kitchen order.
    }

    [Theory]
    [InlineData("UPDATE transfer_notice_outbox SET content_sha256=printf('%064d',0);")]
    [InlineData("UPDATE transfer_notice_outbox SET document_key='FOREIGN';")]
    [InlineData("UPDATE transfer_notice_outbox SET target_station_id='FOREIGN';")]
    [InlineData("UPDATE transfer_notice_events SET source_table_id='FOREIGN';")]
    [InlineData("UPDATE transfer_notice_events SET table_session_id='FOREIGN';")]
    [InlineData("UPDATE transfer_notice_outbox SET created_at='2026-01-01T00:00:00Z';")]
    [InlineData("DELETE FROM transfer_notice_events;")]
    public async Task Notice_source_rejects_damaged_binding_without_repair_or_state_change(string damage)
    {
        await using var db = new TemporaryDatabase(); var store = await db.CreateStoreAsync(); await MoveRegistry(db);
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04")); await Service(store).ChangeTableAsync(Move());
        var id = await db.ScalarAsync<string>("SELECT print_job_id FROM transfer_notice_outbox;");
        // Simulate offline damage in the isolated test DB; production source remains strictly read-only.
        await db.ExecuteAsync("PRAGMA foreign_keys=OFF; DROP TRIGGER transfer_notice_snapshot_no_update; DROP TRIGGER transfer_notice_event_no_update; DROP TRIGGER transfer_notice_event_no_delete;" + damage);
        await Assert.ThrowsAsync<InvalidDataException>(() => new SqliteTransferNoticeContentSource(db.Path).ReadAsync("BRANCH-01", id));
        Assert.Equal("PrintQueued", await db.ScalarAsync<string>("SELECT status FROM transfer_notice_outbox;"));
        Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM print_attempts;"));
    }

    [Theory]
    [InlineData("document")]
    [InlineData("duplicate-event")]
    [InlineData("foreign-event")]
    [InlineData("remaining")]
    public async Task Notice_source_rejects_well_formed_but_unbound_content_even_with_a_recomputed_hash(string damage)
    {
        await using var db = new TemporaryDatabase(); var store = await db.CreateStoreAsync(new SqliteBillPreviewContentSource());
        await MoveRegistry(db); await db.SeedCatalogAsync("BRANCH-01", "MASTER-1");
        await Service(store).OpenTableAsync(OpenCommand("OPEN-1", "TS-1", "A04"));
        await Service(store).SubmitOrderAsync(SubmitCommand("ORDER-1", "BATCH-1")); await Service(store).ChangeTableAsync(Move());
        var id = await db.ScalarAsync<string>("SELECT print_job_id FROM transfer_notice_outbox WHERE target_station_id IS NULL;");
        await db.ExecuteAsync("DROP TRIGGER transfer_notice_snapshot_no_update; DROP TRIGGER transfer_notice_event_no_update;");
        if (damage == "document")
        {
            var json = await db.ScalarAsync<string>("SELECT content_json FROM transfer_notice_outbox WHERE target_station_id IS NULL;");
            var node = JsonNode.Parse(json)!; node["reason"] = "Other reason"; json = node.ToJsonString();
            var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(json)));
            await db.ExecuteAsync($"UPDATE transfer_notice_outbox SET content_json='{SqlText(json)}',content_sha256='{hash}' WHERE target_station_id IS NULL;");
        }
        else
        {
            var json = await db.ScalarAsync<string>("SELECT event_json FROM transfer_notice_events;");
            if (damage == "duplicate-event") json = json.Replace("\"MovementKind\":\"ChangeTable\"", "\"MovementKind\":\"ChangeTable\",\"MovementKind\":\"ChangeTable\"", StringComparison.Ordinal);
            else
            {
                var node = JsonNode.Parse(json)!;
                if (damage == "remaining") node["Lines"]![0]!["RemainingQuantity"] = 1;
                else node["Context"]!["BranchId"] = "OTHER";
                json = node.ToJsonString();
            }
            await db.ExecuteAsync($"UPDATE transfer_notice_events SET event_json='{SqlText(json)}';");
        }
        await Assert.ThrowsAsync<InvalidDataException>(() => new SqliteTransferNoticeContentSource(db.Path).ReadAsync("BRANCH-01", id));
        Assert.Equal("PrintQueued", await db.ScalarAsync<string>("SELECT status FROM transfer_notice_outbox LIMIT 1;"));
    }

    [Fact]
    public async Task Notice_source_invalid_identity_and_cancellation_cannot_mutate_the_database()
    {
        await using var db = new TemporaryDatabase(); await db.CreateStoreAsync();
        var source = new SqliteTransferNoticeContentSource(db.Path);
        await Assert.ThrowsAsync<ArgumentException>(() => source.ReadAsync(" BRANCH", "JOB"));
        using var cancel = new CancellationTokenSource(); cancel.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => source.ReadAsync("BRANCH-01", "JOB", cancel.Token));
        Assert.Equal(0L, await db.ScalarAsync<long>("SELECT COUNT(*) FROM transfer_notice_outbox;"));
    }

    private static string SqlText(string text) => text.Replace("'", "''", StringComparison.Ordinal);
    private sealed class NoticeSourceRasterizer : IEscPosDocumentRasterizer
    {
        public IReadOnlyList<EscPosTextLine> Lines { get; private set; } = [];
        public MonochromeRaster Rasterize(IReadOnlyList<EscPosTextLine> lines, int widthDots, CancellationToken token)
        { Lines = lines.ToArray(); return new(widthDots, 2, new byte[((widthDots + 7) / 8) * 2]); }
    }
}

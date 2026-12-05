using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using Pos.Printing.Abstractions;
using Pos.Printing.EscPosTcp;

namespace Pos.Printing.Tests;

public sealed class TransferNoticeDocumentTests
{
    private static TransferNoticeContext Context(string kind = "TransferItems") => new("TRF-000184", "BRANCH", kind,
        "SOURCE-SESSION", kind == "ChangeTable" ? "SOURCE-SESSION" : "DESTINATION-SESSION", "A05", "B12",
        DateTimeOffset.Parse("2026-12-05T13:14:32Z"), "ลูกค้าขอย้ายโต๊ะ", "PRIVATE-EMPLOYEE", "PRIVATE-DEVICE");
    private static TransferNoticeItem Item(string id = "LINE-1", string? station = "HOT", int? notify = null) =>
        new(id, "ข้าวผัดกุ้ง", 3, 1, [new("เพิ่มไข่ดาว", 1)], "ไม่ใส่ต้นหอม\nไม่เผ็ด", station, station is null ? null : "ครัว " + station, notify);

    [Fact]
    public void Plan_groups_selected_lines_per_station_always_includes_complete_cashier_and_defaults_to_notify()
    {
        var plan = TransferNoticeDocuments.Create(Context(), [Item(), Item("LINE-2"), Item("LINE-3", "COLD"), Item("LINE-4", notify: 0), Item("LINE-5", null)]);
        Assert.Equal(3, plan.Documents.Count); Assert.Equal(5, plan.Documents[0].Content.Lines.Count);
        Assert.Null(plan.Documents[0].Content.TargetStationId);
        Assert.Equal(new[] { "COLD", "HOT" }, plan.Documents.Skip(1).Select(doc => doc.Content.TargetStationId));
        Assert.Equal(2, plan.Documents.Single(doc => doc.Content.TargetStationId == "HOT").Content.Lines.Count);
        Assert.Equal(1, plan.Event.Lines[0].NotifyQuantity); Assert.Equal(0, plan.Event.Lines[3].NotifyQuantity); Assert.Equal(0, plan.Event.Lines[4].NotifyQuantity);
        Assert.Equal(2, plan.Event.Lines[0].RemainingQuantity);
        Assert.Equal("PRIVATE-EMPLOYEE", plan.Event.Context.EmployeeId); Assert.Equal("PRIVATE-DEVICE", plan.Event.Context.DeviceId);
        foreach (var document in plan.Documents)
        {
            Assert.DoesNotContain("PRIVATE-", document.ContentJson);
            Assert.DoesNotContain("sourceSessionId", document.ContentJson);
            Assert.Equal(Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(document.ContentJson))), document.ContentSha256);
            Assert.Equal(document.ContentJson, TransferNoticeDocuments.Create(Context(), [Item(), Item("LINE-2"), Item("LINE-3", "COLD"), Item("LINE-4", notify: 0), Item("LINE-5", null)]).Documents.Single(doc => doc.DocumentKey == document.DocumentKey).ContentJson);
        }
        Assert.Equal(3, plan.Documents.Select(doc => doc.DocumentKey).Distinct().Count());
    }

    [Fact]
    public void Empty_table_move_still_has_one_cashier_notice_and_no_station_notice()
    {
        var plan = TransferNoticeDocuments.Create(Context("ChangeTable"), []);
        Assert.Single(plan.Documents); Assert.Empty(plan.Event.Lines);
        Assert.Equal("ChangeTable", TransferNoticeDocuments.Parse(plan.Documents[0].ContentJson).MovementKind);
        Assert.Throws<InvalidDataException>(() => TransferNoticeDocuments.Create(Context(), []));
    }

    [Fact]
    public void Partial_notification_and_deselection_preserve_whole_move_snapshot()
    {
        var item = Item() with { OriginalQuantity = 5, MovedQuantity = 3, NotifyQuantity = 1 };
        var plan = TransferNoticeDocuments.Create(Context(), [item]);
        Assert.Equal(3, plan.Documents[1].Content.Lines[0].MovedQuantity);
        Assert.Equal(1, plan.Documents[1].Content.Lines[0].NotifyQuantity);
        Assert.Equal(2, plan.Documents[1].Content.Lines[0].RemainingQuantity);
        Assert.Single(TransferNoticeDocuments.Create(Context(), [item with { NotifyQuantity = 0 }]).Documents);
    }

    [Fact]
    public void Snapshot_deep_copies_input_lists_and_rejects_collection_mutation()
    {
        var options = new List<TransferNoticeOption> { new("Original option", 2) };
        var inputs = new List<TransferNoticeItem> { Item() with { Options = options } };
        var plan = TransferNoticeDocuments.Create(Context(), inputs); var json = plan.Documents[0].ContentJson;
        options.Clear(); inputs.Clear();
        Assert.Equal("Original option", plan.Event.Lines[0].Options[0].DisplayName);
        Assert.Equal(json, plan.Documents[0].ContentJson);
        Assert.Throws<NotSupportedException>(() => ((IList<TransferNoticeLine>)plan.Event.Lines).Clear());
        Assert.Throws<NotSupportedException>(() => ((IList<TransferNoticeOption>)plan.Event.Lines[0].Options).Clear());
        var parsed = TransferNoticeDocuments.Parse(json);
        Assert.Throws<NotSupportedException>(() => ((IList<TransferNoticeLine>)parsed.Lines).Clear());
        Assert.Throws<NotSupportedException>(() => ((IList<TransferNoticeOption>)parsed.Lines[0].Options).Clear());
    }

    [Theory]
    [InlineData(0, 1, 0)]
    [InlineData(3, 0, 0)]
    [InlineData(3, 4, 0)]
    [InlineData(3, 1, -1)]
    [InlineData(3, 1, 2)]
    [InlineData(int.MinValue, int.MaxValue, 0)]
    public void Invalid_quantities_fail_before_any_document_is_produced(int original, int moved, int notify) =>
        Assert.Throws<InvalidDataException>(() => TransferNoticeDocuments.Create(Context(), [Item() with { OriginalQuantity = original, MovedQuantity = moved, NotifyQuantity = notify }]));

    [Fact]
    public void Invalid_identity_station_selection_and_partial_table_move_fail_closed()
    {
        foreach (var context in new[] { Context() with { MovementKind = "Other" }, Context() with { SourceSessionId = "DESTINATION-SESSION" }, Context() with { SourceTableId = "B12" }, Context() with { EmployeeId = " " }, Context() with { OccurredAt = default }, Context() with { Reason = "bad\u001btext" } })
            Assert.Throws<InvalidDataException>(() => TransferNoticeDocuments.Create(context, [Item()]));
        Assert.Throws<InvalidDataException>(() => TransferNoticeDocuments.Create(Context("ChangeTable"), [Item()]));
        Assert.Throws<InvalidDataException>(() => TransferNoticeDocuments.Create(Context(), [Item(), Item()]));
        Assert.Throws<InvalidDataException>(() => TransferNoticeDocuments.Create(Context(), [Item(station: null, notify: 1)]));
        Assert.Throws<InvalidDataException>(() => TransferNoticeDocuments.Create(Context(), [Item(), Item("LINE-2") with { ProductionStationName = "Other name" }]));
        Assert.Throws<InvalidDataException>(() => TransferNoticeDocuments.Create(Context(), [Item() with { Options = [new("Option", 0)] }]));
        Assert.Throws<InvalidDataException>(() => TransferNoticeDocuments.Create(Context(), [Item() with { Comment = "bad\u0000note" }]));
    }

    [Theory]
    [InlineData("schemaVersion", "2")]
    [InlineData("movementKind", "\"Other\"")]
    [InlineData("employeeId", "\"Private\"")]
    [InlineData("targetStationId", "\"FOREIGN\"")]
    [InlineData("lines", "null")]
    public async Task Renderer_rejects_tampered_contract_before_rasterization(string property, string value)
    {
        var source = TransferNoticeDocuments.Create(Context(), [Item()]).Documents[0];
        var node = JsonNode.Parse(source.ContentJson)!; node[property] = JsonNode.Parse(value);
        var raster = new CapturingRasterizer();
        await Assert.ThrowsAsync<InvalidDataException>(() => new EscPosRasterPayloadRenderer(raster).RenderAsync(new(Source(node.ToJsonString()), Profile()), default));
        Assert.Empty(raster.Lines);
    }

    [Fact]
    public void Parser_rejects_duplicate_missing_fields_foreign_station_and_broken_arithmetic()
    {
        var documents = TransferNoticeDocuments.Create(Context(), [Item()]).Documents;
        Assert.Throws<InvalidDataException>(() => TransferNoticeDocuments.Parse(documents[0].ContentJson.Replace("\"schemaVersion\":1", "\"schemaVersion\":1,\"schemaVersion\":1", StringComparison.Ordinal)));
        var missing = JsonNode.Parse(documents[0].ContentJson)!; missing["lines"]![0]!.AsObject().Remove("notifyQuantity");
        Assert.Throws<InvalidDataException>(() => TransferNoticeDocuments.Parse(missing.ToJsonString()));
        var wrong = JsonNode.Parse(documents[1].ContentJson)!; wrong["lines"]![0]!["productionStationId"] = "OTHER";
        Assert.Throws<InvalidDataException>(() => TransferNoticeDocuments.Parse(wrong.ToJsonString()));
        var arithmetic = JsonNode.Parse(documents[0].ContentJson)!; arithmetic["lines"]![0]!["remainingQuantity"] = 99;
        Assert.Throws<InvalidDataException>(() => TransferNoticeDocuments.Parse(arithmetic.ToJsonString()));
        Assert.Throws<InvalidDataException>(() => TransferNoticeDocuments.Parse(new string('x', 1_048_577)));
    }

    [Theory]
    [InlineData("ChangeTable", "ใบแจ้งย้ายโต๊ะ")]
    [InlineData("TransferItems", "ใบแจ้งย้ายรายการ")]
    public async Task Thai_renderer_keeps_move_content_routing_privacy_and_no_drawer_pulse(string kind, string title)
    {
        var item = kind == "ChangeTable" ? Item() with { MovedQuantity = 3, NotifyQuantity = 1 } : Item();
        var notice = TransferNoticeDocuments.Create(Context(kind), [item]).Documents[0];
        var raster = new CapturingRasterizer(); var renderer = new EscPosRasterPayloadRenderer(raster);
        var payload = await renderer.RenderAsync(new(notice.ToPrintSource(), Profile()), default);
        Assert.Equal(title, raster.Lines[0].Text); Assert.True(raster.Lines[0].Bold);
        Assert.True(raster.Lines[0].FontSize > raster.Lines[1].FontSize);
        var text = string.Join('\n', raster.Lines.Select(line => line.Text));
        foreach (var required in new[] { "A05", "B12", "ข้าวผัดกุ้ง", "เพิ่มไข่ดาว", "ไม่ใส่ต้นหอม", "เหตุผล: ลูกค้าขอย้ายโต๊ะ", "TRF-000184", "20:14:32", "แจ้ง ครัว HOT: 1" }) Assert.Contains(required, text);
        if (kind == "TransferItems") Assert.Contains("คงเหลือโต๊ะ A05: 2", text);
        else Assert.Contains("พนักงานเช็คอาหารดำเนินการ: 2", text);
        foreach (var forbidden in new[] { "PRIVATE", "ไม่ใช่ออร์เดอร์ใหม่", "ไม่ต้องทำซ้ำ", "รายการนี้เคยส่งครัวแล้ว", "เปลี่ยนเฉพาะโต๊ะปลายทาง" }) Assert.DoesNotContain(forbidden, text);
        Assert.DoesNotContain("EMPLOYEE", notice.ContentJson);
        Assert.Equal(notice.DocumentKey, payload.DocumentId);
        Assert.True(payload.Bytes.Span.IndexOf(new byte[] { 0x1D, 0x76, 0x30, 0 }) >= 0);
        Assert.True(payload.Bytes.Span.IndexOf(new byte[] { 0x1D, 0x56, 1 }) >= 0);
        Assert.True(payload.Bytes.Span.IndexOf(new byte[] { 0x1B, 0x70 }) < 0);
        Assert.Equal(4, (int)PrintDocumentKind.TransferNotice);
    }

    [Fact]
    public async Task Renderer_still_requires_matching_hash_and_honors_cancellation()
    {
        var notice = TransferNoticeDocuments.Create(Context(), [Item()]).Documents[0]; var raster = new CapturingRasterizer();
        var renderer = new EscPosRasterPayloadRenderer(raster);
        await Assert.ThrowsAsync<InvalidDataException>(() => renderer.RenderAsync(new(notice.ToPrintSource() with { ContentSha256 = new string('0', 64) }, Profile()), default));
        using var cancel = new CancellationTokenSource(); cancel.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => renderer.RenderAsync(new(notice.ToPrintSource(), Profile()), cancel.Token));
        Assert.Empty(raster.Lines);
    }

    private static PrintSourceDocument Source(string json) => new("DOC", PrintDocumentKind.TransferNotice, 1, json, Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(json))));

    [Fact]
    public async Task Bangkok_timestamp_is_Gregorian_under_Thai_current_culture()
    {
        var previous = System.Globalization.CultureInfo.CurrentCulture;
        try
        {
            System.Globalization.CultureInfo.CurrentCulture = new("th-TH");
            var raster = new CapturingRasterizer(); var document = TransferNoticeDocuments.Create(Context(), [Item()]).Documents[0];
            await new EscPosRasterPayloadRenderer(raster).RenderAsync(new(document.ToPrintSource(), Profile()), default);
            Assert.Contains(raster.Lines, line => line.Text == "เวลา: 05/12/2026 20:14:32");
        }
        finally { System.Globalization.CultureInfo.CurrentCulture = previous; }
    }

    [Fact]
    public void Parser_rejects_conflicting_station_names_in_cashier_snapshot()
    {
        var document = TransferNoticeDocuments.Create(Context(), [Item(), Item("SECOND")]).Documents[0];
        var json = JsonNode.Parse(document.ContentJson)!; json["lines"]![1]!["productionStationName"] = "Other name";
        Assert.Throws<InvalidDataException>(() => TransferNoticeDocuments.Parse(json.ToJsonString()));
    }

    [Fact]
    public void Document_keys_bind_branch_event_and_target_without_separator_collisions()
    {
        var first = TransferNoticeDocuments.Create(Context() with { BranchId = "A:B", TransferEventId = "C" }, [Item()]);
        var second = TransferNoticeDocuments.Create(Context() with { BranchId = "A", TransferEventId = "B:C" }, [Item()]);
        Assert.NotEqual(first.Documents[0].DocumentKey, second.Documents[0].DocumentKey);
        Assert.NotEqual(first.Documents[0].DocumentKey, first.Documents[1].DocumentKey);
        Assert.NotEqual(first.Documents[0].DocumentKey, TransferNoticeDocuments.Create(Context() with { BranchId = "OTHER", TransferEventId = "C" }, [Item()]).Documents[0].DocumentKey);
    }

    [Theory]
    [InlineData("ChangeTable")]
    [InlineData("TransferItems")]
    public async Task Notice_renders_deterministically_with_real_bundled_Thai_fonts(string kind)
    {
        var fonts = Path.Combine(AppContext.BaseDirectory, "Assets", "Fonts", "NotoSansThaiLooped", "2.000");
        using var raster = new SkiaThaiTextRasterizer(Path.Combine(fonts, "NotoSansThaiLooped-Regular.ttf"), Path.Combine(fonts, "NotoSansThaiLooped-Bold.ttf"));
        var renderer = new EscPosRasterPayloadRenderer(raster);
        var item = Item() with { MovedQuantity = kind == "ChangeTable" ? 3 : 1 };
        foreach (var notice in TransferNoticeDocuments.Create(Context(kind), [item]).Documents)
        {
            var first = await renderer.RenderAsync(new(notice.ToPrintSource(), Profile()), default);
            var second = await renderer.RenderAsync(new(notice.ToPrintSource(), Profile()), default);
            Assert.True(first.Bytes.Length > 1000);
            Assert.Equal(first.Sha256, second.Sha256); Assert.Equal(first.Bytes.ToArray(), second.Bytes.ToArray());
        }
    }

    [Fact]
    public async Task Station_render_contains_only_selected_lines_and_cashier_keeps_staff_handoff()
    {
        var plan = TransferNoticeDocuments.Create(Context(), [Item() with { DisplayName = "SELECTED" }, Item("SECOND") with { DisplayName = "UNSELECTED", NotifyQuantity = 0 }]);
        var raster = new CapturingRasterizer(); var renderer = new EscPosRasterPayloadRenderer(raster);
        await renderer.RenderAsync(new(plan.Documents[1].ToPrintSource(), Profile()), default);
        Assert.Contains(raster.Lines, line => line.Text == "SELECTED"); Assert.DoesNotContain(raster.Lines, line => line.Text.Contains("UNSELECTED", StringComparison.Ordinal));
        Assert.DoesNotContain(raster.Lines, line => line.Text.Contains("พนักงานเช็คอาหารดำเนินการ", StringComparison.Ordinal));
        await renderer.RenderAsync(new(plan.Documents[0].ToPrintSource(), Profile()), default);
        Assert.Contains(raster.Lines, line => line.Text == "UNSELECTED");
        Assert.Contains(raster.Lines, line => line.Text == "พนักงานเช็คอาหารดำเนินการ: 1");
    }

    [Fact]
    public void Planning_limits_and_nested_duplicate_members_fail_closed()
    {
        Assert.Throws<InvalidDataException>(() => TransferNoticeDocuments.Create(Context(), Enumerable.Repeat(Item(), 1001).ToArray()));
        Assert.Throws<InvalidDataException>(() => TransferNoticeDocuments.Create(Context(), [Item() with { Options = Enumerable.Repeat(new TransferNoticeOption("Option", 1), 101).ToArray() }]));
        Assert.Throws<InvalidDataException>(() => TransferNoticeDocuments.Create(Context(), [Item() with { DisplayName = new string('x', 257) }]));
        var document = TransferNoticeDocuments.Create(Context(), [Item()]).Documents[0];
        Assert.Throws<InvalidDataException>(() => TransferNoticeDocuments.Parse(document.ContentJson.Replace("\"notifyQuantity\":1", "\"notifyQuantity\":0,\"notifyQuantity\":1", StringComparison.Ordinal)));
    }

    [Theory]
    [InlineData("ChangeTable")]
    [InlineData("TransferItems")]
    public void Missing_required_member_cannot_change_notification_selection_or_movement_kind(string kind)
    {
        var item = Item() with { MovedQuantity = kind == "ChangeTable" ? 3 : 1 };
        var document = TransferNoticeDocuments.Create(Context(kind), [item]).Documents[0];
        var json = JsonNode.Parse(document.ContentJson)!; json.AsObject().Remove("movementKind");
        Assert.Throws<InvalidDataException>(() => TransferNoticeDocuments.Parse(json.ToJsonString()));
        Assert.Equal("TransferNotice", document.ToPrintSource().Kind.ToString());
    }

    private static PrinterProfile Profile() => new("PRINTER", "Cashier", "BRANCH", "Cashier", "printer.invalid", 9100,
        PrinterProtocol.RawTcpEscPos, "epson-tm-t82x-m352a-v1", "Epson", "TM-T82X", null, null, 80, 203, 576,
        PrinterRenderMode.BitmapRaster, PrinterThaiEncodingMode.UnicodeRaster, PrinterStatusMode.Unsupported, true,
        "1D5601", "1B700019FA", null, TimeSpan.FromSeconds(1), TimeSpan.FromSeconds(1), 1, TimeSpan.FromSeconds(1));
    [Fact]
    public async Task Notice_copy_marks_original_snapshot_as_copy_without_operator_identity_or_drawer_pulse()
    {
        var original = TransferNoticeDocuments.Create(Context("ChangeTable"), [Item() with { MovedQuantity = 3 }]).Documents[0].ToPrintSource();
        var capture = new CapturingRasterizer(); var renderer = new EscPosRasterPayloadRenderer(capture);
        var result = await renderer.RenderAsync(new(original with { DocumentId = "COPY", Kind = PrintDocumentKind.TransferNoticeReprint }, Profile()), default);
        Assert.Equal("สำเนา / พิมพ์ซ้ำ", capture.Lines[0].Text);
        Assert.Contains(capture.Lines, line => line.Text == "ใบแจ้งย้ายโต๊ะ");
        Assert.DoesNotContain(capture.Lines, line => line.Text.Contains("EMPLOYEE", StringComparison.Ordinal));
        Assert.False(result.Bytes.Span.IndexOf(new byte[] { 0x1B, 0x70 }) >= 0);
    }

    private sealed class CapturingRasterizer : IEscPosDocumentRasterizer
    {
        public IReadOnlyList<EscPosTextLine> Lines { get; private set; } = [];
        public MonochromeRaster Rasterize(IReadOnlyList<EscPosTextLine> lines, int widthDots, CancellationToken token)
        { Lines = lines.ToArray(); return new(widthDots, 2, new byte[((widthDots + 7) / 8) * 2]); }
    }
}

using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Persistence.Tests;

public sealed partial class SqliteKitchenReprintTests
{
    private static string HistoryCommandId(int number) => $"{number:x8}-1111-1111-1111-111111111111";
    private static KitchenReprintCommand HistoryCommand(int number) => Command(HistoryCommandId(number)) with
    { QueuedAt = Now.AddMinutes(-number), RequesterEmployeeId = "requester-" + number, ApproverEmployeeId = "approver-" + number, DeviceId = "device-" + number };
    private async Task HistoryPrinter() => await Sql("""
        INSERT INTO printer_profiles(printer_id,branch_id,display_name,production_station_id,host,port,protocol,
            compatibility_profile_id,manufacturer,model,paper_width_millimeters,dpi,printable_width_dots,
            render_mode,thai_encoding_mode,status_mode,supports_cash_drawer,cutter_command_hex,
            connect_timeout_ms,send_timeout_ms,maximum_automatic_retries_before_send,automatic_retry_backoff_ms,is_active,updated_at)
        VALUES('printer','branch','Kitchen','station','printer.invalid',9100,'RawTcpEscPos',
            'epson-tm-t82x-m352a-v1','Epson','TM-T82X',80,203,576,'BitmapRaster','UnicodeRaster','Unsupported',0,
            '1D5601',2000,10000,3,1000,1,$time);
        """, ("$time", Now.ToString("O")));
    private async Task HistoryAttempt(string job, int number, string status = "Failed", bool retry = true) => await Sql("""
        INSERT INTO print_attempts(print_attempt_id,print_job_id,printer_id,attempt_number,worker_id,payload_sha256,
            status,automatic_retry_allowed,error_code,started_at,first_byte_at,finished_at)
        VALUES($id,$job,'printer',$number,'PRIVATE-WORKER',$hash,$status,$retry,'PRIVATE-ERROR',$time,$first,$finish);
        UPDATE print_jobs SET attempt_count=max(attempt_count,$number),status=$status WHERE print_job_id=$job;
        """, ("$id", job + ":attempt:" + number), ("$job", job), ("$number", number), ("$hash", new string('A', 64)),
        ("$status", status), ("$retry", retry ? 1 : 0), ("$time", Now.ToString("O")),
        ("$first", status == "Failed" ? DBNull.Value : Now.ToString("O")), ("$finish", Now.ToString("O")));

    [Fact]
    public async Task Reprint_history_pages_all_actors_by_recorded_sequence_and_holds_high_water_without_writes()
    {
        var store = await Seed();
        for (var index = 1; index <= 23; index++) { await store.WriteKitchenReprintAsync("branch", HistoryCommand(index)); }
        var original = await Business(); var bytes = await File.ReadAllBytesAsync(_path);
        var first = (await store.ReadKitchenReprintHistoryAsync("branch", "cash", "source", Now, new()))!;
        Assert.Equal(20, first.Items.Count); Assert.NotNull(first.NextCursor);
        Assert.Equal(HistoryCommandId(23), first.Items[0].Receipt.RequestId);
        Assert.Equal("requester-23", first.Items[0].RequesterEmployeeId); Assert.Equal("approver-23", first.Items[0].ApproverEmployeeId);
        Assert.Equal("device-23", first.Items[0].DeviceId); Assert.Equal(Command().Reason, first.Items[0].Reason);
        Assert.All(first.Items, item => Assert.Equal("PrintQueued", item.Status));
        Assert.Equal(bytes, await File.ReadAllBytesAsync(_path)); Assert.Equal(original, await Business());
        await store.WriteKitchenReprintAsync("branch", HistoryCommand(24));
        var second = (await store.ReadKitchenReprintHistoryAsync("branch", "cash", "source", Now, new(20, first.NextCursor)))!;
        Assert.Null(second.NextCursor); Assert.Equal(new[] { 3, 2, 1 }.Select(HistoryCommandId), second.Items.Select(item => item.Receipt.RequestId));
        Assert.DoesNotContain(second.Items, item => first.Items.Any(old => old.Receipt.RequestId == item.Receipt.RequestId));
        Assert.Equal(HistoryCommandId(24), (await store.ReadKitchenReprintHistoryAsync("branch", "cash", "source", Now, new()))!.Items[0].Receipt.RequestId);
        await Assert.ThrowsAsync<ArgumentException>(() => store.ReadKitchenReprintHistoryAsync("branch", "cash", "source", Now, new(10, first.NextCursor)));
        await Sql("CREATE INDEX fixture_history_schema_change ON kitchen_reprint_requests(created_at);");
        await Assert.ThrowsAsync<ArgumentException>(() => store.ReadKitchenReprintHistoryAsync("branch", "cash", "source", Now, new(20, first.NextCursor)));
    }

    [Fact]
    public async Task Reprint_history_parent_scope_and_cursor_sources_are_bound_and_empty_is_not_missing()
    {
        var store = await Seed();
        Assert.Empty((await store.ReadKitchenReprintHistoryAsync("branch", "cash", "source", Now, new()))!.Items);
        Assert.Null(await store.ReadKitchenReprintHistoryAsync("other", "cash", "source", Now, new()));
        Assert.Null(await store.ReadKitchenReprintHistoryAsync("branch", "missing", "source", Now, new()));
        await Assert.ThrowsAsync<KeyNotFoundException>(() => store.ReadKitchenReprintHistoryAsync("branch", "cash", "foreign", Now, new()));
        var copy = (await store.WriteKitchenReprintAsync("branch", HistoryCommand(1)))!;
        await store.WriteKitchenReprintAsync("branch", HistoryCommand(2));
        var history = (await store.ReadKitchenReprintHistoryAsync("branch", "cash", "source", Now, new(1)))!;
        Assert.NotNull(history.NextCursor);
        await Assert.ThrowsAsync<ArgumentException>(() => store.ReadKitchenReprintHistoryAttemptsAsync("branch", "cash", "source", copy.RequestId, Now, new(1, history.NextCursor)));
        await Assert.ThrowsAsync<KitchenReprintHistoryNotFoundException>(() => store.ReadKitchenReprintHistoryAttemptsAsync("branch", "cash", "source", HistoryCommandId(99), Now, new()));
        Assert.Null(await store.ReadKitchenReprintHistoryAttemptsAsync("other", "cash", "source", copy.RequestId, Now, new()));
    }

    [Fact]
    public async Task Reprint_attempt_pages_preserve_lineage_and_exclude_appends_while_allowing_new_observed_job_state()
    {
        var store = await Seed(); var copy = (await store.WriteKitchenReprintAsync("branch", HistoryCommand(1)))!;
        var other = (await store.WriteKitchenReprintAsync("branch", HistoryCommand(2)))!;
        await HistoryPrinter();
        for (var index = 1; index <= 23; index++) { await HistoryAttempt(copy.ReprintPrintJobId, index); }
        var bytes = await File.ReadAllBytesAsync(_path);
        var first = (await store.ReadKitchenReprintHistoryAttemptsAsync("branch", "cash", "source", copy.RequestId, Now, new()))!;
        Assert.Equal(20, first.Items.Count); Assert.Equal(23, first.Items[0].AttemptNumber);
        Assert.Equal(copy, first.Entry.Receipt); Assert.Equal("Failed", first.Entry.Status); Assert.Equal(23, first.Entry.AttemptCount);
        Assert.DoesNotContain("PRIVATE", JsonSerializer.Serialize(first)); Assert.DoesNotContain("printer.invalid", JsonSerializer.Serialize(first));
        Assert.Equal(bytes, await File.ReadAllBytesAsync(_path));
        await HistoryAttempt(copy.ReprintPrintJobId, 24, "Unknown", false);
        var second = (await store.ReadKitchenReprintHistoryAttemptsAsync("branch", "cash", "source", copy.RequestId, Now, new(20, first.NextCursor)))!;
        Assert.Equal(new[] { 3, 2, 1 }, second.Items.Select(item => item.AttemptNumber)); Assert.Null(second.NextCursor);
        Assert.Equal("Unknown", second.Entry.Status); Assert.Equal(24, second.Entry.AttemptCount);
        Assert.Equal(24, (await store.ReadKitchenReprintHistoryAttemptsAsync("branch", "cash", "source", copy.RequestId, Now, new()))!.Items[0].AttemptNumber);
        await Assert.ThrowsAsync<ArgumentException>(() => store.ReadKitchenReprintHistoryAttemptsAsync("branch", "cash", "source", other.RequestId, Now, new(20, first.NextCursor)));
        await Assert.ThrowsAsync<ArgumentException>(() => store.ReadKitchenReprintHistoryAsync("branch", "cash", "source", Now, new(20, first.NextCursor)));
    }

    [Theory]
    [InlineData("copy-hash")]
    [InlineData("copy-content")]
    [InlineData("audit")]
    [InlineData("receipt")]
    [InlineData("job-type")]
    [InlineData("job-ref")]
    public async Task Reprint_history_rejects_selected_corruption_without_repair(string fault)
    {
        var store = await Seed(); var copy = (await store.WriteKitchenReprintAsync("branch", HistoryCommand(1)))!;
        switch (fault)
        {
            case "copy-hash": await Sql("DROP TRIGGER kitchen_reprint_snapshots_no_update; UPDATE kitchen_reprint_snapshots SET content_sha256=printf('%064d',0);"); break;
            case "copy-content":
                var node = JsonNode.Parse(await Scalar("SELECT content_json FROM kitchen_reprint_snapshots;"))!; node["tableId"] = "REWRITTEN";
                var changed = node.ToJsonString(); await Sql("DROP TRIGGER kitchen_reprint_snapshots_no_update; UPDATE kitchen_reprint_snapshots SET content_json=$json,content_sha256=$hash;",
                    ("$json", changed), ("$hash", Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(changed))))); break;
            case "audit": await Sql("DROP TRIGGER kitchen_reprint_audit_no_update; UPDATE kitchen_reprint_audit SET reason='rewritten';"); break;
            case "receipt": await Sql("DROP TRIGGER kitchen_reprint_requests_no_update; UPDATE kitchen_reprint_requests SET receipt_json=json_set(receipt_json,'$.OrderLineId','other');"); break;
            case "job-type": await Sql("UPDATE print_jobs SET attempt_count=X'3132' WHERE is_reprint=1;"); break;
            case "job-ref": await Sql("DROP TRIGGER print_jobs_kitchen_reprint_update_guard; UPDATE print_jobs SET snapshot_id='wrong' WHERE is_reprint=1;"); break;
        }
        var bytes = await File.ReadAllBytesAsync(_path);
        await Assert.ThrowsAsync<InvalidDataException>(() => store.ReadKitchenReprintHistoryAsync("branch", "cash", "source", Now, new()));
        await Assert.ThrowsAsync<InvalidDataException>(() => store.ReadKitchenReprintHistoryAttemptsAsync("branch", "cash", "source", copy.RequestId, Now, new()));
        Assert.Equal(bytes, await File.ReadAllBytesAsync(_path));
    }

    [Fact]
    public async Task Reprint_attempt_history_rejects_inconsistent_terminal_retry_flags_and_keeps_no_attempt_case_valid()
    {
        var store = await Seed(); var copy = (await store.WriteKitchenReprintAsync("branch", HistoryCommand(1)))!;
        Assert.Empty((await store.ReadKitchenReprintHistoryAttemptsAsync("branch", "cash", "source", copy.RequestId, Now, new()))!.Items);
        await HistoryPrinter(); await HistoryAttempt(copy.ReprintPrintJobId, 1, "Unknown", true);
        await Assert.ThrowsAsync<InvalidDataException>(() => store.ReadKitchenReprintHistoryAttemptsAsync("branch", "cash", "source", copy.RequestId, Now, new()));
    }
}

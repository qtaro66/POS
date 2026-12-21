using System.Security.Claims;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private const string CancelledPrint = "GetCancelledBillHistoryPrintEvidence", CancelledAttempts = "GetCancelledBillHistoryPrintAttempts";
    private static async Task<(string Command, string Snapshot, string Job)> CancelledPrintSubject(Fixture fixture)
    {
        var saved = await CancelledOrdersSetup(fixture);
        return (saved.CommandRequestId, (await fixture.Scalar("SELECT snapshot_id FROM production_order_snapshots LIMIT 1;"))!, (await fixture.Scalar("SELECT print_job_id FROM print_jobs WHERE purpose='KitchenOrder' LIMIT 1;"))!);
    }
    private static Task AddCancelledPrintAttempt(Fixture fixture, int number) => fixture.Execute($$"""
        INSERT INTO print_attempts(print_attempt_id,print_job_id,printer_id,attempt_number,worker_id,payload_sha256,status,
          automatic_retry_allowed,error_code,started_at,first_byte_at,finished_at)
        SELECT 'ATTEMPT-{{number}}',print_job_id,printer_id,{{number}},worker_id,payload_sha256,'Failed',1,error_code,started_at,NULL,finished_at
          FROM print_attempts WHERE print_attempt_id='ATTEMPT-1';
        UPDATE print_jobs SET attempt_count={{number}} WHERE purpose='KitchenOrder';
        """);

    public sealed partial class CancelledReadCases
    {
        [Fact]
        public async Task Cancelled_bill_print_reads_queued_then_unknown_evidence_without_private_fields_or_writes()
        {
            await using var fixture = await Fixture.CreateAsync(); var saved = await CancelledPrintSubject(fixture); await CancelBillPermission(fixture, 4, false);
            var queued = await fixture.Call(CancelledPrint, commandRequestId: saved.Command, snapshotId: saved.Snapshot, principal: HistoryViewer()); Assert.Equal(200, queued.Status); Assert.Equal("PrintQueued", queued.Body.GetProperty("job").GetProperty("status").GetString());
            var empty = await fixture.Call(CancelledAttempts, commandRequestId: saved.Command, snapshotId: saved.Snapshot, printJobId: saved.Job, principal: HistoryViewer()); Assert.Equal(200, empty.Status); Assert.Empty(empty.Body.GetProperty("items").EnumerateArray());
            await SeedObservedAttempt(fixture, saved.Job); var before = await PrintHistoryFingerprint(fixture);
            foreach (var endpoint in new[] { CancelledPrint, CancelledAttempts })
            {
                var result = await fixture.Call(endpoint, commandRequestId: saved.Command, snapshotId: saved.Snapshot, printJobId: saved.Job, principal: HistoryViewer("device"));
                Assert.Equal(200, result.Status); Assert.Equal("no-store", result.CacheControl); Assert.Equal(saved.Command, result.Body.GetProperty("commandRequestId").GetString()); Assert.Equal("Unknown", result.Body.GetProperty("job").GetProperty("status").GetString()); Assert.DoesNotContain("PRIVATE", result.Body.GetRawText()); Assert.DoesNotContain("payload", result.Body.GetRawText(), StringComparison.OrdinalIgnoreCase);
                if (endpoint == CancelledAttempts) Assert.False(Assert.Single(result.Body.GetProperty("items").EnumerateArray()).GetProperty("automaticRetryAllowed").GetBoolean());
            }
            Assert.Equal(before, await PrintHistoryFingerprint(fixture)); Assert.Equal("50", await fixture.Scalar("PRAGMA user_version;"));
        }
        [Fact]
        public async Task Cancelled_bill_print_missing_original_job_is_not_proof_of_success_and_attempt_lookup_is_scoped()
        {
            await using var fixture = await Fixture.CreateAsync(); var saved = await CancelledPrintSubject(fixture);
            Assert.Equal(404, (await fixture.Call(CancelledAttempts, commandRequestId: saved.Command, snapshotId: saved.Snapshot, printJobId: "FOREIGN", principal: HistoryViewer())).Status);
            await fixture.Execute("DELETE FROM print_jobs WHERE purpose='KitchenOrder';"); var before = await PrintHistoryFingerprint(fixture);
            var result = await fixture.Call(CancelledPrint, commandRequestId: saved.Command, snapshotId: saved.Snapshot, principal: HistoryViewer()); Assert.Equal(200, result.Status); Assert.Equal(JsonValueKind.Null, result.Body.GetProperty("job").ValueKind);
            Assert.Equal(404, (await fixture.Call(CancelledAttempts, commandRequestId: saved.Command, snapshotId: saved.Snapshot, printJobId: saved.Job, principal: HistoryViewer())).Status); Assert.Equal(before, await PrintHistoryFingerprint(fixture));
        }
        [Fact]
        public async Task Cancelled_bill_print_attempts_keep_high_water_when_new_attempts_arrive()
        {
            await using var fixture = await Fixture.CreateAsync(); var saved = await CancelledPrintSubject(fixture); await SeedObservedAttempt(fixture, saved.Job); await AddCancelledPrintAttempt(fixture, 2);
            var page = await fixture.Call(CancelledAttempts, commandRequestId: saved.Command, snapshotId: saved.Snapshot, printJobId: saved.Job, query: "?limit=1", principal: HistoryViewer()); Assert.Equal(200, page.Status); Assert.Equal(2, page.Body.GetProperty("items")[0].GetProperty("attemptNumber").GetInt32());
            var cursor = page.Body.GetProperty("nextCursor").GetString()!; await AddCancelledPrintAttempt(fixture, 3);
            var next = await fixture.Call(CancelledAttempts, commandRequestId: saved.Command, snapshotId: saved.Snapshot, printJobId: saved.Job, query: "?limit=1&cursor=" + cursor, principal: HistoryViewer()); Assert.Equal(200, next.Status); Assert.Equal(1, next.Body.GetProperty("items")[0].GetProperty("attemptNumber").GetInt32()); Assert.Equal(JsonValueKind.Null, next.Body.GetProperty("nextCursor").ValueKind); Assert.Equal(3, next.Body.GetProperty("job").GetProperty("attemptCount").GetInt32());
        }
        [Theory]
        [InlineData("BranchId")]
        [InlineData("CommandRequestId")]
        [InlineData("TableSessionId")]
        [InlineData("SnapshotId")]
        [InlineData("PrintJobId")]
        [InlineData("Limit")]
        [InlineData("SchemaCookie")]
        [InlineData("HighWater")]
        [InlineData("AnchorId")]
        [InlineData("Extra")]
        public async Task Cancelled_bill_print_cursor_binds_original_subject_snapshot_job_schema_and_anchors(string field)
        {
            await using var fixture = await Fixture.CreateAsync(); var saved = await CancelledPrintSubject(fixture); await SeedObservedAttempt(fixture, saved.Job); await AddCancelledPrintAttempt(fixture, 2);
            var page = await fixture.Call(CancelledAttempts, commandRequestId: saved.Command, snapshotId: saved.Snapshot, printJobId: saved.Job, query: "?limit=1", principal: HistoryViewer()); var cursor = page.Body.GetProperty("nextCursor").GetString()!;
            var node = JsonNode.Parse(Encoding.UTF8.GetString(Convert.FromBase64String(cursor.Replace('-', '+').Replace('_', '/') + new string('=', (4 - cursor.Length % 4) % 4))))!;
            if (field is "Limit" or "SchemaCookie" or "HighWater") node[field] = 999; else node[field] = "FOREIGN";
            var bad = Convert.ToBase64String(Encoding.UTF8.GetBytes(node.ToJsonString())).TrimEnd('=').Replace('+', '-').Replace('/', '_');
            Assert.Equal(400, (await fixture.Call(CancelledAttempts, commandRequestId: saved.Command, snapshotId: saved.Snapshot, printJobId: saved.Job, query: "?limit=1&cursor=" + bad, principal: HistoryViewer())).Status);
        }
        [Theory]
        [InlineData(CancelledPrint, "?limit=1")]
        [InlineData(CancelledPrint, "?pin=unused")]
        [InlineData(CancelledAttempts, "?limit=0")]
        [InlineData(CancelledAttempts, "?limit=51")]
        [InlineData(CancelledAttempts, "?limit=1&limit=2")]
        [InlineData(CancelledAttempts, "?cursor=")]
        [InlineData(CancelledAttempts, "?cursor=bad")]
        [InlineData(CancelledAttempts, "?source=OTHER")]
        public async Task Cancelled_bill_print_rejects_unbounded_duplicate_private_or_malformed_queries(string endpoint, string query)
        {
            await using var fixture = await Fixture.CreateAsync(); var saved = await CancelledPrintSubject(fixture);
            Assert.Equal(400, (await fixture.Call(endpoint, commandRequestId: saved.Command, snapshotId: saved.Snapshot, printJobId: saved.Job, query: query, principal: HistoryViewer())).Status);
        }
        [Theory]
        [InlineData("root")]
        [InlineData("snapshot")]
        [InlineData("job")]
        [InlineData("reprint")]
        [InlineData("attempt-retry")]
        [InlineData("attempt-number")]
        [InlineData("attempt-time")]
        public async Task Cancelled_bill_print_fails_closed_for_corrupt_subject_job_and_selected_attempt_without_repairs(string fault)
        {
            await using var fixture = await Fixture.CreateAsync(); var saved = await CancelledPrintSubject(fixture); await SeedObservedAttempt(fixture, saved.Job);
            await fixture.Execute("DROP TRIGGER print_attempt_terminal_immutable; DROP TRIGGER print_jobs_snapshot_update_guard; DROP TRIGGER print_jobs_kitchen_reprint_update_guard;");
            if (fault == "root") await fixture.Execute("DROP TRIGGER cancel_bill_no_update; UPDATE cancel_bill_commands SET evidence_sha256='PRIVATE-BAD';");
            if (fault == "snapshot") await fixture.Execute("UPDATE production_order_snapshots SET content_sha256='AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';");
            if (fault == "job") await fixture.Execute("UPDATE print_jobs SET target_station='FOREIGN' WHERE purpose='KitchenOrder';");
            if (fault == "reprint") await fixture.Execute("UPDATE print_jobs SET is_reprint=1 WHERE purpose='KitchenOrder';");
            if (fault == "attempt-retry") await fixture.Execute("UPDATE print_attempts SET automatic_retry_allowed=1;");
            if (fault == "attempt-number") await fixture.Execute("UPDATE print_jobs SET attempt_count=0 WHERE purpose='KitchenOrder';");
            if (fault == "attempt-time") await fixture.Execute("UPDATE print_attempts SET finished_at='PRIVATE-BAD';");
            var endpoint = fault.StartsWith("attempt-", StringComparison.Ordinal) ? CancelledAttempts : CancelledPrint; var before = await PrintHistoryFingerprint(fixture);
            Assert.Equal(404, (await fixture.Call(endpoint, commandRequestId: saved.Command, snapshotId: saved.Snapshot, printJobId: saved.Job, principal: HistoryViewer("branch"))).Status);
            var result = await fixture.Call(endpoint, commandRequestId: saved.Command, snapshotId: saved.Snapshot, printJobId: saved.Job, principal: HistoryViewer()); Assert.Equal(503, result.Status); Assert.DoesNotContain("PRIVATE", result.Body.GetRawText()); Assert.Equal(before, await PrintHistoryFingerprint(fixture));
        }
        [Theory]
        [InlineData(CancelledPrint)]
        [InlineData(CancelledAttempts)]
        public async Task Cancelled_bill_print_requires_pc_https_and_valid_scoped_subject(string endpoint)
        {
            await using var fixture = await Fixture.CreateAsync(); var saved = await CancelledPrintSubject(fixture);
            Assert.Equal(401, (await fixture.Call(endpoint, commandRequestId: saved.Command, snapshotId: saved.Snapshot, printJobId: saved.Job, principal: new ClaimsPrincipal())).Status);
            Assert.Equal(403, (await fixture.Call(endpoint, commandRequestId: saved.Command, snapshotId: saved.Snapshot, printJobId: saved.Job, principal: LifecyclePrincipal("Mobile"))).Status);
            Assert.Equal(400, (await fixture.Call(endpoint, commandRequestId: saved.Command, snapshotId: saved.Snapshot, printJobId: saved.Job, principal: HistoryViewer(), https: false)).Status);
            Assert.Equal(404, (await fixture.Call(endpoint, commandRequestId: saved.Command, snapshotId: "OTHER", printJobId: saved.Job, principal: HistoryViewer())).Status);
            Assert.Equal(404, (await fixture.Call(endpoint, commandRequestId: Guid.NewGuid().ToString("D"), snapshotId: saved.Snapshot, printJobId: saved.Job, principal: HistoryViewer())).Status);
        }
        [Fact]
        public async Task Cancelled_bill_print_validates_lookahead_and_cursor_anchor_existence()
        {
            await using var fixture = await Fixture.CreateAsync(); var saved = await CancelledPrintSubject(fixture); await SeedObservedAttempt(fixture, saved.Job); await AddCancelledPrintAttempt(fixture, 2);
            await fixture.Execute("DROP TRIGGER print_attempt_terminal_immutable;");
            var page = await fixture.Call(CancelledAttempts, commandRequestId: saved.Command, snapshotId: saved.Snapshot, printJobId: saved.Job, query: "?limit=1", principal: HistoryViewer()); var cursor = page.Body.GetProperty("nextCursor").GetString()!;
            await fixture.Execute("UPDATE print_attempts SET automatic_retry_allowed=1 WHERE attempt_number=1;");
            Assert.Equal(503, (await fixture.Call(CancelledAttempts, commandRequestId: saved.Command, snapshotId: saved.Snapshot, printJobId: saved.Job, query: "?limit=1", principal: HistoryViewer())).Status);
            await fixture.Execute("DELETE FROM print_attempts WHERE attempt_number=2;");
            Assert.Equal(400, (await fixture.Call(CancelledAttempts, commandRequestId: saved.Command, snapshotId: saved.Snapshot, printJobId: saved.Job, query: "?limit=1&cursor=" + cursor, principal: HistoryViewer())).Status);
        }

    }
}

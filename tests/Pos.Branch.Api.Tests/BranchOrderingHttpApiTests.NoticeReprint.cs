using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Data.Sqlite;
using Pos.Branch.Api.Printing;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Printing.Abstractions;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private const string NoticeCopyId = "11111111-2222-4333-8444-555555555555";
    private static object NoticeCopyRequest(string id = NoticeCopyId) => new
    {
        schemaVersion = 1,
        commandRequestId = id,
        reason = "Operator inspected printer",
        printerInspected = true,
        duplicateRiskAccepted = true
    };
    private static async Task<string> SetupUnknownNotice(Fixture fixture)
    {
        await CaptureRuntimeNotices(fixture); await SeedRecoveryCashier(fixture);
        using var provider = RecoveryProvider(fixture, new RecoveryRenderer(), new RecoveryAdapter(after: (_, _, _) => throw new IOException("Synthetic")), new RecoveryClock(), "NOTICE-CASHIER");
        await RecoveryCycle(provider, "NOTICE-CASHIER"); return await InspectionCashierJob(fixture);
    }

    [Fact]
    public async Task Notice_copy_without_pin_queues_new_bound_job_and_audit_then_replays_and_dispatches_without_mutating_original()
    {
        await using var fixture = await Fixture.CreateAsync(); var original = await SetupUnknownNotice(fixture);
        var business = await RecoveryBusinessSnapshot(fixture);
        var first = await fixture.Call("QueueTransferNoticeReprint", NoticeCopyRequest(), routeValue: "MOVE-1", printJobId: original, principal: CancelPaymentPrincipal());
        Assert.Equal(200, first.Status); Assert.Equal("no-store", first.CacheControl);
        var copy = first.Body.GetProperty("reprintPrintJobId").GetString()!; Assert.NotEqual(original, copy);
        Assert.Equal(first.Body.GetRawText(), (await fixture.Call("QueueTransferNoticeReprint", NoticeCopyRequest(), routeValue: "MOVE-1", printJobId: original, principal: CancelPaymentPrincipal())).Body.GetRawText());
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_reprints;"));
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_reprint_audit WHERE employee_id='EMP-1' AND resolution='DuplicateRiskAccepted';"));
        Assert.Equal("Unknown", await fixture.Scalar($"SELECT status FROM transfer_notice_outbox WHERE print_job_id='{original}';"));
        Assert.Equal(business, await RecoveryBusinessSnapshot(fixture));
        var status = await fixture.Call("GetBranchTableChangeNotices", routeValue: "MOVE-1", principal: CancelPaymentPrincipal());
        Assert.Equal(2, status.Body.GetProperty("jobs").GetArrayLength());
        var source = await new SqliteTransferNoticeContentSource(fixture.Path).ReadAsync("BRANCH-01", copy);
        Assert.NotNull(source); Assert.Equal(PrintDocumentKind.TransferNoticeReprint, source.Kind);
        Assert.Equal((await new SqliteTransferNoticeContentSource(fixture.Path).ReadAsync("BRANCH-01", original))!.ContentJson, source.ContentJson);
        using var restarted = RecoveryProvider(fixture, new RecoveryRenderer(), new RecoveryAdapter(), new RecoveryClock(), "NOTICE-CASHIER");
        Assert.Equal(PrintPollingCycleDisposition.Processed, (await RecoveryCycle(restarted, "NOTICE-CASHIER")).Disposition);
        Assert.Equal(PrintPollingCycleDisposition.NoWork, (await RecoveryCycle(restarted, "NOTICE-CASHIER")).Disposition);
        var recovered = await fixture.Call("GetTransferNoticeReprint", routeValue: NoticeCopyId, principal: CancelPaymentPrincipal());
        Assert.Equal(200, recovered.Status); Assert.Equal("PrintDispatched", recovered.Body.GetProperty("status").GetString());
        Assert.Equal(copy, recovered.Body.GetProperty("receipt").GetProperty("reprintPrintJobId").GetString());
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_attempts WHERE status='Unknown';"));
    }

    [Theory]
    [InlineData("printerInspected", "false")]
    [InlineData("duplicateRiskAccepted", "false")]
    [InlineData("reason", "\" \"")]
    [InlineData("pin", "\"PRIVATE\"")]
    [InlineData("commandRequestId", "\"not-uuid\"")]
    [InlineData("schemaVersion", "2")]
    public async Task Notice_copy_requires_operator_evidence_and_rejects_pin_or_invalid_contract(string field, string json)
    {
        await using var fixture = await Fixture.CreateAsync(); var original = await SetupUnknownNotice(fixture);
        var body = JsonSerializer.SerializeToNode(NoticeCopyRequest())!; body[field] = JsonNode.Parse(json);
        Assert.Equal(400, (await fixture.Call("QueueTransferNoticeReprint", body, routeValue: "MOVE-1", printJobId: original, principal: CancelPaymentPrincipal())).Status);
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_reprints;"));
    }

    [Fact]
    public async Task Notice_copy_duplicate_fields_and_changed_binding_are_not_replayed()
    {
        await using var fixture = await Fixture.CreateAsync(); var original = await SetupUnknownNotice(fixture);
        var raw = JsonSerializer.Serialize(NoticeCopyRequest()).Replace("\"schemaVersion\":1", "\"schemaVersion\":1,\"schemaVersion\":1");
        Assert.Equal(400, (await fixture.Call("QueueTransferNoticeReprint", rawJson: raw, routeValue: "MOVE-1", printJobId: original, principal: CancelPaymentPrincipal())).Status);
        Assert.Equal(200, (await fixture.Call("QueueTransferNoticeReprint", NoticeCopyRequest(), routeValue: "MOVE-1", printJobId: original, principal: CancelPaymentPrincipal())).Status);
        var changed = JsonSerializer.SerializeToNode(NoticeCopyRequest())!; changed["reason"] = "Different intent";
        Assert.Equal(409, (await fixture.Call("QueueTransferNoticeReprint", changed, routeValue: "MOVE-1", printJobId: original, principal: CancelPaymentPrincipal())).Status);
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_reprint_audit;"));
    }

    [Fact]
    public async Task Notice_copy_guards_auth_role_https_scope_and_owner_recovery_without_extra_permission()
    {
        await using var fixture = await Fixture.CreateAsync(); var original = await SetupUnknownNotice(fixture);
        Assert.Equal(403, (await fixture.Call("QueueTransferNoticeReprint", NoticeCopyRequest(), routeValue: "MOVE-1", printJobId: original, principal: CancelPaymentPrincipal("Mobile"))).Status);
        Assert.Equal(401, (await fixture.Call("QueueTransferNoticeReprint", NoticeCopyRequest(), routeValue: "MOVE-1", printJobId: original, principal: new System.Security.Claims.ClaimsPrincipal())).Status);
        Assert.Equal(400, (await fixture.Call("QueueTransferNoticeReprint", NoticeCopyRequest(), routeValue: "MOVE-1", printJobId: original, principal: CancelPaymentPrincipal(), https: false)).Status);
        Assert.Equal(404, (await fixture.Call("QueueTransferNoticeReprint", NoticeCopyRequest(), routeValue: "MOVE-1", printJobId: original, principal: CancelPaymentPrincipal(branch: "BRANCH-02"))).Status);
        Assert.Equal(404, (await fixture.Call("QueueTransferNoticeReprint", NoticeCopyRequest(), routeValue: "OTHER", printJobId: original, principal: CancelPaymentPrincipal())).Status);
        Assert.Equal(200, (await fixture.Call("QueueTransferNoticeReprint", NoticeCopyRequest(), routeValue: "MOVE-1", printJobId: original, principal: CancelPaymentPrincipal())).Status);
        var other = CancelPaymentPrincipal();
        var identity = (System.Security.Claims.ClaimsIdentity)other.Identities.First();
        identity.RemoveClaim(identity.FindFirst(Pos.Branch.Api.Security.BranchPosClaimTypes.EmployeeId)!);
        identity.AddClaim(new(Pos.Branch.Api.Security.BranchPosClaimTypes.EmployeeId, "OTHER"));
        Assert.Equal(404, (await fixture.Call("GetTransferNoticeReprint", routeValue: NoticeCopyId, principal: other)).Status);
        Assert.Equal(200, (await fixture.Call("GetTransferNoticeReprint", routeValue: NoticeCopyId, principal: CancelPaymentPrincipal())).Status);
    }

    [Theory]
    [InlineData("PrintQueued")]
    [InlineData("Failed")]
    [InlineData("PrintDispatched")]
    public async Task Notice_copy_only_accepts_original_unknown_jobs(string state)
    {
        await using var fixture = await Fixture.CreateAsync(); var original = await SetupUnknownNotice(fixture);
        await fixture.Execute($"UPDATE transfer_notice_outbox SET status='{state}' WHERE print_job_id='{original}';");
        Assert.Equal(409, (await fixture.Call("QueueTransferNoticeReprint", NoticeCopyRequest(), routeValue: "MOVE-1", printJobId: original, principal: CancelPaymentPrincipal())).Status);
    }

    [Fact]
    public async Task Notice_copy_audit_fault_rolls_back_and_audit_and_intent_are_immutable()
    {
        await using var fixture = await Fixture.CreateAsync(); var original = await SetupUnknownNotice(fixture);
        await fixture.Execute("CREATE TRIGGER fail_notice_audit BEFORE INSERT ON transfer_notice_reprint_audit BEGIN SELECT RAISE(ABORT,'Synthetic'); END;");
        Assert.Equal(503, (await fixture.Call("QueueTransferNoticeReprint", NoticeCopyRequest(), routeValue: "MOVE-1", printJobId: original, principal: CancelPaymentPrincipal())).Status);
        Assert.Equal("2", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_outbox;"));
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_reprints;"));
        await fixture.Execute("DROP TRIGGER fail_notice_audit;");
        Assert.Equal(200, (await fixture.Call("QueueTransferNoticeReprint", NoticeCopyRequest(), routeValue: "MOVE-1", printJobId: original, principal: CancelPaymentPrincipal())).Status);
        await Assert.ThrowsAsync<SqliteException>(() => fixture.Execute("UPDATE transfer_notice_reprints SET reason='Changed';"));
        await Assert.ThrowsAsync<SqliteException>(() => fixture.Execute("DELETE FROM transfer_notice_reprint_audit;"));
    }

    [Fact]
    public async Task Notice_copy_migration_from_44_preserves_originals_and_is_idempotent()
    {
        await using var fixture = await Fixture.CreateAsync(keepWalAlive: false); var original = await SetupUnknownNotice(fixture);
        await fixture.Execute("DROP TABLE transfer_notice_reprint_audit; DROP TABLE transfer_notice_reprints; PRAGMA user_version=44;");
        Assert.False(SqliteBranchOrderingReadinessProbe.IsReady(fixture.Path));
        await new SqliteTableSessionCommandStore(fixture.Path).InitializeAsync(); await new SqliteTableSessionCommandStore(fixture.Path).InitializeAsync();
        Assert.Equal("50", await fixture.Scalar("PRAGMA user_version;")); Assert.True(SqliteBranchOrderingReadinessProbe.IsReady(fixture.Path));
        Assert.Equal("Unknown", await fixture.Scalar($"SELECT status FROM transfer_notice_outbox WHERE print_job_id='{original}';"));
    }

    [Fact]
    public async Task Notice_copy_parallel_replays_have_one_job_and_copies_cannot_be_used_as_originals()
    {
        await using var fixture = await Fixture.CreateAsync(); var original = await SetupUnknownNotice(fixture);
        var start = RecoverySignal();
        var first = Task.Run(async () => { await start.Task; return await fixture.Call("QueueTransferNoticeReprint", NoticeCopyRequest(), routeValue: "MOVE-1", printJobId: original, principal: CancelPaymentPrincipal()); });
        var second = Task.Run(async () => { await start.Task; return await fixture.Call("QueueTransferNoticeReprint", NoticeCopyRequest(), routeValue: "MOVE-1", printJobId: original, principal: CancelPaymentPrincipal()); });
        start.SetResult(); var results = await Task.WhenAll(first, second);
        Assert.All(results, result => Assert.Equal(200, result.Status)); Assert.Equal(results[0].Body.GetRawText(), results[1].Body.GetRawText());
        var copy = results[0].Body.GetProperty("reprintPrintJobId").GetString();
        Assert.Equal(404, (await fixture.Call("QueueTransferNoticeReprint", NoticeCopyRequest("aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"), routeValue: "MOVE-1", printJobId: copy, principal: CancelPaymentPrincipal())).Status);
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_reprints;"));
    }

    [Fact]
    public async Task Notice_copy_corrupt_audit_fails_closed_for_recovery_replay_and_transport_without_repair()
    {
        await using var fixture = await Fixture.CreateAsync(); var original = await SetupUnknownNotice(fixture);
        Assert.Equal(200, (await fixture.Call("QueueTransferNoticeReprint", NoticeCopyRequest(), routeValue: "MOVE-1", printJobId: original, principal: CancelPaymentPrincipal())).Status);
        await fixture.Execute("DROP TRIGGER notice_reprint_audit_no_update; UPDATE transfer_notice_reprint_audit SET employee_id='PRIVATE-corrupt';");
        var status = await fixture.Call("GetTransferNoticeReprint", routeValue: NoticeCopyId, principal: CancelPaymentPrincipal());
        Assert.Equal(503, status.Status); Assert.DoesNotContain("PRIVATE", status.Body.GetRawText());
        Assert.Equal(503, (await fixture.Call("QueueTransferNoticeReprint", NoticeCopyRequest(), routeValue: "MOVE-1", printJobId: original, principal: CancelPaymentPrincipal())).Status);
        var adapter = new RecoveryAdapter(); using var runtime = RecoveryProvider(fixture, new RecoveryRenderer(), adapter, new RecoveryClock(), "NOTICE-CASHIER");
        Assert.Equal(PrintPollingCycleDisposition.Blocked, (await RecoveryCycle(runtime, "NOTICE-CASHIER")).Disposition);
        Assert.Empty(adapter.Calls); Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_attempts;"));
        Assert.Equal("PRIVATE-corrupt", await fixture.Scalar("SELECT employee_id FROM transfer_notice_reprint_audit;"));
    }

    [Fact]
    public async Task Notice_copy_keeps_original_source_after_current_menu_routing_and_order_notes_change()
    {
        await using var fixture = await Fixture.CreateAsync(); var original = await SetupUnknownNotice(fixture);
        var before = (await new SqliteTransferNoticeContentSource(fixture.Path).ReadAsync("BRANCH-01", original))!;
        var accepted = await fixture.Call("QueueTransferNoticeReprint", NoticeCopyRequest(), routeValue: "MOVE-1", printJobId: original, principal: CancelPaymentPrincipal());
        await fixture.Execute("UPDATE master_data_sellable_items SET production_station_id='CHANGED',display_name='CHANGED'; UPDATE order_lines SET comment='LATER';");
        var copy = await new SqliteTransferNoticeContentSource(fixture.Path).ReadAsync("BRANCH-01", accepted.Body.GetProperty("reprintPrintJobId").GetString()!);
        Assert.NotNull(copy); Assert.Equal(before.ContentJson, copy.ContentJson); Assert.Equal(before.ContentSha256, copy.ContentSha256);
        Assert.Equal(PrintDocumentKind.TransferNoticeReprint, copy.Kind);
    }
}

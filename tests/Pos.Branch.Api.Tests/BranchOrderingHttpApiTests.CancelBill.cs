using System.Security.Claims;
using System.Text.Json;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Contracts.Ordering;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private static async Task<BranchCancelBillCommand> CancelBillSetup(Fixture fixture)
    {
        await DraftPriceSetup(fixture); await CancelBillPermission(fixture);
        return new(1, Guid.NewGuid().ToString("D"), "SESSION-1", 1, null);
    }
    private static async Task CancelBillPermission(Fixture fixture, int revision = 3, bool allowed = true, bool active = true)
    {
        using var content = new MemoryStream(JsonSerializer.SerializeToUtf8Bytes(new { schemaVersion = 1, branchId = "BRANCH-01", revision, employees = new[] { new { employeeId = "EMP-2", active, setSoldOut = false, cancelBill = allowed } } }));
        Assert.True(await fixture.Permissions.ApplyAsync(content, default));
    }
    private static string CancelBillJson(BranchCancelBillCommand command, string pin = "111111") => JsonSerializer.Serialize(new { command, pin }, JsonSerializerOptions.Web);

    [Fact]
    public async Task Cancel_bill_is_immutable_audited_available_read_only_recoverable_and_does_not_close_a_replacement_session()
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await CancelBillSetup(fixture);
        var accepted = await fixture.Call("CancelBranchBill", rawJson: CancelBillJson(command), principal: LifecyclePrincipal()); Assert.Equal(200, accepted.Status); Assert.Equal("no-store", accepted.CacheControl);
        Assert.Equal("Cancelled", accepted.Body.GetProperty("status").GetString()); Assert.Equal("EMP-2", accepted.Body.GetProperty("approverEmployeeId").GetString()); Assert.Equal("EMP-1", accepted.Body.GetProperty("requesterEmployeeId").GetString());
        Assert.Equal("Cancelled", await fixture.Scalar("SELECT status FROM table_sessions;")); Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM table_session_audit WHERE action='CancelBill' AND previous_status='Ordering' AND current_status='Cancelled' AND reason IS NULL;"));
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM cloud_sync_outbox WHERE action='CancelBill';")); Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM print_jobs;")); Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM cash_sales;"));
        Assert.Equal(200, (await fixture.Call("OpenBranchTable", Open("REOPEN", "SESSION-2", "A01"))).Status);
        Assert.Equal(accepted.Body.GetRawText(), (await fixture.Call("CancelBranchBill", rawJson: CancelBillJson(command), principal: LifecyclePrincipal())).Body.GetRawText()); Assert.Equal("Ordering", await fixture.Scalar("SELECT status FROM table_sessions WHERE table_session_id='SESSION-2';"));
        await CancelBillPermission(fixture, 4, false);
        Assert.Equal(403, (await fixture.Call("CancelBranchBill", rawJson: CancelBillJson(command), principal: LifecyclePrincipal())).Status);
        Assert.Equal(accepted.Body.GetRawText(), (await fixture.Call("GetBranchBillCancellation", commandRequestId: command.CommandRequestId, principal: LifecyclePrincipal())).Body.GetRawText());
        var restored = await new SqliteTableSessionCommandStore(fixture.Path).ReadCancelBillAsync("BRANCH-01", "DEV-1", "EMP-1", command.CommandRequestId); Assert.Equal(command, restored!.Command);
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM cancel_bill_commands;")); Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM cancel_bill_commands WHERE evidence_json LIKE '%111111%';"));
        await Assert.ThrowsAsync<Microsoft.Data.Sqlite.SqliteException>(() => fixture.Execute("UPDATE cancel_bill_commands SET created_at='bad';")); await Assert.ThrowsAsync<Microsoft.Data.Sqlite.SqliteException>(() => fixture.Execute("DELETE FROM cancel_bill_commands;"));
    }
    [Theory]
    [InlineData("PaymentPending")]
    [InlineData("PaymentInProgress")]
    [InlineData("PartiallyPaid")]
    [InlineData("Completed")]
    [InlineData("Cancelled")]
    [InlineData("Closed")]
    public async Task Cancel_bill_rejects_every_non_ordering_state_without_any_cancellation_fact(string state)
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await CancelBillSetup(fixture); await fixture.Execute($"UPDATE table_sessions SET status='{state}';");
        var result = await fixture.Call("CancelBranchBill", rawJson: CancelBillJson(command), principal: LifecyclePrincipal()); Assert.Equal(409, result.Status); Assert.Equal("InvalidTableSessionState", result.Body.GetProperty("errorCode").GetString()); Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM cancel_bill_commands;")); Assert.Equal("1", await fixture.Scalar("SELECT version FROM table_sessions;"));
    }
    [Fact]
    public async Task Cancel_bill_blocks_active_even_zero_price_items_and_only_finalizes_after_explicit_item_cancellation()
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await CancelBillSetup(fixture); Assert.Equal(200, (await fixture.Call("SubmitBranchOrder", Submit("ITEMS"))).Status);
        var version = long.Parse((await fixture.Scalar("SELECT version FROM table_sessions;"))!, System.Globalization.CultureInfo.InvariantCulture); command = command with { ExpectedVersion = version };
        await fixture.Execute("UPDATE order_lines SET unit_price='0';");
        var rejected = await fixture.Call("CancelBranchBill", rawJson: CancelBillJson(command), principal: LifecyclePrincipal()); Assert.Equal(409, rejected.Status); Assert.Equal("BillRequiresItemCancellation", rejected.Body.GetProperty("errorCode").GetString());
        var history = await fixture.Scalar("SELECT group_concat(content_json) FROM production_order_snapshots;");
        // Fixture represents a completed D06 flow; this test never invokes physical inspection printing.
        await fixture.Execute("UPDATE order_lines SET status='Cancelled',active_quantity=0;");
        var result = await fixture.Call("CancelBranchBill", rawJson: CancelBillJson(command), principal: LifecyclePrincipal()); Assert.Equal(200, result.Status); Assert.True(result.Body.GetProperty("historicalLineCount").GetInt32() > 0);
        Assert.Equal(history, await fixture.Scalar("SELECT group_concat(content_json) FROM production_order_snapshots;")); Assert.Equal("Cancelled", await fixture.Scalar("SELECT status FROM order_lines LIMIT 1;"));
    }
    [Theory]
    [InlineData("invalid-pin")]
    [InlineData("permission")]
    [InlineData("inactive")]
    [InlineData("mobile")]
    [InlineData("anonymous")]
    public async Task Cancel_bill_requires_fresh_active_permission_pin_and_pc_identity(string fault)
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await CancelBillSetup(fixture);
        if (fault is "permission" or "inactive") await CancelBillPermission(fixture, 4, fault != "permission", fault != "inactive");
        var principal = fault == "anonymous" ? new ClaimsPrincipal() : LifecyclePrincipal(fault == "mobile" ? "Mobile" : "PcPos");
        var result = await fixture.Call("CancelBranchBill", rawJson: CancelBillJson(command, fault == "invalid-pin" ? "bad" : "111111"), principal: principal);
        Assert.Equal(fault is "anonymous" or "invalid-pin" ? 401 : 403, result.Status); Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM cancel_bill_commands;"));
    }
    [Theory]
    [InlineData("hash")]
    [InlineData("audit")]
    [InlineData("receipt")]
    [InlineData("cloud")]
    public async Task Cancel_bill_recovery_hides_foreign_owner_before_rejecting_corrupt_evidence(string fault)
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await CancelBillSetup(fixture); Assert.Equal(200, (await fixture.Call("CancelBranchBill", rawJson: CancelBillJson(command), principal: LifecyclePrincipal())).Status);
        if (fault == "hash") await fixture.Execute("DROP TRIGGER cancel_bill_no_update; UPDATE cancel_bill_commands SET evidence_sha256='bad';");
        if (fault == "audit") await fixture.Execute("DELETE FROM table_session_audit WHERE action='CancelBill';");
        if (fault == "receipt") await fixture.Execute($"DELETE FROM command_receipts WHERE request_id='{command.CommandRequestId}';");
        if (fault == "cloud") await fixture.Execute("DELETE FROM cloud_sync_outbox WHERE action='CancelBill';");
        var foreign = LifecyclePrincipal(); var identity = (ClaimsIdentity)foreign.Identity!; identity.RemoveClaim(identity.FindFirst(Pos.Branch.Api.Security.BranchPosClaimTypes.EmployeeId)!); identity.AddClaim(new(Pos.Branch.Api.Security.BranchPosClaimTypes.EmployeeId, "EMP-3"));
        Assert.Equal(404, (await fixture.Call("GetBranchBillCancellation", commandRequestId: command.CommandRequestId, principal: foreign)).Status);
        Assert.Equal(503, (await fixture.Call("GetBranchBillCancellation", commandRequestId: command.CommandRequestId, principal: LifecyclePrincipal())).Status);
    }
    [Fact]
    public async Task Cancel_bill_rolls_back_all_facts_when_final_permission_check_or_storage_write_fails()
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await CancelBillSetup(fixture); var store = new SqliteTableSessionCommandStore(fixture.Path); var calls = 0;
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() => store.CancelBillAsync("BRANCH-01", "DEV-1", "EMP-1", "EMP-2", command, DateTimeOffset.UtcNow, () => ++calls == 1));
        Assert.Equal("Ordering", await fixture.Scalar("SELECT status FROM table_sessions;")); Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM cancel_bill_commands;"));
        await fixture.Execute("CREATE TRIGGER fail_cancel_cloud BEFORE INSERT ON cloud_sync_outbox WHEN NEW.action='CancelBill' BEGIN SELECT RAISE(ABORT,'fixture rollback'); END;");
        Assert.Equal(503, (await fixture.Call("CancelBranchBill", rawJson: CancelBillJson(command), principal: LifecyclePrincipal())).Status); Assert.Equal("1", await fixture.Scalar("SELECT version FROM table_sessions;")); Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM table_session_audit WHERE action='CancelBill';"));
    }
    [Fact]
    public async Task Cancel_bill_upgrade_from_49_is_additive_idempotent_and_orders_do_not_replay_cancellation_ids()
    {
        await using var fixture = await Fixture.CreateAsync(keepWalAlive: false); var command = await CancelBillSetup(fixture); await fixture.Execute("DROP TABLE cancel_bill_commands; PRAGMA user_version=49;");
        Assert.False(SqliteBranchOrderingReadinessProbe.IsReady(fixture.Path)); var store = new SqliteTableSessionCommandStore(fixture.Path); await store.InitializeAsync(); await store.InitializeAsync(); Assert.True(SqliteBranchOrderingReadinessProbe.IsReady(fixture.Path)); Assert.Equal("50", await fixture.Scalar("PRAGMA user_version;"));
        Assert.Equal(200, (await fixture.Call("CancelBranchBill", rawJson: CancelBillJson(command), principal: LifecyclePrincipal())).Status);
        Assert.Equal(409, (await fixture.Call("SubmitBranchOrder", Submit(command.CommandRequestId))).Status);
        Assert.Equal(409, (await fixture.Call("CancelBranchBill", rawJson: CancelBillJson(command with { Reason = "Changed" }), principal: LifecyclePrincipal())).Status);
    }
    [Theory]
    [InlineData("CancellationRequested")]
    [InlineData("ProductionStatusChecking")]
    [InlineData("StatusRecorded")]
    [InlineData("payment")]
    public async Task Cancel_bill_requires_closed_inspections_and_no_effective_payment_even_when_projection_is_empty(string fault)
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await CancelBillSetup(fixture);
        if (fault == "payment") await fixture.Execute("INSERT INTO cash_sales VALUES('BRANCH-01','PAID','SESSION-1','{}','{}');");
        else await fixture.Execute($"INSERT INTO cancellation_requests VALUES('BRANCH-01','CHECK','SESSION-1','{fault}');");
        var result = await fixture.Call("CancelBranchBill", rawJson: CancelBillJson(command), principal: LifecyclePrincipal()); Assert.Equal(409, result.Status); Assert.Equal(fault == "payment" ? "BillHasEffectivePayment" : "OpenCancellationRequest", result.Body.GetProperty("errorCode").GetString()); Assert.Equal("Ordering", await fixture.Scalar("SELECT status FROM table_sessions;")); Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM cancel_bill_commands;"));
    }
    [Fact]
    public async Task Cancel_bill_guards_http_contract_https_query_ids_stale_version_and_missing_session()
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await CancelBillSetup(fixture);
        foreach (var invalid in new[] { command with { SchemaVersion = 2 }, command with { CommandRequestId = "bad" }, command with { TableSessionId = " padded " }, command with { ExpectedVersion = 0 }, command with { Reason = " padded " }, command with { Reason = "new\nline" } })
            Assert.Equal(400, (await fixture.Call("CancelBranchBill", rawJson: CancelBillJson(invalid), principal: LifecyclePrincipal())).Status);
        var raw = CancelBillJson(command);
        Assert.Equal(400, (await fixture.Call("CancelBranchBill", rawJson: raw.Replace("\"schemaVersion\":1", "\"schemaVersion\":1,\"schemaVersion\":1", StringComparison.Ordinal), principal: LifecyclePrincipal())).Status);
        Assert.Equal(400, (await fixture.Call("CancelBranchBill", rawJson: raw, principal: LifecyclePrincipal(), https: false)).Status);
        Assert.Equal(400, (await fixture.Call("CancelBranchBill", rawJson: raw, principal: LifecyclePrincipal(), query: "?pin=not-used")).Status);
        foreach (var changed in new[] { command with { ExpectedVersion = 2 }, command with { TableSessionId = "MISSING" } }) Assert.Equal(409, (await fixture.Call("CancelBranchBill", rawJson: CancelBillJson(changed), principal: LifecyclePrincipal())).Status);
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM cancel_bill_commands;"));
    }
    [Fact]
    public async Task Cancel_bill_race_with_order_commits_only_one_without_discarding_any_accepted_line()
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await CancelBillSetup(fixture); var start = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var cancel = Task.Run(async () => { await start.Task; return await fixture.Call("CancelBranchBill", rawJson: CancelBillJson(command), principal: LifecyclePrincipal()); });
        var submit = Task.Run(async () => { await start.Task; return await fixture.Call("SubmitBranchOrder", Submit("RACE-ORDER")); }); start.SetResult(); var results = await Task.WhenAll(cancel, submit);
        Assert.Single(results, r => r.Status == 200); Assert.Single(results, r => r.Status == 409); var cancelled = results[0].Status == 200;
        Assert.Equal(cancelled ? "Cancelled" : "Ordering", await fixture.Scalar("SELECT status FROM table_sessions;")); Assert.Equal(cancelled ? "0" : "2", await fixture.Scalar("SELECT COUNT(*) FROM order_lines;"));
        Assert.Equal(cancelled ? "1" : "0", await fixture.Scalar("SELECT COUNT(*) FROM cancel_bill_commands;"));
    }
}

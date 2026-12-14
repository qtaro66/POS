using System.Security.Claims;
using System.Text.Json;
using Pos.Branch.Api.Security;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Contracts.Ordering;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private static string PriceJson(BranchPriceOverrideCommand command, string pin = "111111") => JsonSerializer.Serialize(new { command, pin }, JsonSerializerOptions.Web);
    private static async Task PricePermission(Fixture fixture, int revision = 2, bool allowed = true, bool active = true)
    {
        using var content = new MemoryStream(JsonSerializer.SerializeToUtf8Bytes(new
        {
            schemaVersion = 1,
            branchId = "BRANCH-01",
            revision,
            employees = new[] { new { employeeId = "EMP-2", active, setSoldOut = true, applyDiscount = true, overrideItemPrice = allowed }, new { employeeId = "EMP-3", active, setSoldOut = true, applyDiscount = true, overrideItemPrice = allowed } }
        }));
        Assert.True(await fixture.Permissions.ApplyAsync(content, default));
    }
    private static async Task<BranchPriceOverrideCommand> PriceSetup(Fixture fixture)
    {
        var transfer = await TransferSetup(fixture); await PricePermission(fixture);
        return new(1, Guid.NewGuid().ToString("D"), "SESSION-1", 1, transfer.Items[0].OrderLineId, 150, null);
    }
    private static BranchPriceOverrideCommand NextPrice(BranchPriceOverrideCommand command, decimal price, string? reason = null) => command with { CommandRequestId = Guid.NewGuid().ToString("D"), ExpectedVersion = command.ExpectedVersion + 1, NewUnitPrice = price, Reason = reason };

    [Fact]
    public async Task Price_override_replaces_entire_line_including_zero_preserves_master_options_production_and_other_sessions()
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await PriceSetup(fixture);
        Assert.Equal(200, (await fixture.Call("SubmitBranchOrder", Submit("PRICE-OTHER-LINES"))).Status);
        var original = await fixture.Scalar("SELECT group_concat(content_json) FROM production_order_snapshots;"); var options = await fixture.Scalar("SELECT group_concat(unit_price) FROM order_line_options;"); var printJobs = await fixture.Scalar("SELECT COUNT(*) FROM print_jobs;");
        await fixture.Execute("UPDATE master_data_sellable_items SET resolved_price='999';");
        foreach (var value in new[] { 150m, 50m, 0m })
        {
            if (value != 150) command = NextPrice(command, value, value == 50 ? "Approved by manager" : "");
            var result = await fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(command), principal: LifecyclePrincipal()); Assert.Equal(200, result.Status); Assert.Equal("no-store", result.CacheControl);
            Assert.Equal(100, result.Body.GetProperty("masterUnitPrice").GetDecimal()); Assert.Equal(value, result.Body.GetProperty("effectiveUnitPrice").GetDecimal()); Assert.Equal("EMP-1", result.Body.GetProperty("requesterEmployeeId").GetString()); Assert.Equal("EMP-1", result.Body.GetProperty("initiatorEmployeeId").GetString()); Assert.Equal("EMP-2", result.Body.GetProperty("approverEmployeeId").GetString());
            Assert.Equal(result.Body.GetRawText(), (await fixture.Call("GetBranchPriceOverride", commandRequestId: command.CommandRequestId, principal: LifecyclePrincipal())).Body.GetRawText());
        }
        Assert.Equal("0", await fixture.Scalar("SELECT unit_price FROM order_lines LIMIT 1;")); Assert.Equal("100", await fixture.Scalar("SELECT master_unit_price FROM order_lines LIMIT 1;")); Assert.Equal("3", await fixture.Scalar("SELECT active_quantity FROM order_lines LIMIT 1;"));
        Assert.Equal("3", await fixture.Scalar("SELECT COUNT(*) FROM price_override_commands;")); Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM table_session_audit WHERE action='OverrideItemPrice' AND reason='Approved by manager';")); Assert.Equal("2", await fixture.Scalar("SELECT COUNT(*) FROM table_session_audit WHERE action='OverrideItemPrice' AND reason IS NULL;"));
        Assert.Equal("1", await fixture.Scalar("SELECT version FROM table_sessions WHERE table_session_id='SESSION-2';"));
        Assert.Equal(original, await fixture.Scalar("SELECT group_concat(content_json) FROM production_order_snapshots;")); Assert.Equal(options, await fixture.Scalar("SELECT group_concat(unit_price) FROM order_line_options;")); Assert.Equal(printJobs, await fixture.Scalar("SELECT COUNT(*) FROM print_jobs;")); Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM price_override_commands WHERE evidence_json LIKE '%111111%';"));
        Assert.Equal("0", await fixture.Scalar($"SELECT COUNT(*) FROM order_lines WHERE order_line_id<>'{command.OrderLineId}' AND unit_price<>'100';"));
        await Assert.ThrowsAsync<Microsoft.Data.Sqlite.SqliteException>(() => fixture.Execute("UPDATE order_lines SET master_unit_price='200';"));
    }

    [Fact]
    public async Task Price_override_replay_is_freshly_authorized_keeps_original_receipt_and_survives_new_store_instance()
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await PriceSetup(fixture);
        var first = await fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(command), principal: LifecyclePrincipal()); Assert.Equal(200, first.Status);
        Assert.Equal(401, (await fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(command, "invalid"), principal: LifecyclePrincipal())).Status);
        Assert.Equal(first.Body.GetRawText(), (await fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(command, "222222"), principal: LifecyclePrincipal())).Body.GetRawText());
        Assert.Equal(409, (await fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(command with { NewUnitPrice = 151 }), principal: LifecyclePrincipal())).Status);
        Assert.Equal(200, (await fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(NextPrice(command, 25)), principal: LifecyclePrincipal())).Status);
        var restored = await new SqliteTableSessionCommandStore(fixture.Path).ReadPriceOverrideAsync("BRANCH-01", "DEV-1", "EMP-1", command.CommandRequestId); Assert.NotNull(restored); Assert.Equal(100, restored.PreviousUnitPrice); Assert.Equal(150, restored.EffectiveUnitPrice); Assert.Equal("EMP-2", restored.ApproverEmployeeId);
        await PricePermission(fixture, 3, false); Assert.Equal(403, (await fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(command), principal: LifecyclePrincipal())).Status);
        Assert.Equal(first.Body.GetRawText(), (await fixture.Call("GetBranchPriceOverride", commandRequestId: command.CommandRequestId, principal: LifecyclePrincipal())).Body.GetRawText());
    }

    [Theory]
    [InlineData("PaymentPending")]
    [InlineData("PaymentInProgress")]
    [InlineData("PartiallyPaid")]
    [InlineData("Completed")]
    [InlineData("Closed")]
    [InlineData("Cancelled")]
    public async Task Price_override_locks_all_nonordering_sessions_without_writes(string status)
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await PriceSetup(fixture); await fixture.Execute($"UPDATE table_sessions SET status='{status}' WHERE table_session_id='SESSION-1';");
        Assert.Equal(409, (await fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(command), principal: LifecyclePrincipal())).Status); Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM price_override_commands;")); Assert.Equal("100", await fixture.Scalar("SELECT unit_price FROM order_lines LIMIT 1;"));
    }

    [Fact]
    public async Task Price_override_requires_complete_pc_identity_https_and_latest_independent_active_permission()
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await PriceSetup(fixture);
        Assert.Equal(401, (await fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(command), principal: new ClaimsPrincipal())).Status);
        Assert.Equal(403, (await fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(command), principal: LifecyclePrincipal("Mobile"))).Status);
        Assert.Equal(400, (await fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(command), principal: LifecyclePrincipal(), https: false)).Status);
        Assert.Equal(403, (await fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(command), principal: LifecyclePrincipal(branch: "BRANCH-02"))).Status);
        await PricePermission(fixture, 3, false); Assert.Equal(403, (await fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(command), principal: LifecyclePrincipal())).Status);
        await PricePermission(fixture, 4, true, false); Assert.Equal(403, (await fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(command), principal: LifecyclePrincipal())).Status);
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM price_override_commands;"));
    }

    [Theory]
    [InlineData("price")]
    [InlineData("version")]
    [InlineData("schema")]
    [InlineData("id")]
    [InlineData("line")]
    [InlineData("reason-length")]
    [InlineData("reason-trim")]
    [InlineData("reason-control")]
    [InlineData("extra")]
    [InlineData("duplicate")]
    [InlineData("query")]
    [InlineData("pin-type")]
    public async Task Price_override_contract_rejects_invalid_or_ambiguous_input(string mode)
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await PriceSetup(fixture);
        command = mode switch { "price" => command with { NewUnitPrice = -1 }, "version" => command with { ExpectedVersion = 0 }, "schema" => command with { SchemaVersion = 2 }, "id" => command with { CommandRequestId = "bad" }, "line" => command with { OrderLineId = "" }, "reason-length" => command with { Reason = new string('x', 501) }, "reason-trim" => command with { Reason = " reason " }, "reason-control" => command with { Reason = "line\nbreak" }, _ => command };
        var json = PriceJson(command); if (mode == "extra") json = json.Replace("\"pin\":", "\"approval\":true,\"pin\":"); if (mode == "duplicate") json = json.Replace("\"pin\":", "\"pin\":\"222222\",\"pin\":"); if (mode == "pin-type") json = json.Replace("\"111111\"", "123");
        Assert.Equal(400, (await fixture.Call("OverrideBranchItemPrice", rawJson: json, principal: LifecyclePrincipal(), query: mode == "query" ? "?extra=true" : null)).Status); Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM price_override_commands;"));
    }

    [Fact]
    public async Task Price_override_rejects_stale_foreign_inactive_targets_and_shared_request_ids()
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await PriceSetup(fixture);
        foreach (var changed in new[] { command with { ExpectedVersion = 99 }, command with { TableSessionId = "ABSENT" }, command with { OrderLineId = "ABSENT" }, command with { TableSessionId = "SESSION-2" } })
            Assert.Equal(409, (await fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(changed), principal: LifecyclePrincipal())).Status);
        await fixture.Execute("UPDATE order_lines SET active_quantity=0,status='Cancelled';"); Assert.Equal(409, (await fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(command), principal: LifecyclePrincipal())).Status);
        await fixture.Execute($"UPDATE command_receipts SET request_id='{command.CommandRequestId}' WHERE request_id='OPEN-1';"); Assert.Equal(409, (await fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(command), principal: LifecyclePrincipal())).Status); Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM price_override_commands;"));
    }

    [Fact]
    public async Task Price_override_atomic_storage_failure_and_revocation_roll_back_all_financial_and_audit_effects()
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await PriceSetup(fixture); var before = await fixture.Scalar("SELECT COUNT(*) FROM cloud_sync_outbox;");
        await fixture.Execute("CREATE TRIGGER price_test_fault BEFORE INSERT ON command_receipts BEGIN SELECT RAISE(ABORT,'synthetic fault'); END;");
        Assert.Equal(503, (await fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(command), principal: LifecyclePrincipal())).Status); await fixture.Execute("DROP TRIGGER price_test_fault;");
        var calls = 0; await Assert.ThrowsAsync<UnauthorizedAccessException>(() => new SqliteTableSessionCommandStore(fixture.Path).OverrideItemPriceAsync("BRANCH-01", "DEV-1", "EMP-1", "EMP-2", command, DateTimeOffset.UtcNow, () => ++calls == 1));
        Assert.Equal("100", await fixture.Scalar("SELECT unit_price FROM order_lines LIMIT 1;")); Assert.Equal("100", await fixture.Scalar("SELECT master_unit_price FROM order_lines LIMIT 1;")); Assert.Equal("1", await fixture.Scalar("SELECT version FROM table_sessions WHERE table_session_id='SESSION-1';")); Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM price_override_commands;")); Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM table_session_audit WHERE action='OverrideItemPrice';")); Assert.Equal(before, await fixture.Scalar("SELECT COUNT(*) FROM cloud_sync_outbox;"));
    }

    [Fact]
    public async Task Price_override_parallel_exact_retries_commit_once_and_unique_stale_competitor_loses()
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await PriceSetup(fixture);
        var results = await Task.WhenAll(Enumerable.Range(0, 2).Select(_ => fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(command), principal: LifecyclePrincipal()))); Assert.All(results, result => Assert.Equal(200, result.Status)); Assert.Equal(results[0].Body.GetRawText(), results[1].Body.GetRawText());
        Assert.Equal(409, (await fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(command with { CommandRequestId = Guid.NewGuid().ToString("D") }), principal: LifecyclePrincipal())).Status); Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM price_override_commands;"));
    }

    [Theory]
    [InlineData("receipt_json=json_set(receipt_json,'$.MasterUnitPrice',999)")]
    [InlineData("evidence_sha256='broken'")]
    [InlineData("request_json='{}'")]
    public async Task Price_override_corrupt_immutable_evidence_fails_closed_without_cross_owner_leak_or_repair(string mutation)
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await PriceSetup(fixture); Assert.Equal(200, (await fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(command), principal: LifecyclePrincipal())).Status);
        await Assert.ThrowsAsync<Microsoft.Data.Sqlite.SqliteException>(() => fixture.Execute("UPDATE price_override_commands SET evidence_sha256='broken';")); await Assert.ThrowsAsync<Microsoft.Data.Sqlite.SqliteException>(() => fixture.Execute("DELETE FROM price_override_commands;"));
        await fixture.Execute("DROP TRIGGER price_override_command_no_update; UPDATE price_override_commands SET " + mutation + ";");
        foreach (var claim in new[] { BranchPosClaimTypes.EmployeeId, BranchPosClaimTypes.DeviceId, BranchPosClaimTypes.BranchId })
        { var other = LifecyclePrincipal(); var identity = (ClaimsIdentity)other.Identity!; identity.RemoveClaim(identity.FindFirst(claim)!); identity.AddClaim(new(claim, "OTHER")); Assert.Equal(404, (await fixture.Call("GetBranchPriceOverride", commandRequestId: command.CommandRequestId, principal: other)).Status); }
        var before = await fixture.Scalar("SELECT evidence_json||receipt_json||request_json||evidence_sha256 FROM price_override_commands;"); Assert.Equal(503, (await fixture.Call("GetBranchPriceOverride", commandRequestId: command.CommandRequestId, principal: LifecyclePrincipal())).Status);
        Assert.Equal(mutation.StartsWith("request_json", StringComparison.Ordinal) ? 409 : 503, (await fixture.Call("OverrideBranchItemPrice", rawJson: PriceJson(command), principal: LifecyclePrincipal())).Status); Assert.Equal(before, await fixture.Scalar("SELECT evidence_json||receipt_json||request_json||evidence_sha256 FROM price_override_commands;"));
    }

    [Fact]
    public async Task Price_override_migration_47_preserves_old_prices_backfills_and_captures_new_lines_idempotently()
    {
        await using var fixture = await Fixture.CreateAsync(keepWalAlive: false); _ = await PriceSetup(fixture);
        await fixture.Execute("DROP TRIGGER order_line_master_price_immutable; DROP TRIGGER order_line_capture_master_price; ALTER TABLE order_lines DROP COLUMN master_unit_price; DROP TABLE price_override_commands; PRAGMA user_version=47;"); Assert.False(SqliteBranchOrderingReadinessProbe.IsReady(fixture.Path));
        var store = new SqliteTableSessionCommandStore(fixture.Path); await store.InitializeAsync(); await store.InitializeAsync(); Assert.Equal("50", await fixture.Scalar("PRAGMA user_version;")); Assert.Equal("100", await fixture.Scalar("SELECT master_unit_price FROM order_lines LIMIT 1;")); Assert.True(SqliteBranchOrderingReadinessProbe.IsReady(fixture.Path));
        Assert.Equal(200, (await fixture.Call("SubmitBranchOrder", Submit("PRICE-ORDER-2"))).Status); Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM order_lines WHERE master_unit_price IS NULL OR master_unit_price<>unit_price;"));
        await fixture.Execute("ALTER TABLE price_override_commands RENAME COLUMN approver_employee_id TO missing_approver;"); Assert.False(SqliteBranchOrderingReadinessProbe.IsReady(fixture.Path));
    }
}

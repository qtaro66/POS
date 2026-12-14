using System.Security.Claims;
using System.Text.Json;
using Pos.Application.Security;
using Pos.Branch.Api.Security;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Contracts.Ordering;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private static string DiscountJson(BranchDiscountCommand command, string pin = "111111") => JsonSerializer.Serialize(new { command, pin }, JsonSerializerOptions.Web);
    private static async Task DiscountPermission(Fixture fixture, int revision = 2, bool allowed = true, bool active = true)
    {
        using var stream = new MemoryStream(JsonSerializer.SerializeToUtf8Bytes(new
        {
            schemaVersion = 1,
            branchId = "BRANCH-01",
            revision,
            employees = new[] { new { employeeId = "EMP-2", active, setSoldOut = false, applyDiscount = allowed }, new { employeeId = "EMP-3", active, setSoldOut = false, applyDiscount = allowed } }
        }));
        Assert.True(await fixture.Permissions.ApplyAsync(stream, default));
    }
    private static async Task<BranchDiscountCommand> DiscountSetup(Fixture fixture, bool bill = false)
    {
        var transfer = await TransferSetup(fixture); await DiscountPermission(fixture);
        return new(1, Guid.NewGuid().ToString("D"), "SESSION-1", 1, bill ? null : transfer.Items[0].OrderLineId, "FixedAmount", 20);
    }
    private static BranchDiscountCommand NextDiscount(BranchDiscountCommand command, string? kind, decimal? value) => command with
    { CommandRequestId = Guid.NewGuid().ToString("D"), ExpectedVersion = command.ExpectedVersion + 1, DiscountKind = kind, RequestedValue = value };

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Discount_set_replace_remove_recalculates_totals_and_preserves_frozen_content(bool bill)
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await DiscountSetup(fixture, bill);
        var frozen = await fixture.Scalar("SELECT content_json FROM production_order_snapshots LIMIT 1;");
        var rates = await fixture.Scalar("SELECT master_data_version||':'||calculation_policy_version||':'||vat_rate||':'||service_charge_rate FROM table_session_billing_policy WHERE table_session_id='SESSION-1';");
        var result = await fixture.Call("ApplyBranchDiscount", rawJson: DiscountJson(command), principal: LifecyclePrincipal());
        Assert.Equal(200, result.Status); Assert.Equal("no-store", result.CacheControl);
        Assert.Equal(20, result.Body.GetProperty("after").GetProperty("requestedValue").GetDecimal());
        Assert.Equal("EMP-1", result.Body.GetProperty("requesterEmployeeId").GetString()); Assert.Equal("EMP-1", result.Body.GetProperty("initiatorEmployeeId").GetString()); Assert.Equal("EMP-2", result.Body.GetProperty("approverEmployeeId").GetString());
        command = NextDiscount(command, "Percentage", 25);
        result = await fixture.Call("ApplyBranchDiscount", rawJson: DiscountJson(command), principal: LifecyclePrincipal()); Assert.Equal(200, result.Status);
        var after = result.Body.GetProperty("after"); Assert.Equal(25, after.GetProperty("requestedValue").GetDecimal());
        Assert.Equal(decimal.Round(after.GetProperty("eligibleBase").GetDecimal() * .25m, 2, MidpointRounding.AwayFromZero), after.GetProperty("appliedAmount").GetDecimal());
        command = NextDiscount(command, null, null);
        result = await fixture.Call("ApplyBranchDiscount", rawJson: DiscountJson(command), principal: LifecyclePrincipal()); Assert.Equal(200, result.Status);
        Assert.Equal(JsonValueKind.Null, result.Body.GetProperty("after").GetProperty("kind").ValueKind); Assert.Equal(0, result.Body.GetProperty("after").GetProperty("appliedAmount").GetDecimal());
        Assert.Equal("3", await fixture.Scalar("SELECT COUNT(*) FROM discount_commands;"));
        Assert.Equal("3", await fixture.Scalar("SELECT COUNT(*) FROM table_session_audit WHERE action='ApplyDiscount' AND employee_id='EMP-1' AND device_id='DEV-1';"));
        Assert.Equal("3", await fixture.Scalar("SELECT COUNT(*) FROM cloud_sync_outbox WHERE action='ApplyDiscount';"));
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM discount_commands WHERE evidence_json LIKE '%111111%' OR request_json LIKE '%111111%';"));
        Assert.Equal(frozen, await fixture.Scalar("SELECT content_json FROM production_order_snapshots LIMIT 1;"));
        Assert.Equal(rates, await fixture.Scalar("SELECT master_data_version||':'||calculation_policy_version||':'||vat_rate||':'||service_charge_rate FROM table_session_billing_policy WHERE table_session_id='SESSION-1';"));
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_outbox;"));
    }

    [Fact]
    public async Task Discount_fixed_requested_is_capped_and_empty_bill_retains_requested_until_items_arrive()
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await DiscountSetup(fixture);
        command = command with { RequestedValue = 99999 };
        var result = await fixture.Call("ApplyBranchDiscount", rawJson: DiscountJson(command), principal: LifecyclePrincipal()); Assert.Equal(200, result.Status);
        var after = result.Body.GetProperty("after"); Assert.Equal(99999, after.GetProperty("requestedAmount").GetDecimal()); Assert.Equal(after.GetProperty("eligibleBase").GetDecimal(), after.GetProperty("appliedAmount").GetDecimal());
        var empty = command with { CommandRequestId = Guid.NewGuid().ToString("D"), TableSessionId = "SESSION-2", OrderLineId = null, ExpectedVersion = 1, RequestedValue = 20.005m };
        result = await fixture.Call("ApplyBranchDiscount", rawJson: DiscountJson(empty), principal: LifecyclePrincipal()); Assert.Equal(200, result.Status);
        Assert.Equal(20.01m, result.Body.GetProperty("after").GetProperty("requestedAmount").GetDecimal()); Assert.Equal(0, result.Body.GetProperty("after").GetProperty("appliedAmount").GetDecimal());
        var transfer = new BranchTransferItemsRequest(1, Guid.NewGuid().ToString("D"), "SESSION-1", 2, "SESSION-2", 2, "Move guests", [new(command.OrderLineId!, 1, 0)], null);
        transfer = await PreviewTransfer(fixture, transfer); Assert.Equal(200, (await fixture.Call("CommitTransferItems", transfer, principal: LifecyclePrincipal())).Status);
        Assert.Equal("20.005", await fixture.Scalar("SELECT bill_discount_requested_value FROM table_session_billing_policy WHERE table_session_id='SESSION-2';"));
        // The frozen discount receipt remains the historical zero-base result after later mutations.
        Assert.Equal(result.Body.GetRawText(), (await fixture.Call("GetBranchDiscount", commandRequestId: empty.CommandRequestId, principal: LifecyclePrincipal())).Body.GetRawText());
    }

    [Fact]
    public async Task Discount_replay_requires_fresh_pin_and_keeps_original_approver_and_owner_only_recovery()
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await DiscountSetup(fixture);
        var result = await fixture.Call("ApplyBranchDiscount", rawJson: DiscountJson(command), principal: LifecyclePrincipal()); Assert.Equal(200, result.Status);
        Assert.Equal(401, (await fixture.Call("ApplyBranchDiscount", rawJson: DiscountJson(command, "bad"), principal: LifecyclePrincipal())).Status);
        Assert.Equal(result.Body.GetRawText(), (await fixture.Call("ApplyBranchDiscount", rawJson: DiscountJson(command, "222222"), principal: LifecyclePrincipal())).Body.GetRawText());
        Assert.Equal(409, (await fixture.Call("ApplyBranchDiscount", rawJson: DiscountJson(command with { RequestedValue = 21 }), principal: LifecyclePrincipal())).Status);
        await DiscountPermission(fixture, 3, false);
        Assert.Equal(403, (await fixture.Call("ApplyBranchDiscount", rawJson: DiscountJson(command), principal: LifecyclePrincipal())).Status);
        Assert.Equal(result.Body.GetRawText(), (await fixture.Call("GetBranchDiscount", commandRequestId: command.CommandRequestId, principal: LifecyclePrincipal())).Body.GetRawText());
        foreach (var claim in new[] { BranchPosClaimTypes.EmployeeId, BranchPosClaimTypes.DeviceId, BranchPosClaimTypes.BranchId })
        {
            var other = LifecyclePrincipal(); var identity = (ClaimsIdentity)other.Identity!; identity.RemoveClaim(identity.FindFirst(claim)!); identity.AddClaim(new(claim, "OTHER"));
            Assert.Equal(404, (await fixture.Call("GetBranchDiscount", commandRequestId: command.CommandRequestId, principal: other)).Status);
        }
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM discount_commands;"));
    }

    [Theory]
    [InlineData("PaymentPending")]
    [InlineData("PaymentInProgress")]
    [InlineData("PartiallyPaid")]
    [InlineData("Completed")]
    [InlineData("Closed")]
    [InlineData("Cancelled")]
    public async Task Discount_locked_sessions_have_no_partial_effects(string status)
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await DiscountSetup(fixture);
        await fixture.Execute($"UPDATE table_sessions SET status='{status}' WHERE table_session_id='SESSION-1';");
        Assert.Equal(409, (await fixture.Call("ApplyBranchDiscount", rawJson: DiscountJson(command), principal: LifecyclePrincipal())).Status);
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM discount_commands;")); Assert.Equal("1", await fixture.Scalar("SELECT discount_requested_value FROM order_lines LIMIT 1;"));
    }

    [Fact]
    public async Task Discount_latest_permission_identity_role_and_https_are_enforced()
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await DiscountSetup(fixture);
        Assert.Equal(401, (await fixture.Call("ApplyBranchDiscount", rawJson: DiscountJson(command), principal: new ClaimsPrincipal())).Status);
        Assert.Equal(403, (await fixture.Call("ApplyBranchDiscount", rawJson: DiscountJson(command), principal: LifecyclePrincipal("Mobile"))).Status);
        Assert.Equal(400, (await fixture.Call("ApplyBranchDiscount", rawJson: DiscountJson(command), principal: LifecyclePrincipal(), https: false)).Status);
        await DiscountPermission(fixture, 3, true, false);
        Assert.Equal(403, (await fixture.Call("ApplyBranchDiscount", rawJson: DiscountJson(command), principal: LifecyclePrincipal())).Status);
        Assert.Equal(403, (await fixture.Call("ApplyBranchDiscount", rawJson: DiscountJson(command), principal: LifecyclePrincipal(branch: "BRANCH-02"))).Status);
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM discount_commands;"));
    }

    [Theory]
    [InlineData("negative")]
    [InlineData("percent")]
    [InlineData("kind")]
    [InlineData("pair")]
    [InlineData("version")]
    [InlineData("schema")]
    [InlineData("uuid")]
    [InlineData("extra")]
    [InlineData("duplicate")]
    [InlineData("query")]
    public async Task Discount_contract_rejects_invalid_or_ambiguous_requests(string mode)
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await DiscountSetup(fixture);
        command = mode switch
        {
            "negative" => command with { RequestedValue = -1 },
            "percent" => command with { DiscountKind = "Percentage", RequestedValue = 101 },
            "kind" => command with { DiscountKind = "Other" },
            "pair" => command with { RequestedValue = null },
            "version" => command with { ExpectedVersion = 0 },
            "schema" => command with { SchemaVersion = 2 },
            "uuid" => command with { CommandRequestId = "not-a-uuid" },
            _ => command
        };
        var json = DiscountJson(command); if (mode == "extra") json = json.Replace("\"pin\":", "\"approval\":true,\"pin\":"); if (mode == "duplicate") json = json.Replace("\"pin\":", "\"pin\":\"222222\",\"pin\":");
        Assert.Equal(400, (await fixture.Call("ApplyBranchDiscount", rawJson: json, principal: LifecyclePrincipal(), query: mode == "query" ? "?unexpected=true" : null)).Status);
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM discount_commands;"));
    }

    [Fact]
    public async Task Discount_stale_missing_target_and_request_namespace_collisions_fail_closed()
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await DiscountSetup(fixture);
        foreach (var changed in new[] { command with { ExpectedVersion = 99 }, command with { TableSessionId = "ABSENT" }, command with { OrderLineId = "FOREIGN" }, command with { TableSessionId = "SESSION-2" } })
            Assert.Equal(409, (await fixture.Call("ApplyBranchDiscount", rawJson: DiscountJson(changed), principal: LifecyclePrincipal())).Status);
        // A generic receipt owns the shared request namespace even if it is not a discount.
        await fixture.Execute($"UPDATE command_receipts SET request_id='{command.CommandRequestId}' WHERE request_id='OPEN-1';");
        Assert.Equal(409, (await fixture.Call("ApplyBranchDiscount", rawJson: DiscountJson(command), principal: LifecyclePrincipal())).Status);
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM discount_commands;"));
    }

    [Fact]
    public async Task Discount_atomic_failure_and_revocation_roll_back_projection_version_audit_and_outbox()
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await DiscountSetup(fixture);
        var before = await fixture.Scalar("SELECT COUNT(*) FROM cloud_sync_outbox;");
        await fixture.Execute("CREATE TRIGGER discount_test_fault BEFORE INSERT ON command_receipts WHEN NEW.request_id NOT LIKE 'OPEN%' BEGIN SELECT RAISE(ABORT,'test'); END;");
        Assert.Equal(503, (await fixture.Call("ApplyBranchDiscount", rawJson: DiscountJson(command), principal: LifecyclePrincipal())).Status);
        await fixture.Execute("DROP TRIGGER discount_test_fault;");
        var calls = 0; var store = new SqliteTableSessionCommandStore(fixture.Path);
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() => store.ApplyDiscountAsync("BRANCH-01", "DEV-1", "EMP-1", "EMP-2", command, DateTimeOffset.UtcNow, () => ++calls == 1));
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM discount_commands;")); Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM table_session_audit WHERE action='ApplyDiscount';"));
        Assert.Equal(before, await fixture.Scalar("SELECT COUNT(*) FROM cloud_sync_outbox;")); Assert.Equal("1", await fixture.Scalar("SELECT version FROM table_sessions WHERE table_session_id='SESSION-1';")); Assert.Equal("1", await fixture.Scalar("SELECT discount_requested_value FROM order_lines LIMIT 1;"));
    }

    [Fact]
    public async Task Discount_parallel_exact_commands_commit_once_and_stale_competitor_loses()
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await DiscountSetup(fixture);
        var results = await Task.WhenAll(Enumerable.Range(0, 2).Select(_ => fixture.Call("ApplyBranchDiscount", rawJson: DiscountJson(command), principal: LifecyclePrincipal())));
        Assert.All(results, result => Assert.Equal(200, result.Status)); Assert.Equal(results[0].Body.GetRawText(), results[1].Body.GetRawText());
        Assert.Equal(409, (await fixture.Call("ApplyBranchDiscount", rawJson: DiscountJson(command with { CommandRequestId = Guid.NewGuid().ToString("D") }), principal: LifecyclePrincipal())).Status);
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM discount_commands;"));
    }

    [Theory]
    [InlineData("receipt_json=json_set(receipt_json,'$.After.AppliedAmount',999)")]
    [InlineData("evidence_sha256='broken'")]
    [InlineData("request_json='{}'")]
    public async Task Discount_immutable_corrupt_evidence_is_unavailable_without_repair(string mutation)
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await DiscountSetup(fixture);
        Assert.Equal(200, (await fixture.Call("ApplyBranchDiscount", rawJson: DiscountJson(command), principal: LifecyclePrincipal())).Status);
        await Assert.ThrowsAsync<Microsoft.Data.Sqlite.SqliteException>(() => fixture.Execute("UPDATE discount_commands SET evidence_sha256='broken';"));
        await Assert.ThrowsAsync<Microsoft.Data.Sqlite.SqliteException>(() => fixture.Execute("DELETE FROM discount_commands;"));
        await fixture.Execute("DROP TRIGGER discount_command_no_update; UPDATE discount_commands SET " + mutation + ";");
        var before = await fixture.Scalar("SELECT evidence_json||receipt_json||request_json||evidence_sha256 FROM discount_commands;");
        Assert.Equal(503, (await fixture.Call("GetBranchDiscount", commandRequestId: command.CommandRequestId, principal: LifecyclePrincipal())).Status);
        Assert.Equal(mutation.StartsWith("request_json", StringComparison.Ordinal) ? 409 : 503,
            (await fixture.Call("ApplyBranchDiscount", rawJson: DiscountJson(command), principal: LifecyclePrincipal())).Status);
        Assert.Equal(before, await fixture.Scalar("SELECT evidence_json||receipt_json||request_json||evidence_sha256 FROM discount_commands;"));
    }

    [Fact]
    public async Task Discount_migration_46_is_additive_idempotent_and_readiness_requires_new_columns()
    {
        await using var fixture = await Fixture.CreateAsync(keepWalAlive: false); _ = await DiscountSetup(fixture);
        await fixture.Execute("DROP TABLE discount_commands; PRAGMA user_version=46;"); Assert.False(SqliteBranchOrderingReadinessProbe.IsReady(fixture.Path));
        var store = new SqliteTableSessionCommandStore(fixture.Path); await store.InitializeAsync(); await store.InitializeAsync();
        Assert.Equal("50", await fixture.Scalar("PRAGMA user_version;")); Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM order_lines;")); Assert.True(SqliteBranchOrderingReadinessProbe.IsReady(fixture.Path));
        await fixture.Execute("ALTER TABLE discount_commands RENAME COLUMN approver_employee_id TO missing_approver;"); Assert.False(SqliteBranchOrderingReadinessProbe.IsReady(fixture.Path));
    }

    private sealed class DiscountPausedPins : IBranchEmployeePinValidator
    {
        public TaskCompletionSource Started { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Release { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public async Task<VerifiedBranchEmployee?> ValidateActiveAsync(string branchId, ReadOnlyMemory<char> pin, CancellationToken cancellationToken = default)
        {
            Started.SetResult(); await Release.Task.WaitAsync(cancellationToken); return new(branchId, "EMP-2");
        }
    }

    [Fact]
    public async Task Discount_permission_revoked_while_pin_is_being_verified_denies_without_writes()
    {
        var pins = new DiscountPausedPins(); await using var fixture = await Fixture.CreateAsync(pinValidator: pins); var command = await DiscountSetup(fixture);
        var pending = fixture.Call("ApplyBranchDiscount", rawJson: DiscountJson(command), principal: LifecyclePrincipal());
        await pins.Started.Task.WaitAsync(TimeSpan.FromSeconds(10));
        await DiscountPermission(fixture, 3, false); pins.Release.SetResult();
        Assert.Equal(403, (await pending).Status); Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM discount_commands;"));
    }

    [Fact]
    public async Task Discount_line_then_bill_payment_snapshot_cash_and_history_use_frozen_requested_and_applied_values()
    {
        await using var fixture = await Fixture.CreateAsync(); var line = await DiscountSetup(fixture);
        Assert.Equal(200, (await fixture.Call("ApplyBranchDiscount", rawJson: DiscountJson(line), principal: LifecyclePrincipal())).Status);
        var bill = NextDiscount(line, "Percentage", 10) with { OrderLineId = null };
        var accepted = await fixture.Call("ApplyBranchDiscount", rawJson: DiscountJson(bill), principal: LifecyclePrincipal()); Assert.Equal(200, accepted.Status);
        var due = accepted.Body.GetProperty("afterTotals").GetProperty("amountDue").GetDecimal();
        var payment = await fixture.Call("RequestBranchTablePayment", new { schemaVersion = 1, context = Context("DISCOUNT-PAY", "SESSION-1"), expectedVersion = 3 }); Assert.Equal(200, payment.Status);
        var snapshot = (await fixture.Scalar("SELECT content_json FROM bill_preview_snapshots LIMIT 1;"))!;
        using var captured = JsonDocument.Parse(snapshot);
        Assert.Equal(20, captured.RootElement.GetProperty("items")[0].GetProperty("discount").GetProperty("requestedValue").GetDecimal());
        Assert.Equal(accepted.Body.GetProperty("after").GetProperty("appliedAmount").GetDecimal(), captured.RootElement.GetProperty("billDiscount").GetProperty("appliedAmount").GetDecimal());
        Assert.Equal(due, captured.RootElement.GetProperty("netTotal").GetDecimal());
        var store = new SqliteTableSessionCommandStore(fixture.Path);
        Assert.True(await store.OpenTestCashCycleAsync("BRANCH-01", "SHIFT-DISCOUNT", "STORE-DISCOUNT", new DateOnly(2026, 12, 6), 100m, default));
        var cash = await fixture.Call("CompleteBranchCashSale", new { schemaVersion = 1, context = Context("DISCOUNT-CASH", "SESSION-1"), expectedVersion = 4, tenderedAmount = due + 10 }, principal: LifecyclePrincipal());
        Assert.Equal(200, cash.Status); Assert.Equal(due, cash.Body.GetProperty("appliedAmount").GetDecimal());
        var history = await fixture.Call("GetCashHistoryEvents", routeValue: "DISCOUNT-CASH", principal: LifecyclePrincipal()); Assert.Equal(200, history.Status);
        Assert.Equal(2, history.Body.GetProperty("events").EnumerateArray().Count(item => item.GetProperty("session").GetProperty("action").GetString() == "ApplyDiscount"));
        Assert.Equal(accepted.Body.GetRawText(), (await fixture.Call("GetBranchDiscount", commandRequestId: bill.CommandRequestId, principal: LifecyclePrincipal())).Body.GetRawText());
    }

    [Theory]
    [InlineData("DELETE FROM table_session_audit WHERE action='ApplyDiscount';")]
    [InlineData("DELETE FROM command_receipts WHERE request_id NOT LIKE 'OPEN%' AND request_id NOT LIKE 'ORDER%';")]
    public async Task Discount_missing_correlated_audit_or_receipt_fails_closed(string fault)
    {
        await using var fixture = await Fixture.CreateAsync(); var command = await DiscountSetup(fixture);
        Assert.Equal(200, (await fixture.Call("ApplyBranchDiscount", rawJson: DiscountJson(command), principal: LifecyclePrincipal())).Status);
        await fixture.Execute(fault);
        Assert.Equal(503, (await fixture.Call("GetBranchDiscount", commandRequestId: command.CommandRequestId, principal: LifecyclePrincipal())).Status);
        Assert.Equal(503, (await fixture.Call("ApplyBranchDiscount", rawJson: DiscountJson(command), principal: LifecyclePrincipal())).Status);
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM discount_commands;"));
    }
}

using System.Text.Json;
using System.Text.Json.Nodes;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Contracts.Ordering;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private static async Task<BranchTransferItemsRequest> TransferSetup(Fixture fixture, int quantity = 3, bool includeThirdTable = false)
    {
        if (includeThirdTable) await new SqliteTableRegistryStore(fixture.Path).ApplyAsync(new(1, "BRANCH-01", "OLD",
            [new("A01", "Source", null, 0), new("A02", "Middle", null, 1), new("A03", "Final", null, 2)]), default);
        else await ChangeRegistry(fixture);
        Assert.Equal(200, (await fixture.Call("OpenBranchTable", Open("OPEN-1", "SESSION-1", "A01"))).Status);
        Assert.Equal(200, (await fixture.Call("OpenBranchTable", Open("OPEN-2", "SESSION-2", "A02"))).Status);
        var submit = JsonSerializer.SerializeToNode(Submit("ORDER-1"))!; submit["lines"] = new JsonArray(submit["lines"]![0]!.DeepClone()); submit["lines"]![0]!["quantity"] = quantity;
        Assert.Equal(200, (await fixture.Call("SubmitBranchOrder", submit)).Status);
        var line = (await fixture.Scalar("SELECT order_line_id FROM order_lines LIMIT 1;"))!;
        await fixture.Execute("UPDATE order_lines SET discount_kind='FixedAmount',discount_requested_value='1';");
        return new(1, Guid.NewGuid().ToString("D"), "SESSION-1", 1, "SESSION-2", 1, "Guests split tables", [new(line, 1, 1)], null);
    }
    private static async Task<BranchTransferItemsRequest> PreviewTransfer(Fixture fixture, BranchTransferItemsRequest request)
    {
        var result = await fixture.Call("PreviewTransferItems", request, principal: CancelPaymentPrincipal());
        Assert.Equal(200, result.Status); Assert.Equal("no-store", result.CacheControl);
        return request with { PreviewToken = result.Body.GetProperty("previewToken").GetString() };
    }

    [Fact]
    public async Task Transfer_items_previews_then_moves_frozen_split_with_discount_audit_notices_and_exact_owner_recovery()
    {
        await using var fixture = await Fixture.CreateAsync(); var request = await TransferSetup(fixture);
        await Assert.ThrowsAsync<Microsoft.Data.Sqlite.SqliteException>(() => fixture.Execute("UPDATE order_lines SET transferred_quantity=original_quantity;"));
        var frozen = await fixture.Scalar("SELECT content_json FROM production_order_snapshots LIMIT 1;");
        var before = await fixture.Scalar("SELECT COUNT(*) FROM cloud_sync_outbox;");
        request = await PreviewTransfer(fixture, request);
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_items_commands;")); Assert.Equal("3", await fixture.Scalar("SELECT active_quantity FROM order_lines;"));
        var result = await fixture.Call("CommitTransferItems", request, principal: CancelPaymentPrincipal()); Assert.Equal(200, result.Status);
        Assert.Equal("2", await fixture.Scalar("SELECT active_quantity FROM order_lines WHERE table_session_id='SESSION-1';"));
        Assert.Equal("0.67", await fixture.Scalar("SELECT discount_requested_value FROM order_lines WHERE table_session_id='SESSION-1';"));
        Assert.Equal("0.33", await fixture.Scalar("SELECT discount_requested_value FROM order_lines WHERE table_session_id='SESSION-2';"));
        Assert.Equal("2", await fixture.Scalar("SELECT COUNT(*) FROM table_sessions WHERE status='Ordering' AND version=2;"));
        Assert.Equal("2", await fixture.Scalar("SELECT COUNT(*) FROM table_session_audit WHERE action='TransferItems';"));
        Assert.Equal("2", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_outbox;"));
        Assert.Equal(frozen, await fixture.Scalar("SELECT content_json FROM production_order_snapshots LIMIT 1;"));
        Assert.Equal(result.Body.GetRawText(), (await fixture.Call("CommitTransferItems", request, principal: CancelPaymentPrincipal())).Body.GetRawText());
        Assert.Equal(result.Body.GetRawText(), (await fixture.Call("GetTransferItems", commandRequestId: request.CommandRequestId, principal: CancelPaymentPrincipal())).Body.GetRawText());
        var detail = await fixture.Call("GetBranchOrderingSessionDetail", routeValue: "SESSION-2", principal: CancelPaymentPrincipal()); Assert.Equal(200, detail.Status);
        var job = (await fixture.Scalar("SELECT print_job_id FROM transfer_notice_outbox LIMIT 1;"))!;
        var source = await new SqliteTransferNoticeContentSource(fixture.Path).ReadAsync("BRANCH-01", job); Assert.NotNull(source); Assert.Contains("TransferItems", source.ContentJson);
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM transfer_items_lines;")); Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM order_line_options WHERE order_line_id LIKE 'transfer:%';"));
        Assert.Equal(409, (await fixture.Call("CommitTransferItems", request with { Reason = "Changed" }, principal: CancelPaymentPrincipal())).Status);
        Assert.NotEqual(before, await fixture.Scalar("SELECT COUNT(*) FROM cloud_sync_outbox;"));
    }

    [Fact]
    public async Task Transfer_items_all_items_keeps_empty_source_open_and_rejects_stale_preview_without_partial_writes()
    {
        await using var fixture = await Fixture.CreateAsync(); var request = await TransferSetup(fixture, 1); request = await PreviewTransfer(fixture, request);
        Assert.Equal(409, (await fixture.Call("CommitTransferItems", request with { PreviewToken = new string('A', 64) }, principal: CancelPaymentPrincipal())).Status);
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_items_commands;"));
        Assert.Equal(200, (await fixture.Call("CommitTransferItems", request, principal: CancelPaymentPrincipal())).Status);
        Assert.Equal("Ordering", await fixture.Scalar("SELECT status FROM table_sessions WHERE table_session_id='SESSION-1';"));
        Assert.Equal("0", await fixture.Scalar("SELECT active_quantity FROM order_lines WHERE table_session_id='SESSION-1';"));
        Assert.Equal("1", await fixture.Scalar("SELECT transferred_quantity FROM order_lines WHERE table_session_id='SESSION-1';"));
        var stale = request with { CommandRequestId = Guid.NewGuid().ToString("D") };
        Assert.Equal(409, (await fixture.Call("CommitTransferItems", stale, principal: CancelPaymentPrincipal())).Status);
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM transfer_items_commands;"));
    }

    [Theory]
    [InlineData("PaymentPending")]
    [InlineData("PaymentInProgress")]
    [InlineData("PartiallyPaid")]
    [InlineData("Completed")]
    [InlineData("Cancelled")]
    [InlineData("Closed")]
    public async Task Transfer_items_rejects_noneditable_destination(string state)
    {
        await using var fixture = await Fixture.CreateAsync(); var request = await TransferSetup(fixture);
        await fixture.Execute($"UPDATE table_sessions SET status='{state}' WHERE table_session_id='SESSION-2';");
        Assert.Equal(409, (await fixture.Call("PreviewTransferItems", request, principal: CancelPaymentPrincipal())).Status);
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_items_commands;"));
    }

    [Fact]
    public async Task Transfer_items_guards_identity_role_branch_https_missing_and_invalid_quantities()
    {
        await using var fixture = await Fixture.CreateAsync(); var request = await TransferSetup(fixture);
        Assert.Equal(401, (await fixture.Call("PreviewTransferItems", request, principal: new System.Security.Claims.ClaimsPrincipal())).Status);
        Assert.Equal(403, (await fixture.Call("PreviewTransferItems", request, principal: CancelPaymentPrincipal("Mobile"))).Status);
        Assert.Equal(400, (await fixture.Call("PreviewTransferItems", request, principal: CancelPaymentPrincipal(), https: false)).Status);
        Assert.Equal(409, (await fixture.Call("PreviewTransferItems", request, principal: CancelPaymentPrincipal(branch: "BRANCH-02"))).Status);
        Assert.Equal(400, (await fixture.Call("PreviewTransferItems", request with { DestinationSessionId = request.SourceSessionId }, principal: CancelPaymentPrincipal())).Status);
        Assert.Equal(409, (await fixture.Call("PreviewTransferItems", request with { Items = [request.Items[0] with { Quantity = 99 }] }, principal: CancelPaymentPrincipal())).Status);
        Assert.Equal(400, (await fixture.Call("PreviewTransferItems", request with { Items = [request.Items[0], request.Items[0]] }, principal: CancelPaymentPrincipal())).Status);
    }

    [Fact]
    public async Task Transfer_items_atomic_fault_rolls_back_both_sessions_lines_notices_and_audit()
    {
        await using var fixture = await Fixture.CreateAsync(); var request = await PreviewTransfer(fixture, await TransferSetup(fixture));
        await fixture.Execute("CREATE TRIGGER synthetic_transfer_failure BEFORE INSERT ON table_session_audit WHEN NEW.action='TransferItems' BEGIN SELECT RAISE(ABORT,'Synthetic'); END;");
        Assert.Equal(503, (await fixture.Call("CommitTransferItems", request, principal: CancelPaymentPrincipal())).Status);
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_items_commands;")); Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_events;"));
        Assert.Equal("3", await fixture.Scalar("SELECT active_quantity FROM order_lines;")); Assert.Equal("2", await fixture.Scalar("SELECT COUNT(*) FROM table_sessions WHERE version=1;"));
        await fixture.Execute("DROP TRIGGER synthetic_transfer_failure;");
        Assert.Equal(200, (await fixture.Call("CommitTransferItems", request, principal: CancelPaymentPrincipal())).Status);
    }

    [Fact]
    public async Task Transfer_items_repeated_allocations_conserve_then_empty_source_closes_explicitly_and_destination_settles_in_cash()
    {
        await using var fixture = await Fixture.CreateAsync(); var request = await TransferSetup(fixture);
        for (var index = 0; index < 3; index++)
        {
            var next = request with { CommandRequestId = Guid.NewGuid().ToString("D"), SourceVersion = index + 1, DestinationVersion = index + 1 };
            next = await PreviewTransfer(fixture, next); Assert.Equal(200, (await fixture.Call("CommitTransferItems", next, principal: CancelPaymentPrincipal())).Status);
        }
        Assert.Equal("0", await fixture.Scalar("SELECT active_quantity FROM order_lines WHERE table_session_id='SESSION-1';"));
        Assert.Equal("3", await fixture.Scalar("SELECT transferred_quantity FROM order_lines WHERE table_session_id='SESSION-1';"));
        var allocations = (await fixture.Scalar("SELECT group_concat(discount_requested_value,'|') FROM order_lines WHERE table_session_id='SESSION-2';"))!;
        Assert.Equal(1m, allocations.Split('|').Sum(value => decimal.Parse(value, System.Globalization.CultureInfo.InvariantCulture)));
        Assert.Equal("3", await fixture.Scalar("SELECT COUNT(*) FROM transfer_items_lines;"));
        Assert.Equal(200, (await fixture.Call("CloseBranchTable", CloseEmpty(version: 4, reason: "All items transferred"), principal: CancelPaymentPrincipal())).Status);
        var detail = await fixture.Call("GetBranchOrderingSessionDetail", routeValue: "SESSION-2", principal: CancelPaymentPrincipal()); Assert.Equal(200, detail.Status);
        var due = detail.Body.GetProperty("billPreviewTotals").GetProperty("netTotal").GetDecimal();
        var payment = await fixture.Call("RequestBranchTablePayment", new { schemaVersion = 1, context = Context("TRANSFER-PAY", "SESSION-2"), expectedVersion = 4 }); Assert.Equal(200, payment.Status);
        var store = new SqliteTableSessionCommandStore(fixture.Path);
        Assert.True(await store.OpenTestCashCycleAsync("BRANCH-01", "SHIFT-TRANSFER", "STORE-TRANSFER", new DateOnly(2026, 10, 31), 100m, default));
        var cash = await fixture.Call("CompleteBranchCashSale", new { schemaVersion = 1, context = Context("TRANSFER-CASH", "SESSION-2"), expectedVersion = 5, tenderedAmount = due + 10 }, principal: CancelPaymentPrincipal());
        Assert.Equal(200, cash.Status); Assert.Equal(due, cash.Body.GetProperty("appliedAmount").GetDecimal()); Assert.Equal(10, cash.Body.GetProperty("changeAmount").GetDecimal());
        Assert.Equal("Closed", await fixture.Scalar("SELECT status FROM table_sessions WHERE table_session_id='SESSION-1';"));
        Assert.Equal("Completed", await fixture.Scalar("SELECT status FROM table_sessions WHERE table_session_id='SESSION-2';"));
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM production_order_snapshots;"));
        var history = await fixture.Call("GetCashHistoryEvents", routeValue: "TRANSFER-CASH", principal: LifecyclePrincipal());
        Assert.Equal(200, history.Status);
        Assert.Equal(3, history.Body.GetProperty("events").EnumerateArray().Count(item => item.GetProperty("session").GetProperty("action").GetString() == "TransferItems"));
    }

    [Fact]
    public async Task Transfer_items_keeps_session_bill_discounts_and_snapshots_and_preview_matches_committed_totals()
    {
        await using var fixture = await Fixture.CreateAsync(); var request = await TransferSetup(fixture);
        await fixture.Execute("""
            UPDATE table_session_billing_policy SET bill_discount_kind='FixedAmount',bill_discount_requested_value='20' WHERE table_session_id='SESSION-1';
            UPDATE table_session_billing_policy SET bill_discount_kind='Percentage',bill_discount_requested_value='10',vat_rate='7',service_charge_rate='10' WHERE table_session_id='SESSION-2';
            UPDATE master_data_sellable_items SET display_name='CURRENT',resolved_price='999';
            """);
        request = await PreviewTransfer(fixture, request);
        var accepted = await fixture.Call("CommitTransferItems", request, principal: CancelPaymentPrincipal()); Assert.Equal(200, accepted.Status);
        foreach (var (session, property) in new[] { ("SESSION-1", "sourceAfter"), ("SESSION-2", "destinationAfter") })
        {
            var detail = await fixture.Call("GetBranchOrderingSessionDetail", routeValue: session, principal: CancelPaymentPrincipal()); Assert.Equal(200, detail.Status);
            var actual = detail.Body.GetProperty("billPreviewTotals"); var expected = accepted.Body.GetProperty("preview").GetProperty(property);
            Assert.Equal(expected.GetProperty("amountDue").GetDecimal(), actual.GetProperty("netTotal").GetDecimal());
            Assert.Equal(expected.GetProperty("billDiscountAmount").GetDecimal(), actual.GetProperty("billDiscountAmount").GetDecimal());
        }
        Assert.Equal("20", await fixture.Scalar("SELECT bill_discount_requested_value FROM table_session_billing_policy WHERE table_session_id='SESSION-1';"));
        Assert.Equal("10", await fixture.Scalar("SELECT bill_discount_requested_value FROM table_session_billing_policy WHERE table_session_id='SESSION-2';"));
        Assert.DoesNotContain("CURRENT", (await fixture.Scalar("SELECT original_snapshot_json FROM transfer_items_lines;"))!);
    }

    [Fact]
    public async Task Transfer_items_parallel_exact_commands_commit_once_and_conflicting_preview_loses_without_partial_effects()
    {
        await using var fixture = await Fixture.CreateAsync(); var request = await PreviewTransfer(fixture, await TransferSetup(fixture));
        var other = await PreviewTransfer(fixture, request with { CommandRequestId = Guid.NewGuid().ToString("D"), PreviewToken = null });
        var same = await Task.WhenAll(Enumerable.Range(0, 2).Select(_ => fixture.Call("CommitTransferItems", request, principal: CancelPaymentPrincipal())));
        Assert.All(same, result => Assert.Equal(200, result.Status)); Assert.Equal(same[0].Body.GetRawText(), same[1].Body.GetRawText());
        Assert.Equal(409, (await fixture.Call("CommitTransferItems", other, principal: CancelPaymentPrincipal())).Status);
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM transfer_items_commands;")); Assert.Equal("2", await fixture.Scalar("SELECT COUNT(*) FROM order_lines;"));
        Assert.Equal("2", await fixture.Scalar("SELECT COUNT(*) FROM table_sessions WHERE version=2;"));
    }

    [Fact]
    public async Task Transfer_items_changed_financial_source_invalidates_preview_even_without_a_version_change()
    {
        await using var fixture = await Fixture.CreateAsync(); var request = await PreviewTransfer(fixture, await TransferSetup(fixture));
        await fixture.Execute("UPDATE order_lines SET unit_price='200';");
        var rejected = await fixture.Call("CommitTransferItems", request, principal: CancelPaymentPrincipal());
        Assert.Equal(409, rejected.Status); Assert.Equal("TransferPreviewChanged", rejected.Body.GetProperty("errorCode").GetString());
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_items_commands;"));
    }

    [Fact]
    public async Task Transfer_items_owner_read_is_private_and_corrupt_lineage_is_unavailable_without_repair()
    {
        await using var fixture = await Fixture.CreateAsync(); var request = await PreviewTransfer(fixture, await TransferSetup(fixture));
        Assert.Equal(200, (await fixture.Call("CommitTransferItems", request, principal: CancelPaymentPrincipal())).Status);
        var other = CancelPaymentPrincipal(); var claims = (System.Security.Claims.ClaimsIdentity)other.Identities.First();
        claims.RemoveClaim(claims.FindFirst(Pos.Branch.Api.Security.BranchPosClaimTypes.EmployeeId)!); claims.AddClaim(new(Pos.Branch.Api.Security.BranchPosClaimTypes.EmployeeId, "OTHER"));
        Assert.Equal(404, (await fixture.Call("GetTransferItems", commandRequestId: request.CommandRequestId, principal: other)).Status);
        await Assert.ThrowsAsync<Microsoft.Data.Sqlite.SqliteException>(() => fixture.Execute("UPDATE transfer_items_lines SET allocation_json='{}';"));
        await fixture.Execute("DROP TRIGGER transfer_items_line_no_update; UPDATE transfer_items_lines SET allocation_json='{}';");
        Assert.Equal(503, (await fixture.Call("GetTransferItems", commandRequestId: request.CommandRequestId, principal: CancelPaymentPrincipal())).Status);
        Assert.Equal(503, (await fixture.Call("CommitTransferItems", request, principal: CancelPaymentPrincipal())).Status);
        Assert.Equal("{}", await fixture.Scalar("SELECT allocation_json FROM transfer_items_lines;"));
    }

    [Fact]
    public async Task Transfer_items_migration_45_is_additive_and_idempotent_and_new_readiness_fails_closed()
    {
        await using var fixture = await Fixture.CreateAsync(keepWalAlive: false); _ = await TransferSetup(fixture);
        await fixture.Execute("DROP TABLE transfer_items_lines; DROP TABLE transfer_items_commands; ALTER TABLE order_lines DROP COLUMN transferred_quantity; PRAGMA user_version=45;");
        Assert.False(SqliteBranchOrderingReadinessProbe.IsReady(fixture.Path));
        var store = new SqliteTableSessionCommandStore(fixture.Path); await store.InitializeAsync(); await store.InitializeAsync();
        Assert.Equal("50", await fixture.Scalar("PRAGMA user_version;")); Assert.True(SqliteBranchOrderingReadinessProbe.IsReady(fixture.Path));
        Assert.Equal("3", await fixture.Scalar("SELECT active_quantity FROM order_lines;")); Assert.Equal("0", await fixture.Scalar("SELECT transferred_quantity FROM order_lines;"));
    }

    [Fact]
    public async Task Transfer_items_corrupt_receipt_cannot_recover_replay_or_prepare_print_source()
    {
        await using var fixture = await Fixture.CreateAsync(); var request = await PreviewTransfer(fixture, await TransferSetup(fixture));
        Assert.Equal(200, (await fixture.Call("CommitTransferItems", request, principal: CancelPaymentPrincipal())).Status);
        await fixture.Execute("DROP TRIGGER transfer_items_command_no_update; UPDATE transfer_items_commands SET receipt_json=json_set(receipt_json,'$.Preview.SourceAfter.AmountDue',999);");
        Assert.Equal(503, (await fixture.Call("GetTransferItems", commandRequestId: request.CommandRequestId, principal: CancelPaymentPrincipal())).Status);
        Assert.Equal(503, (await fixture.Call("CommitTransferItems", request, principal: CancelPaymentPrincipal())).Status);
        var job = (await fixture.Scalar("SELECT print_job_id FROM transfer_notice_outbox LIMIT 1;"))!;
        await Assert.ThrowsAsync<InvalidDataException>(() => new SqliteTransferNoticeContentSource(fixture.Path).ReadAsync("BRANCH-01", job));
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_attempts;"));
    }

    [Fact]
    public async Task Transfer_items_cancellation_reservations_block_moves_and_fake_transferred_markers_cannot_close_tables()
    {
        await using var fixture = await Fixture.CreateAsync(); var request = await TransferSetup(fixture);
        foreach (var session in new[] { "SESSION-1", "SESSION-2" })
        {
            await fixture.Execute($"INSERT INTO cancellation_requests VALUES('BRANCH-01','PENDING-{session}','{session}','CancellationRequested');");
            var result = await fixture.Call("PreviewTransferItems", request, principal: CancelPaymentPrincipal()); Assert.Equal(409, result.Status);
            Assert.Equal("OpenCancellationRequest", result.Body.GetProperty("errorCode").GetString());
            await fixture.Execute($"DELETE FROM cancellation_requests WHERE cancellation_request_id='PENDING-{session}';");
        }
        await fixture.Execute("UPDATE order_lines SET active_quantity=0,transferred_quantity=original_quantity;");
        Assert.Equal(409, (await fixture.Call("CloseBranchTable", CloseEmpty(reason: "Unproven transfer"), principal: CancelPaymentPrincipal())).Status);
        Assert.Equal("Ordering", await fixture.Scalar("SELECT status FROM table_sessions WHERE table_session_id='SESSION-1';"));
    }

    [Fact]
    public async Task Transfer_items_percentage_is_preserved_and_moved_lines_keep_cancellation_identity_and_toppings()
    {
        await using var fixture = await Fixture.CreateAsync(); var request = await TransferSetup(fixture);
        await fixture.Execute("UPDATE order_lines SET discount_kind='Percentage',discount_requested_value='15';");
        request = await PreviewTransfer(fixture, request with { Items = [request.Items[0] with { NotifyQuantity = 0 }] });
        var result = await fixture.Call("CommitTransferItems", request, principal: CancelPaymentPrincipal()); Assert.Equal(200, result.Status);
        Assert.Equal("2", await fixture.Scalar("SELECT COUNT(*) FROM order_lines WHERE discount_kind='Percentage' AND discount_requested_value='15';"));
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_outbox;"));
        var moved = result.Body.GetProperty("preview").GetProperty("lines")[0].GetProperty("destinationOrderLineId").GetString()!;
        var store = new SqliteTableSessionCommandStore(fixture.Path);
        Assert.True(await store.ExecuteAtomicallyAsync((transaction, token) => transaction.TryReserveCancellationAsync("BRANCH-01", "SESSION-2", "MOVED-CANCEL", new Dictionary<string, int> { [moved] = 1 }, token), default));
        Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM order_line_options WHERE order_line_id LIKE 'transfer:%';"));
    }
}

using System.Security.Claims;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    [Fact]
    public async Task Fixture_database_images_keep_schema_changes_private_and_leave_the_template_intact()
    {
        await using var first = await Fixture.CreateAsync(); await using var second = await Fixture.CreateAsync();
        const string trigger = "SELECT COUNT(*) FROM sqlite_master WHERE type='trigger' AND name='draft_price_no_update';";
        Assert.Equal("1", await first.Scalar(trigger)); Assert.Equal("1", await second.Scalar(trigger));
        await first.Execute("DROP TRIGGER draft_price_no_update;");
        Assert.Equal("0", await first.Scalar(trigger)); Assert.Equal("1", await second.Scalar(trigger));
        await using var later = await Fixture.CreateAsync(); Assert.Equal("1", await later.Scalar(trigger));
        Assert.NotEqual(first.Path, second.Path); Assert.NotEqual(first.Path, later.Path);
    }
    [Fact]
    public async Task Repeated_endpoint_calls_read_fresh_fixture_services_and_isolated_databases()
    {
        await using var first = await Fixture.CreateAsync(); await using var second = await Fixture.CreateAsync();
        Assert.Equal(200, (await first.Call("ListActiveBranchTableSessions")).Status);
        Assert.Equal(200, (await second.Call("ListActiveBranchTableSessions")).Status);
        await first.Execute("UPDATE master_data_sellable_items SET resolved_price='210' WHERE master_data_version='OLD' AND sellable_item_id='ITEM-1';");
        Assert.Equal(200, (await first.Call("OpenBranchTable", Open("CACHE-OPEN", "SESSION-1", "A01"))).Status);
        Assert.Equal(200, (await second.Call("OpenBranchTable", Open("CACHE-OPEN", "SESSION-1", "A01"))).Status);
        var firstMenu = await first.Call("GetBranchSessionMenu", routeValue: "SESSION-1");
        var secondMenu = await second.Call("GetBranchSessionMenu", routeValue: "SESSION-1");
        Assert.Equal(210, firstMenu.Body.GetProperty("items")[0].GetProperty("unitPrice").GetDecimal());
        Assert.Equal(100, secondMenu.Body.GetProperty("items")[0].GetProperty("unitPrice").GetDecimal());
    }
    [Fact]
    public async Task Repeated_endpoint_calls_authenticate_each_request_instead_of_reusing_prior_results()
    {
        await using var fixture = await Fixture.CreateAsync();
        Assert.Equal(200, (await fixture.Call("GetCashHistory", principal: LifecyclePrincipal())).Status);
        Assert.Equal(403, (await fixture.Call("GetCashHistory", principal: LifecyclePrincipal("Mobile"))).Status);
        Assert.Equal(403, (await fixture.Call("GetCashHistory", principal: new ClaimsPrincipal())).Status);
        Assert.Equal(200, (await fixture.Call("GetCashHistory", principal: LifecyclePrincipal())).Status);
    }

    [Fact]
    public async Task Fixture_endpoint_templates_read_each_request_runtime_mode_from_its_own_services()
    {
        await using var enabled = await Fixture.CreateAsync(noticeRuntimeEnabled: true);
        await using var disabled = await Fixture.CreateAsync(noticeRuntimeEnabled: false);
        await CaptureRuntimeNotices(enabled); await CaptureRuntimeNotices(disabled);
        foreach (var fixture in new[] { enabled, disabled, enabled })
        {
            var result = await fixture.Call("GetBranchTableChangeNotices", routeValue: "MOVE-1", principal: CancelPaymentPrincipal());
            Assert.Equal(200, result.Status);
            Assert.Equal(ReferenceEquals(fixture, enabled), result.Body.GetProperty("dispatchEnabled").GetBoolean());
            Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM transfer_notice_attempts;"));
        }
    }

    [Fact]
    public async Task Fixture_endpoint_templates_do_not_capture_pins_permissions_or_disposed_fixture_services()
    {
        var firstPins = new ReprintPins(); var secondPins = new ReprintPins();
        await using var second = await Fixture.CreateAsync(pinValidator: secondPins);
        var secondCommand = await DraftPriceSetup(second);
        await using (var first = await Fixture.CreateAsync(pinValidator: firstPins))
        {
            var firstCommand = await DraftPriceSetup(first); await PricePermission(first, 3, false);
            Assert.Equal(403, (await first.Call("AuthorizeBranchDraftPrice", rawJson: DraftPriceJson(firstCommand), principal: LifecyclePrincipal())).Status);
            Assert.Equal(0, secondPins.Calls);
            Assert.Equal(200, (await second.Call("AuthorizeBranchDraftPrice", rawJson: DraftPriceJson(secondCommand), principal: LifecyclePrincipal())).Status);
            Assert.Equal(1, secondPins.Calls);
            Assert.Equal("0", await first.Scalar("SELECT COUNT(*) FROM draft_price_authorizations;"));
        }
        Assert.Equal(200, (await second.Call("GetBranchDraftPrice", commandRequestId: secondCommand.CommandRequestId, principal: LifecyclePrincipal())).Status);
        await PricePermission(second, 3, false);
        var next = secondCommand with { CommandRequestId = Guid.NewGuid().ToString("D"), ExpectedVersion = 2, PreviousAuthorizationId = secondCommand.CommandRequestId };
        Assert.Equal(403, (await second.Call("AuthorizeBranchDraftPrice", rawJson: DraftPriceJson(next), principal: LifecyclePrincipal())).Status);
        Assert.Equal("1", await second.Scalar("SELECT COUNT(*) FROM draft_price_authorizations;"));
    }

    [Fact]
    public async Task Fixture_endpoint_templates_keep_captured_configuration_handlers_private_and_reloadable()
    {
        var firstPins = new ReprintPins(); var secondPins = new ReprintPins();
        await using var first = await Fixture.CreateAsync(pinValidator: firstPins, enableManualDrawerQueue: true);
        await using var second = await Fixture.CreateAsync(pinValidator: secondPins, enableManualDrawerQueue: true);
        await ConfigureDrawer(first); await ConfigureDrawer(second);
        Assert.Equal(200, (await DrawerQueue(first, DrawerRequest())).Status); Assert.Equal(1, firstPins.Calls);
        first.ConfigureManualDrawerQueue("false");
        Assert.Equal(503, (await DrawerQueue(first, DrawerRequest())).Status); Assert.Equal(1, firstPins.Calls);
        Assert.Equal(200, (await DrawerQueue(second, DrawerRequest())).Status); Assert.Equal(1, secondPins.Calls);
        first.ConfigureManualDrawerQueue("true"); second.ConfigureManualDrawerQueue("false");
        Assert.Equal(200, (await DrawerQueue(first, DrawerRequest())).Status); Assert.Equal(2, firstPins.Calls);
        Assert.Equal(503, (await DrawerQueue(second, DrawerRequest())).Status); Assert.Equal(1, secondPins.Calls);
        Assert.Equal("2:2:2:2", await DrawerCounts(first)); Assert.Equal("1:1:1:1", await DrawerCounts(second));
    }

    [Fact]
    public async Task Fixture_private_routes_honor_disabled_configuration_before_first_binding_and_later_reload()
    {
        var pins = new ReprintPins();
        await using var fixture = await Fixture.CreateAsync(pinValidator: pins, enableManualDrawerQueue: true);
        await ConfigureDrawer(fixture);
        fixture.ConfigureManualDrawerQueue("false");
        Assert.Equal(503, (await DrawerQueue(fixture, DrawerRequest())).Status);
        Assert.Equal(0, pins.Calls);
        Assert.Equal("0:0:0:0", await DrawerCounts(fixture));
        fixture.ConfigureManualDrawerQueue("true");
        Assert.Equal(200, (await DrawerQueue(fixture, DrawerRequest())).Status);
        Assert.Equal(1, pins.Calls);
        fixture.ConfigureManualDrawerQueue("false");
        Assert.Equal(503, (await DrawerQueue(fixture, DrawerRequest())).Status);
        Assert.Equal(1, pins.Calls);
        Assert.Equal("1:1:1:1", await DrawerCounts(fixture));
    }

    [Fact]
    public async Task Fixture_wal_lifetimes_keep_full_commits_and_private_database_state()
    {
        await using var first = await Fixture.CreateAsync(); await using var second = await Fixture.CreateAsync();
        foreach (var fixture in new[] { first, second })
        {
            Assert.Equal("wal", await fixture.Scalar("PRAGMA journal_mode;"));
            Assert.Equal("2", await fixture.Scalar("PRAGMA synchronous;"));
            Assert.Equal("1000", await fixture.Scalar("PRAGMA wal_autocheckpoint;"));
        }
        Assert.Equal(200, (await first.Call("OpenBranchTable", Open("WAL-OPEN", "SESSION-1", "A01"))).Status);
        Assert.True(File.Exists(first.Path + "-wal"));
        Assert.Equal("1", await first.Scalar("SELECT COUNT(*) FROM table_sessions;"));
        Assert.Equal("0", await second.Scalar("SELECT COUNT(*) FROM table_sessions;"));
        await first.CloseDatabaseLifetimeAsync();
        Assert.Equal("1", await first.Scalar("SELECT COUNT(*) FROM table_sessions;"));
        Assert.Equal("0", await second.Scalar("SELECT COUNT(*) FROM table_sessions;"));
    }

    [Fact]
    public async Task Fixture_cancelled_transfer_evidence_survives_closing_every_connection_and_reinitialization()
    {
        await using var fixture = await Fixture.CreateAsync(); var s = await CancelledCopiesSetup(fixture, true, count: 2, attempts: 2);
        Assert.True(File.Exists(fixture.Path + "-wal"));
        var before = await PrintHistoryFingerprint(fixture);
        await fixture.CloseDatabaseLifetimeAsync();
        await new Pos.Branch.Infrastructure.Sqlite.SqliteTableSessionCommandStore(fixture.Path).InitializeAsync();
        foreach (var route in new[] { CancelPrint, CancelAttempts, CancelCopies, CancelCopyAttempts })
        {
            var result = await fixture.Call(route, commandRequestId: s.Root, transferRequestId: s.Transfer, printJobId: s.Job, copyPrintJobId: s.Copy, principal: HistoryViewer());
            Assert.Equal(200, result.Status); Assert.Equal(s.Root, result.Body.GetProperty("commandRequestId").GetString());
        }
        Assert.Equal(before, await PrintHistoryFingerprint(fixture));
        Assert.Equal("wal", await fixture.Scalar("PRAGMA journal_mode;"));
        Assert.Equal("2", await fixture.Scalar("PRAGMA synchronous;"));
    }
}

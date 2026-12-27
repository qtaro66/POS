using System.Net;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Microsoft.Data.Sqlite;
using Pos.Application.Printing;
using Pos.Application.Security;
using Pos.Branch.Api.Ordering;
using Pos.Branch.Api.Security;
using Pos.Branch.Api.Synchronization;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Contracts.Ordering;

if (args is ["--central", var fixtureId])
{
    await CentralFixture.RunAsync(Path.Combine(Path.GetTempPath(), $"pc-pos-browser-{Guid.ParseExact(fixtureId, "N"):N}"));
    return;
}

if (args.Length is < 1 or > 2 || !File.Exists(Path.Combine(args[0], "index.html")))
{
    throw new ArgumentException("Pass the path to the built PC POS dist directory.");
}

var alternate = Environment.GetEnvironmentVariable("POS_BROWSER_ALTERNATE_BRANCH") == "1";
var historyFixture = Environment.GetEnvironmentVariable("POS_BROWSER_HISTORY_FIXTURE") == "1";
var reportRecoveryFixture = Environment.GetEnvironmentVariable("POS_BROWSER_REPORT_RECOVERY_FIXTURE") == "1";
if (reportRecoveryFixture && (historyFixture || alternate || args.Length != 2))
{ throw new ArgumentException("Report recovery requires a fresh disposable default Branch."); }
var noticeCopyFixture = Environment.GetEnvironmentVariable("POS_BROWSER_NOTICE_COPY_FIXTURE") == "1";
var priceOverrideFixture = Environment.GetEnvironmentVariable("POS_BROWSER_PRICE_OVERRIDE_FIXTURE") == "1";
var draftPriceFixture = Environment.GetEnvironmentVariable("POS_BROWSER_DRAFT_PRICE_FIXTURE") == "1";
var cancelBillFixture = Environment.GetEnvironmentVariable("POS_BROWSER_CANCEL_BILL_FIXTURE") == "1";
var cancelledEventFixture = Environment.GetEnvironmentVariable("POS_BROWSER_CANCELLED_EVENT_FIXTURE") == "1";
var discountFixture = Environment.GetEnvironmentVariable("POS_BROWSER_DISCOUNT_FIXTURE") == "1";
var transferChainFixture = Environment.GetEnvironmentVariable("POS_BROWSER_TRANSFER_CHAIN_FIXTURE") == "1";
if (priceOverrideFixture && (!noticeCopyFixture || transferChainFixture || discountFixture)) { throw new ArgumentException("Price fixture requires isolated notice-copy mode without discount/chain mode."); }
if (draftPriceFixture && !priceOverrideFixture) { throw new ArgumentException("Draft price fixture requires isolated price override mode."); }
if (cancelBillFixture && !priceOverrideFixture) { throw new ArgumentException("Cancel bill fixture requires isolated price override mode."); }
if (cancelledEventFixture && !cancelBillFixture) { throw new ArgumentException("Cancelled event fixture requires isolated bill cancellation mode."); }
if (discountFixture && (!noticeCopyFixture || transferChainFixture)) { throw new ArgumentException("Discount fixture requires isolated notice-copy mode without transfer-chain mode."); }
if (transferChainFixture && !noticeCopyFixture) { throw new ArgumentException("Transfer-chain fixture requires isolated notice-copy mode."); }
if (noticeCopyFixture && (historyFixture || alternate)) { throw new ArgumentException("Notice-copy fixture requires its isolated default Branch."); }
var reprintFixture = historyFixture && Environment.GetEnvironmentVariable("POS_BROWSER_REPRINT_FIXTURE") == "1";
var drawerQueueFixture = historyFixture && Environment.GetEnvironmentVariable("POS_BROWSER_DRAWER_QUEUE_FIXTURE") == "1";
var drawerPublicationFixture = drawerQueueFixture &&
    Environment.GetEnvironmentVariable("POS_BROWSER_DRAWER_READINESS_FIXTURE") == "1" &&
    Environment.GetEnvironmentVariable("POS_BROWSER_DRAWER_PUBLICATION_FIXTURE") == "1";
var drawerOutcomeFixture = drawerPublicationFixture &&
    Environment.GetEnvironmentVariable("POS_BROWSER_DRAWER_OUTCOME_FIXTURE") == "1";
var reprintHistoryFixture = reprintFixture && Environment.GetEnvironmentVariable("POS_BROWSER_REPRINT_HISTORY_FIXTURE") == "1";
var branch = alternate ? "BROWSER-TEST-B" : "BROWSER-TEST";
var port = alternate ? 17445 : 17443;
const string SecondEmployee = "TEST-EMPLOYEE-B";
const string SecondPin = "000001";
const string Employee = "TEST-EMPLOYEE";
var pin = RandomNumberGenerator.GetInt32(100000, 1000000).ToString(System.Globalization.CultureInfo.InvariantCulture);
var persistent = args.Length == 2;
var directory = persistent
    ? new DirectoryInfo(Path.Combine(Path.GetTempPath(), $"pc-pos-browser-{Guid.ParseExact(args[1], "N"):N}"))
    : Directory.CreateTempSubdirectory("pc-pos-browser-");
directory.Create();
var database = Path.Combine(directory.FullName, "branch.db");
try
{
    if (!File.Exists(database))
    {
        await new SqliteTableSessionCommandStore(database).InitializeAsync();
        await using (var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = database, Pooling = false }.ToString()))
        {
            await connection.OpenAsync();
            await using var command = connection.CreateCommand();
            command.CommandText = """
                INSERT INTO branch_employee_status VALUES ($branch, $employee, 'Active', $now, $now), ($branch, 'TEST-EMPLOYEE-B', 'Active', $now, $now);
                INSERT INTO master_data_packages VALUES ($branch,'TEST',1,$hash,$now,$now,'Active');
                INSERT INTO master_data_billing_policy VALUES ($branch,'TEST','TEST-CALC','0','0',2,'AwayFromZero');
                INSERT INTO master_data_sellable_items
                  (branch_id,master_data_version,sellable_item_id,item_kind,display_name,resolved_price,central_active,branch_catalog_enabled,production_station_id)
                  VALUES ($branch,'TEST','ITEM-1','Item','Browser test item','100',1,1,'TEST-KITCHEN');
                """;
            command.Parameters.AddWithValue("$branch", branch);
            command.Parameters.AddWithValue("$employee", Employee);
            command.Parameters.AddWithValue("$now", DateTimeOffset.UtcNow.ToString("O"));
            command.Parameters.AddWithValue("$hash", new string('A', 64));
            if (draftPriceFixture) command.CommandText += """
                INSERT INTO master_data_sellable_items
                  (branch_id,master_data_version,sellable_item_id,item_kind,display_name,resolved_price,central_active,branch_catalog_enabled,production_station_id)
                  VALUES ($branch,'TEST','OPT-PRICE','Topping','Browser price topping','10',1,1,NULL);
                INSERT INTO master_data_option_groups VALUES ($branch,'TEST','ITEM-1','PRICE-TOP','Price options','Topping',0,2,1,2,0);
                INSERT INTO master_data_option_group_items VALUES ($branch,'TEST','ITEM-1','PRICE-TOP','OPT-PRICE',0,0);
                """;
            await command.ExecuteNonQueryAsync();
        }

        List<RegistryTable> fixtureTables = [new("A01", "Browser table A01", "Test zone", 1), new("A02", "Browser table A02", "Test zone", 2)];
        if (transferChainFixture) fixtureTables.Add(new("A03", "Browser table A03", "Test zone", 3));
        if (Environment.GetEnvironmentVariable("POS_BROWSER_HOME_FLOOR_CASE") is string floorCase)
        {
            if (floorCase == "Empty") fixtureTables.Clear();
            else { fixtureTables.Add(new("A03", "Browser table A03", "Other zone", 3)); fixtureTables.Add(new("A04", "Browser table A04", null, 4)); }
        }
        await new SqliteTableRegistryStore(database).ApplyAsync(
            new TableRegistry(1, branch, "TEST", fixtureTables.ToArray()),
            CancellationToken.None);
        if (reportRecoveryFixture) { await ReportReadRecoveryFixture.SeedAsync(database, branch, Employee); }
        if (historyFixture)
        {
            await CashHistoryFixture.SeedAsync(database, branch, Employee,
                Environment.GetEnvironmentVariable("POS_BROWSER_CASH_PAGING_FIXTURE") == "1" ? 23 : 0);
            if (Environment.GetEnvironmentVariable("POS_BROWSER_HOME_STORE_CASE") is string homeStoreCase)
                await HomeStoreOverviewFixture.SeedAsync(database, branch, Employee, homeStoreCase);
            if (Environment.GetEnvironmentVariable("POS_BROWSER_HOME_PAYMENT_FIXTURE") == "1")
                await HomePaymentAttentionFixture.SeedAsync(database, branch, Employee);
            if (Environment.GetEnvironmentVariable("POS_BROWSER_HOME_CANCELLATION_CASE") is string cancellationCase)
                await HomeCancellationFixture.SeedAsync(database, branch, Employee, cancellationCase);
        }
        if (historyFixture && Environment.GetEnvironmentVariable("POS_BROWSER_DRAWER_READINESS_FIXTURE") == "1")
        { await DrawerReadinessFixture.SeedAsync(database, branch); }
        if (reprintHistoryFixture) { await KitchenReprintHistoryFixture.SeedAsync(database, branch, SecondEmployee, Employee); }
        if (noticeCopyFixture) { await TransferNoticeBrowserFixture.SeedProfileAsync(database, branch); }
        if (cancelledEventFixture) { await CancelledBillEventFixture.SeedAsync(database, branch, Employee, SecondEmployee, Environment.GetEnvironmentVariable("POS_BROWSER_CANCELLED_EVENT_PAGING_FIXTURE") == "1", Environment.GetEnvironmentVariable("POS_BROWSER_CANCELLED_ORDER_PAGING_FIXTURE") == "1" ? 23 : Environment.GetEnvironmentVariable("POS_BROWSER_CANCELLED_ORDER_EMPTY_FIXTURE") == "1" ? 0 : Environment.GetEnvironmentVariable("POS_BROWSER_CANCELLED_ORDER_SEARCH_FIXTURE") == "1" ? 3 : 1); }
        if (Environment.GetEnvironmentVariable("POS_BROWSER_CASH_DATE_SCOPE_CASE") is string cashDateCase)
        { await CashDateScopeFixture.SeedAsync(database, branch, cashDateCase); }
        if (Environment.GetEnvironmentVariable("POS_BROWSER_CASH_SHIFT_SEARCH_CASE") is string cashShiftCase)
        { await CashShiftSearchFixture.SeedAsync(database, branch, cashShiftCase); }
        if (Environment.GetEnvironmentVariable("POS_BROWSER_CANCELLED_AUDIT_SEARCH_CASE") is string auditCase)
        {
            if (!cancelBillFixture) throw new InvalidOperationException("Audit search fixture requires isolated cancellation mode.");
            await CancelledAuditSearchFixture.SeedAsync(database, branch, auditCase);
        }
        if (Environment.GetEnvironmentVariable("POS_BROWSER_CANCELLED_HISTORY_DATE_CASE") is string dateCase)
        {
            if (!cancelBillFixture) throw new InvalidOperationException("Date history fixture requires isolated cancellation mode.");
            await CancelledHistoryDateFixture.SeedAsync(database, branch, Employee, SecondEmployee, dateCase);
        }
        if (Environment.GetEnvironmentVariable("POS_BROWSER_TABLE_CHANGE_HISTORY_CASE") is string tableChangeCase)
        {
            if (!cancelBillFixture) throw new InvalidOperationException("Table change history fixture requires isolated cancellation mode.");
            await TableChangeHistoryFixture.SeedAsync(database, branch, Employee, SecondEmployee, tableChangeCase);
        }
        if (Environment.GetEnvironmentVariable("POS_BROWSER_CASH_TRANSFER_FIXTURE") == "1") { if (!priceOverrideFixture) throw new InvalidOperationException("Cash transfer fixture requires price mode."); await CashTransferFixture.SeedAsync(database, branch, Employee, SecondEmployee, Environment.GetEnvironmentVariable("POS_BROWSER_CASH_TRANSFER_CASE") ?? "Outgoing"); }
        if (Environment.GetEnvironmentVariable("POS_BROWSER_CASH_TRANSFER_COPY_CASE") is string copyMode)
        {
            if (Environment.GetEnvironmentVariable("POS_BROWSER_CASH_TRANSFER_FIXTURE") != "1") throw new InvalidOperationException("Cash transfer copy fixture requires cash transfer mode.");
            await CashTransferCopyFixture.SeedAsync(database, branch, Employee, copyMode);
        }
        if (Environment.GetEnvironmentVariable("POS_BROWSER_CASH_TRANSFER_PRINT_CASE") is string noticeMode)
        {
            if (Environment.GetEnvironmentVariable("POS_BROWSER_CASH_TRANSFER_FIXTURE") != "1") throw new InvalidOperationException("Cash transfer print fixture requires cash transfer mode.");
            if (noticeMode is "Unknown" or "Incoming" or "Paging" or "BranchRestart" or "StaffIsolation") await CashTransferPrintFixture.SeedAsync(database, branch, noticeMode == "Paging" ? 21 : 1);
        }
        if (Environment.GetEnvironmentVariable("POS_BROWSER_CASH_PRICE_FIXTURE") == "1") { if (!priceOverrideFixture) throw new InvalidOperationException("Cash price fixture requires price mode."); await CashPriceHistoryFixture.SeedAsync(database, branch, Employee, SecondEmployee, Environment.GetEnvironmentVariable("POS_BROWSER_CASH_PRICE_CASE") ?? "Discount"); }
        if (Environment.GetEnvironmentVariable("POS_BROWSER_CANCELLED_DRAFT_FIXTURE") == "1") { if (!cancelBillFixture) throw new InvalidOperationException("Draft history fixture requires cancellation fixture."); await CancelledBillDraftPriceFixture.SeedAsync(database, branch, Employee, SecondEmployee, Environment.GetEnvironmentVariable("POS_BROWSER_CANCELLED_DRAFT_CASE") ?? "Flow"); }
        if (Environment.GetEnvironmentVariable("POS_BROWSER_CANCELLED_ADJUSTMENT_FIXTURE") == "1") { if (!cancelBillFixture) throw new InvalidOperationException("Adjustment fixture requires cancellation fixture."); await CancelledBillAdjustmentFixture.SeedAsync(database, branch, Employee, SecondEmployee, Environment.GetEnvironmentVariable("POS_BROWSER_CANCELLED_ADJUSTMENT_EMPTY") == "1" ? 0 : Environment.GetEnvironmentVariable("POS_BROWSER_CANCELLED_ADJUSTMENT_PAGING") == "1" ? 11 : Environment.GetEnvironmentVariable("POS_BROWSER_CANCELLED_ADJUSTMENT_REMOVAL") == "1" ? 3 : 1); }
        if (Environment.GetEnvironmentVariable("POS_BROWSER_CANCELLED_TRANSFER_FIXTURE") == "1") { if (!cancelBillFixture) throw new InvalidOperationException("Cancelled transfer fixture requires cancellation fixture."); await CancelledBillTransferFixture.SeedAsync(database, branch, Employee, SecondEmployee, Environment.GetEnvironmentVariable("POS_BROWSER_CANCELLED_TRANSFER_INCOMING") == "1", Environment.GetEnvironmentVariable("POS_BROWSER_CANCELLED_TRANSFER_PAGING") == "1" ? 11 : Environment.GetEnvironmentVariable("POS_BROWSER_CANCELLED_TRANSFER_EMPTY") == "1" ? 0 : 1); }
        if (Environment.GetEnvironmentVariable("POS_BROWSER_CANCELLED_TRANSFER_PRINT_CASE") is string investigationMode)
        {
            if (Environment.GetEnvironmentVariable("POS_BROWSER_CANCELLED_TRANSFER_FIXTURE") != "1") throw new InvalidOperationException("Cancelled transfer investigation requires cancelled transfer mode.");
            await CancelledTransferInvestigationFixture.SeedAsync(database, branch, Employee, investigationMode);
        }
        if (cancelledEventFixture && Environment.GetEnvironmentVariable("POS_BROWSER_CANCELLED_PRINT_FIXTURE") is string printMode) { await CancelledBillPrintFixture.SeedAsync(database, branch, printMode, Environment.GetEnvironmentVariable("POS_BROWSER_CANCELLED_PRINT_PAGING_FIXTURE") == "1"); }
    }

    using var key = RSA.Create(2048);
    var request = new CertificateRequest("CN=PC POS browser fixture", key, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
    var san = new SubjectAlternativeNameBuilder();
    san.AddIpAddress(IPAddress.Loopback);
    request.CertificateExtensions.Add(san.Build());
    using var generatedCertificate = request.CreateSelfSigned(DateTimeOffset.UtcNow.AddMinutes(-1), DateTimeOffset.UtcNow.AddHours(1));

    using var certificate = X509CertificateLoader.LoadPkcs12(generatedCertificate.Export(X509ContentType.Pkcs12), null);

    var origin = $"https://127.0.0.1:{port}";
    var builder = WebApplication.CreateBuilder(new WebApplicationOptions
    {
        WebRootPath = Path.GetFullPath(args[0]),
        EnvironmentName = "BrowserTest"
    });
    builder.Configuration.Sources.Clear();
    builder.Configuration.AddInMemoryCollection();
    builder.WebHost.ConfigureKestrel(server => server.Listen(IPAddress.Loopback, port, listen => listen.UseHttps(certificate)));
    foreach (var section in new[] { "BranchDeviceAuthentication", "BranchEmployeeSessions", "BranchPairing", "BranchOrdering" })
    {
        builder.Configuration[section + ":Enabled"] = "true";
        builder.Configuration[section + ":DatabasePath"] = database;
    }
    builder.Configuration["BranchEmployeeSessions:Lifetime"] = "00:30:00";
    builder.Configuration["BranchPairing:ServiceOrigin"] = origin;
    builder.Configuration["BranchOrdering:EnableCashSaleTest"] = "true";
    builder.Configuration["BranchOrdering:EnableManualDrawerQueue"] = drawerQueueFixture.ToString();
    if (Environment.GetEnvironmentVariable("POS_BROWSER_HOME_CANCELLATION_CASE") is not null)
    {
        if (!historyFixture) throw new InvalidOperationException("Home cancellation test requires isolated history setup.");
        builder.Configuration["BranchOrdering:EnableCancellationConfirmation"] = "true";
        builder.Configuration["BranchOrdering:UntrackedCancellationItems:" + branch + ":0"] = "ITEM-1";
    }
    builder.Services.AddSingleton<IBranchEmployeePinValidator>(new FixturePinValidator(branch, Employee, pin, SecondEmployee, SecondPin));
    builder.Services.AddBranchDeviceAuthentication(builder.Configuration);
    builder.Services.AddBranchEmployeeSessions(builder.Configuration);
    builder.Services.AddBranchPairing(builder.Configuration);
    builder.Services.AddBranchOrdering(builder.Configuration);
    if (Environment.GetEnvironmentVariable("POS_BROWSER_HOME_PRINT_TARGET") == "1")
    {
        if (!historyFixture || Environment.GetEnvironmentVariable("POS_BROWSER_HOME_CANCELLATION_CASE") is not ("PrintTarget" or "Requested"))
            throw new InvalidOperationException("Home print test requires isolated cancellation setup.");
        builder.Configuration["PrintStatusQueries:Enabled"] = "true";
        builder.Services.AddSingleton<IPrintJobAttentionQuery>(new SqlitePrintJobAttentionQuery(database));
        builder.Services.AddSingleton<IBranchPrinterInventoryQuery>(new SqliteBranchPrinterInventoryQuery(database));
    }
    var permissions = new BranchEmployeePermissionCache(branch, Path.Combine(directory.FullName, "fixture-permissions.json"));
    using (var content = new MemoryStream(System.Text.Json.JsonSerializer.SerializeToUtf8Bytes(
        new Pos.Contracts.Security.BranchEmployeePermissionSnapshot(1, branch, 1,
            [new(Employee, true, false, true, reprintFixture, drawerQueueFixture), new(SecondEmployee, true, false, false, false, false, discountFixture || priceOverrideFixture, priceOverrideFixture, cancelBillFixture)]))))
    {
        await permissions.ApplyAsync(content, CancellationToken.None);
    }
    builder.Services.AddSingleton(permissions);
    if (persistent && !historyFixture && !reportRecoveryFixture && !noticeCopyFixture && Environment.GetEnvironmentVariable("POS_BROWSER_CASH_SHIFT_SEARCH_CASE") is null && Environment.GetEnvironmentVariable("POS_BROWSER_CASH_DATE_SCOPE_CASE") is null)
    {
        const string delivery = "BranchCloudOutboxDelivery:";
        builder.Configuration[delivery + "Enabled"] = "true";
        builder.Configuration[delivery + "DatabasePath"] = database;
        builder.Configuration[delivery + "BranchId"] = branch;
        builder.Configuration[delivery + "ServiceOrigin"] = CentralFixture.Origin;
        builder.Configuration[delivery + "DeliveryPath"] = "/api/v1/branch-events";
        builder.Configuration[delivery + "RetryDelay"] = "00:00:01";
        builder.Configuration[delivery + "MaximumRetryDelay"] = "00:00:02";
        builder.Configuration[delivery + "RequestTimeout"] = "00:00:02";
        builder.Services.AddSingleton<IBranchCloudDeliveryAuthenticatedHttpHandlerFactory>(new CentralFixture.Transport(directory.FullName));
        builder.Services.AddBranchCloudOutboxDelivery(builder.Configuration);
    }

    await using var app = builder.Build();
    app.UseDefaultFiles();
    app.UseStaticFiles();
    app.UseBranchPairingHttpsOnly(builder.Configuration);
    app.UseBranchEmployeeSessionHttpsOnly(builder.Configuration);
    app.UseBranchOrderingGuards(builder.Configuration);
    app.UseRouting();
    app.UseBranchPairingRateLimiting(builder.Configuration);
    app.Use(async (context, next) =>
    {
        // Every successfully paired device in this isolated database is a PC POS fixture.
        if (context.Request.Path == "/api/v1/employee-sessions")
        {
            await using var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = database, Mode = SqliteOpenMode.ReadOnly, Pooling = false }.ToString());
            await connection.OpenAsync(context.RequestAborted);
            await using var command = connection.CreateCommand();
            command.CommandText = "SELECT device_id FROM branch_devices WHERE branch_id = $branch ORDER BY device_id;";
            command.Parameters.AddWithValue("$branch", branch);
            var fixtureDevices = new List<string>();
            await using (var devices = await command.ExecuteReaderAsync(context.RequestAborted))
            {
                var index = 0;
                while (await devices.ReadAsync(context.RequestAborted))
                {
                    var device = devices.GetString(0);
                    var entry = $"BranchDeviceAuthentication:ProvisionedRoles:{index++}:";
                    builder.Configuration[entry + "BranchId"] = branch;
                    builder.Configuration[entry + "DeviceId"] = device;
                    builder.Configuration[entry + "Role"] = "PcPos";
                    fixtureDevices.Add(device);
                }
            }
            if (drawerPublicationFixture)
            {
                if (fixtureDevices.Count != 1) { throw new InvalidOperationException("Publication fixture requires exactly one paired terminal."); }
                if (drawerOutcomeFixture) { await DrawerOutcomeFixture.SeedAsync(database, branch, Employee, fixtureDevices[0]); }
                else { await DrawerPublicationFixture.SeedAsync(database, branch, Employee, fixtureDevices[0]); }
            }
        }
        await next(context);
        if (noticeCopyFixture && context.Request.Method == "POST" && context.Request.Path == "/api/v1/ordering/tables/change" && context.Response.StatusCode == 200)
        { await TransferNoticeBrowserFixture.RecordOriginalUnknownAsync(database, branch); }
    });
    app.UseBranchIdentity(builder.Configuration);
    app.MapBranchPairingRedemptionEndpointIfEnabled(builder.Configuration);
    app.MapBranchEmployeeSessionLoginEndpointIfEnabled(builder.Configuration);
    if (Environment.GetEnvironmentVariable("POS_BROWSER_FRESHNESS_EVIDENCE") == "1")
    {
        app.MapBranchEmployeeDataSyncStatusEndpointIfEnabled(builder.Configuration);
    }
    app.MapBranchOrderingIfEnabled(builder.Configuration);

    var pairing = await app.Services.GetRequiredService<BranchPairingTokenIssuanceService>().IssueAsync(branch, Employee);
    var secondPairing = await app.Services.GetRequiredService<BranchPairingTokenIssuanceService>().IssueAsync(branch, "TEST-PAIRING-OPERATOR");
    await app.StartAsync();
    Console.WriteLine($"Fixture PIN: {pin}");
    Console.WriteLine($"Fixture pairing: {origin}/#pair?v=1&branchId={branch}&pairingId={pairing.PairingId}&token={pairing.Token}");
    Console.WriteLine($"Fixture second pairing: {origin}/#pair?v=1&branchId={branch}&pairingId={secondPairing.PairingId}&token={secondPairing.Token}");
    await app.WaitForShutdownAsync();
}
finally
{
    SqliteConnection.ClearAllPools();
    if (!persistent) { directory.Delete(recursive: true); }
}

file sealed class FixturePinValidator(string branch, string employee, string expectedPin, string secondEmployee, string secondPin) : IBranchEmployeePinValidator
{
    public Task<VerifiedBranchEmployee?> ValidateActiveAsync(string branchId, ReadOnlyMemory<char> pin, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        if (branchId == branch && pin.Span.SequenceEqual(secondPin))
        {
            return Task.FromResult<VerifiedBranchEmployee?>(new(branch, secondEmployee));
        }
        return Task.FromResult(branchId == branch && pin.Span.SequenceEqual(expectedPin)
            ? new VerifiedBranchEmployee(branch, employee)
            : null);
    }
}

using System.Security.Claims;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.Sqlite;
using Pos.Application.Security;
using Pos.Application.TableSessions;
using Pos.Branch.Api.Printing;
using Pos.Branch.Api.Security;
using Pos.Branch.Api.Synchronization;
using Pos.Contracts.Ordering;
using Pos.Contracts.Printing;
using Pos.Contracts.Synchronization;

namespace Pos.Branch.Api.Ordering;

public static class BranchOrderingEndpoints
{
    public const string Prefix = "/api/v1/ordering";
    public const long MaxRequestBodySize = 64 * 1024;

    public static IEndpointRouteBuilder MapBranchOrderingIfEnabled(this IEndpointRouteBuilder endpoints, IConfiguration configuration)
    {
        ArgumentNullException.ThrowIfNull(endpoints);
        ArgumentNullException.ThrowIfNull(configuration);
        if (!configuration.GetSection(BranchOrderingOptions.SectionName).GetValue<bool>("Enabled")) { return endpoints; }
        var group = endpoints.MapGroup(Prefix).RequireAuthorization(BranchPosAuthorizationDefaults.CompleteIdentityPolicyName);
        group.MapGet("/manual-drawer/audit-delivery", ManualDrawerAuditDeliveryEndpoints.ReadAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0)).WithName("GetManualDrawerAuditDelivery");
        group.MapGet("/manual-drawer/readiness", ManualDrawerReadinessEndpoints.ReadAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0)).WithName("GetManualDrawerReadiness");
        group.MapGet("/manual-drawer/history", ManualDrawerHistoryEndpoints.ReadAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0)).WithName("GetManualDrawerHistory");
        group.MapPost("/manual-drawer/requests", (ClaimsPrincipal principal, ManualDrawerQueueEndpoints.Request? request,
            BranchOrderingRuntime runtime, [FromServices] BranchEmployeePinAuthenticationService pins, HttpContext context,
            CancellationToken token, [FromServices] BranchEmployeePermissionCache? permissions = null) =>
            ManualDrawerQueueEndpoints.QueueAsync(principal, request, runtime, pins, context, token, configuration, permissions))
            .AddEndpointFilter(new ManualDrawerQueueEndpoints.RequestFilter(configuration))
            .WithMetadata(new RequestSizeLimitAttribute(MaxRequestBodySize)).WithName("QueueManualDrawerRequest");
        group.MapGet("/manual-drawer/requests/{commandRequestId}", ManualDrawerQueueEndpoints.StatusAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0)).WithName("GetManualDrawerRequestStatus");
        group.MapGet("/manual-drawer/requests/{commandRequestId}/audit-delivery", ManualDrawerAuditRequestDeliveryEndpoints.ReadAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0)).WithName("GetManualDrawerAuditRequestDelivery");
        if (configuration.GetValue<bool>("BranchEmployeePermissionSync:Enabled"))
        {
            group.MapPost("/employee-permissions/refresh", BranchEmployeePermissionRefreshHttpHandler.HandleAsync)
                .WithMetadata(new RequestSizeLimitAttribute(0))
                .WithName("RefreshBranchEmployeePermissions");
        }
        group.MapPost("/sold-out/adjustments", BranchSoldOutAdjustmentHttpHandler.HandleAsync)
            .WithMetadata(new RequestSizeLimitAttribute(MaxRequestBodySize))
            .Produces<BranchSoldOutAdjustmentResponse>().Produces(400).Produces(401).Produces(403)
            .Produces<BranchSoldOutAdjustmentResponse>(404).Produces<BranchSoldOutAdjustmentResponse>(409)
            .Produces<BranchSoldOutAdjustmentResponse>(503).WithName("AdjustBranchSoldOut");
        group.MapGet("/sold-out/capability", BranchSoldOutAuthorization.Read)
            .WithMetadata(new RequestSizeLimitAttribute(0)).WithName("GetBranchSoldOutCapability");
        group.MapGet("/sold-out", BranchSoldOutHttpHandler.HandleAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0))
            .Produces<BranchSoldOutResponse>().Produces(400).Produces(503)
            .WithName("ListBranchSoldOut");
        group.MapGet("/branch-readiness", BranchReadinessHttpHandler.Handle)
            .WithMetadata(new RequestSizeLimitAttribute(0))
            .Produces<BranchReadinessResponse>()
            .WithName("GetBranchOrderingReadiness");
        group.MapGet("/home/operational-totals", CashHistoryEndpoints.HomeOperationalTotalsAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0))
            .Produces<Pos.Branch.Infrastructure.Sqlite.HomeOperationalTotals>().Produces(400).Produces(403).Produces(503).WithName("GetHomeOperationalTotals");
        group.MapGet("/home/cash-summary", CashHistoryEndpoints.HomeCashSummaryAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0))
            .Produces<Pos.Branch.Infrastructure.Sqlite.HomeCashSummary>().Produces(400).Produces(403).Produces(503).WithName("GetHomeCashSummary");
        group.MapGet("/transaction-history/cash-sales", CashHistoryEndpoints.ListAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0)).WithName("GetCashHistory");
        group.MapGet("/transaction-history/cancelled-bills", CancelledBillHistoryEndpoints.List)
            .WithMetadata(new RequestSizeLimitAttribute(0)).Produces<BranchCancelledBillPage>().WithName("GetCancelledBillHistory");
        group.MapGet("/transaction-history/cancelled-bills/{commandRequestId}", CancelledBillHistoryEndpoints.Detail)
            .WithMetadata(new RequestSizeLimitAttribute(0)).Produces<BranchCancelledBillDetail>().WithName("GetCancelledBillHistoryDetail");
        group.MapGet("/transaction-history/cancelled-bills/{commandRequestId}/events", CancelledBillHistoryEndpoints.Events)
            .WithMetadata(new RequestSizeLimitAttribute(0)).Produces<Pos.Branch.Infrastructure.Sqlite.CancelledBillHistoryEventPage>().WithName("GetCancelledBillHistoryEvents");
        group.MapGet("/transaction-history/cancelled-bills/{commandRequestId}/transfers", CancelledBillHistoryEndpoints.Transfers)
            .WithMetadata(new RequestSizeLimitAttribute(0)).Produces<Pos.Branch.Infrastructure.Sqlite.CancelledTransferPage>().WithName("GetCancelledBillHistoryTransfers");
        group.MapGet("/transaction-history/cancelled-bills/{commandRequestId}/draft-prices", CancelledBillHistoryEndpoints.DraftPrices)
            .WithMetadata(new RequestSizeLimitAttribute(0)).Produces<Pos.Branch.Infrastructure.Sqlite.CancelledDraftPricePage>().WithName("GetCancelledBillHistoryDraftPrices");
        group.MapGet("/transaction-history/cancelled-bills/{commandRequestId}/adjustments", CancelledBillHistoryEndpoints.Adjustments)
            .WithMetadata(new RequestSizeLimitAttribute(0)).Produces<Pos.Branch.Infrastructure.Sqlite.CancelledAdjustmentPage>().WithName("GetCancelledBillHistoryAdjustments");
        group.MapGet("/transaction-history/cancelled-bills/{commandRequestId}/production-orders", CancelledBillHistoryEndpoints.Orders)
            .WithMetadata(new RequestSizeLimitAttribute(0)).Produces<Pos.Branch.Infrastructure.Sqlite.CancelledBillOrderPage>().WithName("GetCancelledBillHistoryOrders");
        group.MapGet("/transaction-history/cancelled-bills/{commandRequestId}/production-orders/{snapshotId}", CancelledBillHistoryEndpoints.OrderDetail)
            .WithMetadata(new RequestSizeLimitAttribute(0)).Produces<Pos.Branch.Infrastructure.Sqlite.CancelledBillOrderDetail>().WithName("GetCancelledBillHistoryOrderDetail");
        group.MapGet("/transaction-history/cancelled-bills/{commandRequestId}/production-orders/{snapshotId}/print-evidence", CancelledBillHistoryEndpoints.PrintEvidence)
            .WithMetadata(new RequestSizeLimitAttribute(0)).Produces<Pos.Branch.Infrastructure.Sqlite.CancelledBillPrintEvidence>().WithName("GetCancelledBillHistoryPrintEvidence");
        group.MapGet("/transaction-history/cancelled-bills/{commandRequestId}/production-orders/{snapshotId}/print-evidence/{printJobId}/attempts", CancelledBillHistoryEndpoints.PrintAttempts)
            .WithMetadata(new RequestSizeLimitAttribute(0)).Produces<Pos.Branch.Infrastructure.Sqlite.CancelledBillPrintAttempts>().WithName("GetCancelledBillHistoryPrintAttempts");
        group.MapGet("/transaction-history/cash-sales/{requestId}", CashHistoryEndpoints.DetailAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0)).WithName("GetCashHistoryDetail");
        group.MapGet("/transaction-history/cash-sales/{requestId}/table-changes/{changeRequestId}/print-evidence", TableChangeHistoryEndpoints.CashPrint)
            .WithMetadata(new RequestSizeLimitAttribute(0)).Produces<Pos.Branch.Infrastructure.Sqlite.TableChangePrintEvidence>().WithName("GetCashTableChangePrint");
        group.MapGet("/transaction-history/cash-sales/{requestId}/table-changes/{changeRequestId}/print-jobs/{printJobId}/attempts", TableChangeHistoryEndpoints.CashAttempts)
            .WithMetadata(new RequestSizeLimitAttribute(0)).Produces<Pos.Branch.Infrastructure.Sqlite.TableChangePrintAttempts>().WithName("GetCashTableChangeAttempts");
        group.MapGet("/transaction-history/cancelled-bills/{commandRequestId}/table-changes/{changeRequestId}/print-evidence", TableChangeHistoryEndpoints.CancelledPrint)
            .WithMetadata(new RequestSizeLimitAttribute(0)).Produces<Pos.Branch.Infrastructure.Sqlite.TableChangePrintEvidence>().WithName("GetCancelledTableChangePrint");
        group.MapGet("/transaction-history/cancelled-bills/{commandRequestId}/table-changes/{changeRequestId}/print-jobs/{printJobId}/attempts", TableChangeHistoryEndpoints.CancelledAttempts)
            .WithMetadata(new RequestSizeLimitAttribute(0)).Produces<Pos.Branch.Infrastructure.Sqlite.TableChangePrintAttempts>().WithName("GetCancelledTableChangeAttempts");
        group.MapGet("/transaction-history/cash-sales/{requestId}/table-changes/{changeRequestId}/print-jobs/{printJobId}/copies", TableChangeHistoryEndpoints.CashCopies)
            .WithMetadata(new RequestSizeLimitAttribute(0)).Produces<Pos.Branch.Infrastructure.Sqlite.TableChangeCopiesPage>().WithName("GetCashTableChangeCopies");
        group.MapGet("/transaction-history/cash-sales/{requestId}/table-changes/{changeRequestId}/print-jobs/{printJobId}/copies/{copyPrintJobId}/attempts", TableChangeHistoryEndpoints.CashCopyAttempts)
            .WithMetadata(new RequestSizeLimitAttribute(0)).Produces<Pos.Branch.Infrastructure.Sqlite.TableChangeCopyAttempts>().WithName("GetCashTableChangeCopyAttempts");
        group.MapGet("/transaction-history/cancelled-bills/{commandRequestId}/table-changes/{changeRequestId}/print-jobs/{printJobId}/copies", TableChangeHistoryEndpoints.CancelledCopies)
            .WithMetadata(new RequestSizeLimitAttribute(0)).Produces<Pos.Branch.Infrastructure.Sqlite.TableChangeCopiesPage>().WithName("GetCancelledTableChangeCopies");
        group.MapGet("/transaction-history/cancelled-bills/{commandRequestId}/table-changes/{changeRequestId}/print-jobs/{printJobId}/copies/{copyPrintJobId}/attempts", TableChangeHistoryEndpoints.CancelledCopyAttempts)
            .WithMetadata(new RequestSizeLimitAttribute(0)).Produces<Pos.Branch.Infrastructure.Sqlite.TableChangeCopyAttempts>().WithName("GetCancelledTableChangeCopyAttempts");
        group.MapGet("/transaction-history/cash-sales/{requestId}/table-changes", TableChangeHistoryEndpoints.Cash)
            .WithMetadata(new RequestSizeLimitAttribute(0)).Produces<Pos.Branch.Infrastructure.Sqlite.TableChangeHistoryPage>().WithName("GetCashTableChanges");
        group.MapGet("/transaction-history/cancelled-bills/{commandRequestId}/table-changes", TableChangeHistoryEndpoints.Cancelled)
            .WithMetadata(new RequestSizeLimitAttribute(0)).Produces<Pos.Branch.Infrastructure.Sqlite.TableChangeHistoryPage>().WithName("GetCancelledTableChanges");
        group.MapGet("/transaction-history/cash-sales/{requestId}/events", CashHistoryEndpoints.EventsAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0)).WithName("GetCashHistoryEvents");
        group.MapGet("/transaction-history/cancelled-bills/{commandRequestId}/transfers/{transferRequestId}/print-evidence", CancelledBillHistoryEndpoints.TransferPrint)
            .WithMetadata(new RequestSizeLimitAttribute(0)).Produces<Pos.Branch.Infrastructure.Sqlite.CancelledTransferPrintEvidence>().WithName("GetCancelledTransferPrint");
        group.MapGet("/transaction-history/cancelled-bills/{commandRequestId}/transfers/{transferRequestId}/print-jobs/{printJobId}/attempts", CancelledBillHistoryEndpoints.TransferAttempts)
            .WithMetadata(new RequestSizeLimitAttribute(0)).Produces<Pos.Branch.Infrastructure.Sqlite.CancelledTransferPrintAttempts>().WithName("GetCancelledTransferAttempts");
        group.MapGet("/transaction-history/cancelled-bills/{commandRequestId}/transfers/{transferRequestId}/print-jobs/{printJobId}/copies", CancelledBillHistoryEndpoints.TransferCopies)
            .WithMetadata(new RequestSizeLimitAttribute(0)).Produces<Pos.Branch.Infrastructure.Sqlite.CancelledTransferCopiesPage>().WithName("GetCancelledTransferCopies");
        group.MapGet("/transaction-history/cancelled-bills/{commandRequestId}/transfers/{transferRequestId}/print-jobs/{printJobId}/copies/{copyPrintJobId}/attempts", CancelledBillHistoryEndpoints.TransferCopyAttempts)
            .WithMetadata(new RequestSizeLimitAttribute(0)).Produces<Pos.Branch.Infrastructure.Sqlite.CancelledTransferCopyAttempts>().WithName("GetCancelledTransferCopyAttempts");
        group.MapGet("/transaction-history/cash-sales/{requestId}/transfers/{commandRequestId}/print-jobs/{printJobId}/copies", CashHistoryEndpoints.TransferCopiesAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0)).Produces<Pos.Branch.Infrastructure.Sqlite.CashTransferCopiesPage>().WithName("GetCashTransferCopies");
        group.MapGet("/transaction-history/cash-sales/{requestId}/transfers/{commandRequestId}/print-jobs/{printJobId}/copies/{copyPrintJobId}/attempts", CashHistoryEndpoints.TransferCopyAttemptsAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0)).Produces<Pos.Branch.Infrastructure.Sqlite.CashTransferCopyAttempts>().WithName("GetCashTransferCopyAttempts");
        group.MapGet("/transaction-history/cash-sales/{requestId}/transfers/{commandRequestId}/print-evidence", CashHistoryEndpoints.TransferPrintAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0)).Produces<Pos.Branch.Infrastructure.Sqlite.CashTransferPrintEvidence>().WithName("GetCashTransferPrintEvidence");
        group.MapGet("/transaction-history/cash-sales/{requestId}/transfers/{commandRequestId}/print-jobs/{printJobId}/attempts", CashHistoryEndpoints.TransferPrintAttemptsAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0)).Produces<Pos.Branch.Infrastructure.Sqlite.CashTransferPrintAttempts>().WithName("GetCashTransferPrintAttempts");
        group.MapGet("/transaction-history/cash-sales/{requestId}/transfers", CashHistoryEndpoints.TransfersAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0)).Produces<Pos.Branch.Infrastructure.Sqlite.CashTransferPage>().WithName("GetCashHistoryTransfers");
        group.MapGet("/transaction-history/cash-sales/{requestId}/price-history", CashHistoryEndpoints.PricesAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0)).Produces<Pos.Branch.Infrastructure.Sqlite.CashPriceHistoryPage>().WithName("GetCashPriceHistory");
        group.MapGet("/transaction-history/cash-sales/{requestId}/shift-context", CashHistoryEndpoints.ShiftContextAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0)).WithName("GetCashHistoryShiftContext");
        group.MapGet("/transaction-history/cash-sales/{requestId}/receipt-preview", CashHistoryEndpoints.ReceiptPreviewAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0)).WithName("GetCashHistoryReceiptPreview");
        group.MapGet("/transaction-history/cash-sales/{requestId}/receipt-evidence", CashHistoryEndpoints.ReceiptEvidenceAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0)).WithName("GetCashHistoryReceiptEvidence");
        group.MapGet("/transaction-history/cash-sales/{requestId}/production-orders", CashHistoryEndpoints.ProductionOrdersAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0)).WithName("GetCashHistoryProductionOrders");
        group.MapGet("/transaction-history/cash-sales/{requestId}/production-orders/{snapshotId}", CashHistoryEndpoints.ProductionOrderDetailAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0)).WithName("GetCashHistoryProductionOrderDetail");
        group.MapGet("/transaction-history/cash-sales/{requestId}/production-orders/{snapshotId}/print-evidence", CashHistoryEndpoints.PrintEvidenceAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0)).WithName("GetCashHistoryPrintEvidence");
        group.MapGet("/transaction-history/cash-sales/{requestId}/production-orders/{snapshotId}/reprints", CashHistoryEndpoints.KitchenReprintsAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0)).WithName("GetCashHistoryKitchenReprints");
        group.MapGet("/transaction-history/cash-sales/{requestId}/production-orders/{snapshotId}/reprints/{commandRequestId}/attempts", CashHistoryEndpoints.KitchenReprintAttemptsAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0)).WithName("GetCashHistoryKitchenReprintAttempts");
        group.MapGet("/transaction-history/cash-sales/{requestId}/production-orders/{snapshotId}/print-jobs/{printJobId}/attempts", CashHistoryEndpoints.PrintAttemptsAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0)).WithName("GetCashHistoryPrintAttempts");
        group.MapPost("/transaction-history/cash-sales/{requestId}/production-orders/{snapshotId}/lines/{orderLineId}/reprints", KitchenReprintEndpoints.QueueAsync)
            .WithMetadata(new RequestSizeLimitAttribute(MaxRequestBodySize)).WithName("QueueKitchenReprint");
        group.MapGet("/transaction-history/kitchen-reprints/{commandRequestId}", KitchenReprintEndpoints.StatusAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0)).WithName("GetKitchenReprintStatus");
        group.MapGet("/cloud-replay-status", BranchCloudReplayStatusHttpHandler.HandleAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0))
            .Produces<BranchCloudReplayStatusResponse>().Produces<BranchCloudReplayStatusError>(400).Produces<BranchCloudReplayStatusError>(503)
            .WithName("GetBranchCloudReplayStatus");
        group.MapGet("/cloud-outbox-status", BranchCloudOutboxStatusHttpHandler.HandleAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0))
            .Produces<BranchCloudOutboxStatusResponse>().Produces<BranchCloudOutboxStatusError>(400).Produces<BranchCloudOutboxStatusError>(503)
            .WithName("GetBranchCloudOutboxStatus");
        group.MapGet("/store-lifecycle/requests/{requestId}", StoreLifecycleEndpoints.RequestStatusAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0)).WithName("GetStoreLifecycleRequest");
        group.MapPost("/store-lifecycle/requests/retire", StoreLifecycleEndpoints.RetireRequestAsync)
            .WithMetadata(new RequestSizeLimitAttribute(MaxRequestBodySize)).WithName("RetireStoreLifecycleRequest");
        group.MapGet("/store-lifecycle/workspace", StoreLifecycleEndpoints.WorkspaceAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0)).WithName("GetStoreLifecycleWorkspace");
        group.MapGet("/store-lifecycle/{storeSessionId}/shifts/{shiftId}/closing", StoreLifecycleEndpoints.ShiftClosingAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0)).WithName("GetStoreShiftClosing");
        group.MapGet("/delivery-overview", StoreLifecycleEndpoints.DeliveryOverviewAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0)).WithName("GetDeliveryOverview");
        group.MapGet("/store-lifecycle/closing-reports", StoreLifecycleEndpoints.ClosingReportsAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0)).WithName("GetClosingReports");
        group.MapGet("/store-lifecycle/closing-reports/delivery", StoreLifecycleEndpoints.ClosingReportDeliveryAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0)).WithName("GetClosingReportDelivery");
        group.MapGet("/store-lifecycle/closing-reports/{requestId}", StoreLifecycleEndpoints.ClosingReportDetailAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0)).WithName("GetClosingReportDetail");
        group.MapGet("/store-lifecycle/closing-outbox", StoreLifecycleEndpoints.ClosingOutboxAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0)).WithName("GetStoreClosingOutbox");
        group.MapGet("/store-lifecycle/current", StoreLifecycleEndpoints.CurrentAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0)).WithName("GetCurrentStoreLifecycle");
        group.MapGet("/store-lifecycle/{storeSessionId}", StoreLifecycleEndpoints.StatusAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0)).WithName("GetStoreLifecycle");
        group.MapPost("/store-lifecycle", StoreLifecycleEndpoints.HandleAsync)
            .WithMetadata(new RequestSizeLimitAttribute(MaxRequestBodySize)).WithName("ExecuteStoreLifecycle");
        group.MapPost("/session/end", BranchOrderingHttpHandlers.EndSessionAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0))
            .WithName("EndBranchOrderingSession");
        group.MapPost("/tables/open", BranchOrderingHttpHandlers.OpenAsync)
            .WithMetadata(new RequestSizeLimitAttribute(MaxRequestBodySize))
            .Produces<BranchOrderingCommandResponse>().Produces<BranchOrderingCommandResponse>(409)
            .WithName("OpenBranchTable");
        if (configuration.GetValue<bool>("BranchOrdering:EnableCashSaleTest"))
        {
            group.MapGet("/test-cash-cycle/status", TestCashCycleEndpoints.StatusAsync);
            group.MapPost("/test-cash-cycle", TestCashCycleEndpoints.HandleAsync)
                .WithMetadata(new RequestSizeLimitAttribute(MaxRequestBodySize));
            group.MapGet("/test-cash-cycle/receipts/{receiptNumber}", TestCashCycleEndpoints.ReceiptAsync);
            group.MapPost("/test-cash-cycle/receipts/{receiptNumber}/simulate", TestCashCycleEndpoints.SimulateReceiptAsync)
                .WithMetadata(new RequestSizeLimitAttribute(MaxRequestBodySize));
            group.MapPost("/tables/complete-cash-sale", BranchOrderingHttpHandlers.CompleteCashSaleAsync)
                .WithMetadata(new RequestSizeLimitAttribute(MaxRequestBodySize))
                .WithName("CompleteBranchCashSale");
        }
        group.MapPost("/tables/request-payment", BranchOrderingHttpHandlers.RequestPaymentAsync)
            .WithMetadata(new RequestSizeLimitAttribute(MaxRequestBodySize))
            .Produces<BranchOrderingCommandResponse>().Produces<BranchOrderingCommandResponse>(409)
            .WithName("RequestBranchTablePayment");
        group.MapPost("/tables/cancel-payment-request", BranchOrderingHttpHandlers.CancelPaymentRequestAsync)
            .WithMetadata(new RequestSizeLimitAttribute(MaxRequestBodySize))
            .Produces<BranchOrderingCommandResponse>().Produces<BranchOrderingCommandResponse>(409)
            .WithName("CancelBranchTablePaymentRequest");
        group.MapPost("/tables/change", BranchOrderingHttpHandlers.ChangeTableAsync)
            .WithMetadata(new RequestSizeLimitAttribute(MaxRequestBodySize))
            .Produces<BranchOrderingCommandResponse>().Produces<BranchOrderingCommandResponse>(409)
            .WithName("ChangeBranchTable");
        group.MapGet("/tables/change/{requestId}/notices", BranchOrderingHttpHandlers.TransferNoticesAsync)
            .Produces<BranchTransferNoticeStatus>().WithName("GetBranchTableChangeNotices");
        group.MapGet("/tables/change/{requestId}/notices/{printJobId}/inspection", BranchOrderingHttpHandlers.TransferNoticeInspectionAsync)
            .Produces<BranchTransferNoticeInspection>().WithName("GetBranchTableChangeNoticeInspection");
        group.MapGet("/tables/change/{requestId}/notices/{printJobId}/attempts", BranchOrderingHttpHandlers.TransferNoticeAttemptsAsync)
            .Produces<BranchTransferNoticeAttemptsPage>().WithName("GetBranchTableChangeNoticeAttempts");
        group.MapPost("/tables/change/{requestId}/notices/{printJobId}/reprints", TransferNoticeReprintEndpoints.Queue)
            .WithMetadata(new RequestSizeLimitAttribute(MaxRequestBodySize)).Produces<BranchTransferNoticeReprintReceipt>().WithName("QueueTransferNoticeReprint");
        group.MapGet("/tables/change/notice-reprints/{commandRequestId}", TransferNoticeReprintEndpoints.Read)
            .Produces<BranchTransferNoticeReprintStatus>().WithName("GetTransferNoticeReprint");
        group.MapGet("/tables/change/{requestId}/notices/{printJobId}/reprints", TransferNoticeReprintEndpoints.History)
            .Produces<BranchTransferNoticeCopiesPage>().WithName("GetTransferNoticeCopies");
        group.MapPost("/tables/close", BranchOrderingHttpHandlers.CloseTableAsync)
            .WithMetadata(new RequestSizeLimitAttribute(MaxRequestBodySize))
            .Produces<BranchOrderingCommandResponse>().Produces<BranchOrderingCommandResponse>(409)
            .WithName("CloseBranchTable");
        group.MapPost("/tables/transfer-items/preview", TransferItemsEndpoints.Preview)
            .WithMetadata(new RequestSizeLimitAttribute(MaxRequestBodySize)).Produces<BranchTransferItemsPreview>().WithName("PreviewTransferItems");
        group.MapPost("/tables/transfer-items", TransferItemsEndpoints.Commit)
            .WithMetadata(new RequestSizeLimitAttribute(MaxRequestBodySize)).Produces<BranchTransferItemsReceipt>().WithName("CommitTransferItems");
        group.MapGet("/tables/transfer-items/{commandRequestId}", TransferItemsEndpoints.Read)
            .Produces<BranchTransferItemsReceipt>().WithName("GetTransferItems");
        group.MapGet("/tables/transfer-items/history", TransferItemsEndpoints.History)
            .Produces<BranchTransferItemsHistoryPage>().WithName("GetTransferItemsHistory");
        group.MapGet("/tables/transfer-items/{commandRequestId}/details", TransferItemsEndpoints.Details)
            .Produces<BranchTransferItemDetails>().WithName("GetTransferItemDetails");
        group.MapPost("/tables/price-overrides", PriceOverrideEndpoints.Apply).AddEndpointFilter<PriceOverrideEndpoints.RequestFilter>()
            .WithMetadata(new RequestSizeLimitAttribute(MaxRequestBodySize)).Produces<BranchPriceOverrideReceipt>().WithName("OverrideBranchItemPrice");
        group.MapGet("/tables/price-overrides/{commandRequestId}", PriceOverrideEndpoints.Read)
            .Produces<BranchPriceOverrideReceipt>().WithName("GetBranchPriceOverride");
        group.MapPost("/tables/cancel-bill", CancelBillEndpoints.Apply).AddEndpointFilter<CancelBillEndpoints.RequestFilter>()
            .WithMetadata(new RequestSizeLimitAttribute(MaxRequestBodySize)).Produces<BranchCancelBillReceipt>().WithName("CancelBranchBill");
        group.MapGet("/tables/cancel-bill/{commandRequestId}", CancelBillEndpoints.Read)
            .Produces<BranchCancelBillReceipt>().WithName("GetBranchBillCancellation");
        group.MapPost("/draft-price-authorizations", DraftPriceEndpoints.Apply).AddEndpointFilter<DraftPriceEndpoints.RequestFilter>()
            .WithMetadata(new RequestSizeLimitAttribute(MaxRequestBodySize)).Produces<BranchDraftPriceReceipt>().WithName("AuthorizeBranchDraftPrice");
        group.MapGet("/draft-price-authorizations/{commandRequestId}", DraftPriceEndpoints.Read)
            .Produces<BranchDraftPriceReceipt>().WithName("GetBranchDraftPrice");
        group.MapGet("/draft-price-authorizations/heads/{tableSessionId}/{draftLineId}", DraftPriceEndpoints.Head)
            .Produces<BranchDraftPriceHead>().WithName("GetBranchDraftPriceHead");
        group.MapPost("/tables/discounts", DiscountEndpoints.Apply).AddEndpointFilter<DiscountEndpoints.RequestFilter>()
            .WithMetadata(new RequestSizeLimitAttribute(MaxRequestBodySize)).Produces<BranchDiscountReceipt>().WithName("ApplyBranchDiscount");
        group.MapGet("/tables/discounts/{commandRequestId}", DiscountEndpoints.Read)
            .Produces<BranchDiscountReceipt>().WithName("GetBranchDiscount");
        group.MapPost("/orders", BranchOrderingHttpHandlers.SubmitAsync)
            .AddEndpointFilter<DraftPriceEndpoints.SubmissionFilter>()
            .WithMetadata(new RequestSizeLimitAttribute(MaxRequestBodySize))
            .Produces<BranchOrderingCommandResponse>().Produces<BranchOrderingCommandResponse>(409)
            .WithName("SubmitBranchOrder");
        group.MapGet("/commands/{requestId}", BranchOrderingHttpHandlers.StatusAsync)
            .Produces<BranchOrderingCommandResponse>().Produces<BranchOrderingCommandResponse>(404).WithName("GetOrderingCommandStatus");
        group.MapPost("/cancellation-queue/{cancellationId}/inspection", BranchOrderingHttpHandlers.QueueCancellationInspectionAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0))
            .WithName("QueueBranchCancellationInspection");
        group.MapPost("/cancellation-queue/{cancellationId}/production-status", BranchOrderingHttpHandlers.RecordCancellationProductionAsync)
            .WithMetadata(new RequestSizeLimitAttribute(MaxRequestBodySize))
            .WithName("RecordBranchCancellationProduction");
        if (configuration.GetValue<bool>("BranchOrdering:EnableCancellationConfirmation"))
        {
            group.MapPost("/cancellation-queue/{cancellationId}/confirm", BranchOrderingHttpHandlers.ConfirmCancellationAsync)
                .WithMetadata(new RequestSizeLimitAttribute(MaxRequestBodySize))
                .WithName("ConfirmBranchCancellation");
        }
        group.MapPost("/cancellation-queue/{cancellationId}/reject", BranchOrderingHttpHandlers.RejectCancellationAsync)
            .WithMetadata(new RequestSizeLimitAttribute(0))
            .WithName("RejectBranchCancellation");
        if (configuration.GetValue<bool>("BranchOrdering:EnableCancellationConfirmation") &&
            configuration.GetValue<bool>("BranchOrdering:EnableMobileCancellationRequests"))
        {
            group.MapPost("/cancellation-requests", BranchOrderingHttpHandlers.RequestCancellationAsync)
                .WithMetadata(new RequestSizeLimitAttribute(MaxRequestBodySize))
                .WithName("RequestBranchCancellation");
        }
        group.MapGet("/cancellation-queue", BranchOrderingHttpHandlers.CancellationQueueAsync)
            .WithName("ListBranchCancellationQueue");
        group.MapGet("/floor-plan", BranchOrderingHttpHandlers.FloorPlanAsync)
            .Produces<BranchOrderingHttpHandlers.BranchFloorPlanResponse>()
            .Produces<BranchOrderingError>(503).WithName("GetBranchFloorPlan");
        group.MapGet("/table-sessions", BranchOrderingHttpHandlers.TablesAsync)
            .Produces<BranchActiveTableResponse>().WithName("ListActiveBranchTableSessions");
        group.MapGet("/table-sessions/{tableSessionId}/menu", BranchOrderingHttpHandlers.MenuAsync)
            .Produces<BranchSessionMenuResponse>().WithName("GetBranchSessionMenu");
        group.MapGet("/table-sessions/{tableSessionId}", BranchOrderingHttpHandlers.DetailAsync)
            .Produces<BranchSessionDetailResponse>().Produces<BranchOrderingError>(404).WithName("GetBranchOrderingSessionDetail");
        if (configuration.GetSection(PrintStatusQueryOptions.SectionName).GetValue<bool>(nameof(PrintStatusQueryOptions.Enabled)))
        {
            group.MapGet("/printer-inventory", BranchPrinterInventoryHttpHandler.HandleAsync)
                .WithMetadata(new RequestSizeLimitAttribute(0))
                .Produces<BranchPrinterInventoryResponse>().Produces<BranchPrinterInventoryError>(400).Produces<BranchPrinterInventoryError>(503)
                .WithName("GetBranchPrinterInventory");
            group.MapGet("/print-attention", BranchPrintAttentionHttpHandler.HandleAsync)
                .WithMetadata(new RequestSizeLimitAttribute(0))
                .Produces<BranchPrintAttentionResponse>().Produces<BranchPrintAttentionError>(400).Produces<BranchPrintAttentionError>(503)
                .WithName("GetBranchPrintAttention");
        }
        return endpoints;
    }

    public static IApplicationBuilder UseBranchOrderingGuards(this IApplicationBuilder application, IConfiguration configuration)
    {
        ArgumentNullException.ThrowIfNull(application);
        ArgumentNullException.ThrowIfNull(configuration);
        if (!configuration.GetSection(BranchOrderingOptions.SectionName).GetValue<bool>("Enabled")) { return application; }
        return application.Use(async (context, next) =>
        {
            if (!context.Request.Path.StartsWithSegments(Prefix)) { await next(context); return; }
            BranchSecretResponseHeaders.Apply(context.Response);
            if (!context.Request.IsHttps) { context.Response.StatusCode = 400; return; }
            if (context.Request.ContentLength > MaxRequestBodySize) { context.Response.StatusCode = 413; return; }
            var original = context.Request.Body;
            context.Request.Body = new LimitedRequestStream(original);
            try { await next(context); }
            catch (BranchCommandRequestIdConflictException) when (!context.Response.HasStarted)
            {
                context.Response.StatusCode = 409;
                await context.Response.WriteAsJsonAsync(new BranchOrderingError(1, "RequestIdConflict"), context.RequestAborted);
            }
            catch (BadHttpRequestException exception) when (exception.StatusCode == 413 && !context.Response.HasStarted)
            {
                context.Response.StatusCode = 413;
            }
            catch (SqliteException exception) when (exception.SqliteErrorCode is 5 or 6 && !context.Response.HasStarted)
            {
                context.Response.StatusCode = 503;
                await context.Response.WriteAsJsonAsync(new BranchOrderingError(1, "BranchDatabaseBusy"), context.RequestAborted);
            }
            finally { context.Request.Body = original; }
        });
    }

    // Enforce the same bound for unknown-length/chunked JSON bodies, including in non-Kestrel hosts.
    private sealed class LimitedRequestStream(Stream inner) : Stream
    {
        private long _read;
        public override bool CanRead => inner.CanRead;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
        private int Allowed(int requested) => (int)Math.Min(requested, Math.Max(1, MaxRequestBodySize - _read + 1));
        private int Count(int count)
        {
            _read += count;
            if (_read > MaxRequestBodySize) { throw new BadHttpRequestException("Ordering body exceeds its size limit.", 413); }
            return count;
        }
        public override int Read(byte[] buffer, int offset, int count) => Count(inner.Read(buffer, offset, Allowed(count)));
        public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default) =>
            Count(await inner.ReadAsync(buffer[..Allowed(buffer.Length)], cancellationToken));
        public override Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken) =>
            ReadAsync(buffer.AsMemory(offset, count), cancellationToken).AsTask();
        public override void Flush() => throw new NotSupportedException();
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }
}

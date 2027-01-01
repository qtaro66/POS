import { parseHomeOperationalTotals, type HomeOperationalTotals } from './homeOperationalTotalsContracts.ts'
import { parseHomeCashSummary, type HomeCashSummary } from './homeCashSummaryContracts.ts'
import { parseFloorPlan, type FloorPlan } from './floorPlanContracts.ts'
import { parseTableChangeCopies, parseTableChangeCopyAttempts, parseTableChangeCopyItem, validateTableChangeCopyQuery, type TableChangeCopiesPage, type TableChangeCopyAttempts, type TableChangeCopyItem, type TableChangeCopyQuery } from './tableChangeCopyContracts.ts'
import { parseTableChangePrint, parseTableChangePrintAttempts, validateTableChangePrintReference, validateTableChangePrintQuery, type TableChangePrintEvidence, type TableChangePrintAttempts, type TableChangePrintQuery } from './tableChangePrintContracts.ts'
import type { TableChangeItem } from './tableChangeHistoryContracts.ts'
import { parseTableChangeHistory, tableChangeReference, validateTableChangeQuery, type TableChangeSubject, type TableChangeQuery, type TableChangePage } from './tableChangeHistoryContracts.ts'
import { parseCancelledTransferCopies, parseCancelledTransferCopyAttempts, parseCancelledTransferCopyItem, validateCancelledTransferCopyQuery, type CancelledTransferCopiesPage, type CancelledTransferCopyAttempts, type CancelledTransferCopyItem, type CancelledTransferCopyQuery } from './cancelledTransferCopyContracts.ts'
import { parseCancelledTransferPrint, parseCancelledTransferPrintAttempts, validateCancelledTransferPrintReference, validateCancelledTransferPrintQuery, type CancelledTransferPrintEvidence, type CancelledTransferPrintAttempts, type CancelledTransferPrintQuery } from './cancelledTransferPrintContracts.ts'
import type { CancelledTransferItem } from './cancelledBillTransferContracts.ts'
import { parseCashTransferCopies, parseCashTransferCopyAttempts, parseCashTransferCopyItem, validateCashTransferCopyQuery, type CashTransferCopiesPage, type CashTransferCopyAttempts, type CashTransferCopyItem, type CashTransferCopyQuery } from './cashTransferCopyContracts.ts'
import { parseCashTransferPrint, parseCashTransferPrintAttempts, validateCashTransferPrintReference, validateCashTransferPrintQuery, type CashTransferPrintEvidence, type CashTransferPrintAttempts, type CashTransferPrintQuery } from './cashTransferPrintContracts.ts'
import type { CashTransferItem } from './cashTransferContracts.ts'
import { validateCashTransferQuery, parseCashTransfers, type CashTransferQuery, type CashTransferPage } from './cashTransferContracts.ts'
import { validateCashPriceHistoryQuery, parseCashPriceHistory, type CashPriceHistoryQuery, type CashPriceHistoryPage } from './cashPriceHistoryContracts.ts'
import { validateDraftPriceHistoryQuery, parseCancelledBillDraftPrices, type DraftPriceHistoryQuery, type CancelledDraftPricePage } from './cancelledBillDraftPriceContracts.ts'
import { validateAdjustmentQuery, parseCancelledBillAdjustments, type AdjustmentQuery, type CancelledAdjustmentPage } from './cancelledBillAdjustmentContracts.ts'
import { validateCancelledBillTransferQuery, parseCancelledBillTransfers, type CancelledBillTransferQuery, type CancelledTransferPage } from './cancelledBillTransferContracts.ts'
import { parseCancelledBillPrintEvidence, parseCancelledBillPrintAttempts, type CancelledBillPrintEvidence, type CancelledBillPrintAttempts } from './cancelledBillPrintContracts.ts'
import { validateCancelledBillPagingQuery, type CancelledBillPagingQuery, parseCancelledBillOrderPage, parseCancelledBillOrderDetail, type CancelledBillOrderQuery, type CancelledBillOrderPage, type CancelledBillOrderDetail } from './cancelledBillOrderContracts.ts'
import { validatePriceOverrideCommand, parsePriceOverrideReceipt, PriceOverrideRejected, type PriceOverrideCommand } from './priceOverrideContracts.ts'
import { parseDraftPriceHead } from './draftPriceHeadContracts.ts'
import { validateCancelBillCommand, parseCancelBillReceipt, CancelBillRejected, type CancelBillCommand } from './cancelBillContracts.ts'
import { CancelledHistoryReadInterrupted, normalizeCancelledBillCriteria, parseCancelledBillPage, parseCancelledBillDetail, isCancelledBillCursor, type CancelledBillCriteria } from './cancelledBillHistoryContracts.ts'
import { validateCancelledBillEventQuery, parseCancelledBillEventPage, type CancelledBillEventPage } from './cancelledBillEventContracts.ts'
import type { CancelledBillDetail } from './cancelledBillHistoryContracts.ts'
import type { DraftPriceReceipt } from './draftPriceContracts.ts'
import { validateDraftPriceCommand, parseDraftPriceReceipt, DraftPriceRejected, type DraftPriceCommand } from './draftPriceContracts.ts'
import { validateDiscountCommand, parseDiscountReceipt, DiscountRejected, type DiscountCommand } from './discountContracts.ts'
import { snapshotTransferSelections, parseTransferNoticeStatus, parseTransferNoticeInspection, isTransferNoticeIdentifier, type TransferNotificationSelection } from './transferNoticeContracts.ts'
import { parseTransferNoticeAttempts, validateTransferNoticeAttemptsQuery, type TransferNoticeAttemptsQuery } from './transferNoticeAttemptsContracts.ts'
import { validateNoticeCopyIntent, validateNoticeCopyTarget, parseNoticeCopyReceipt, parseNoticeCopyStatus, isNoticeCopyCommandId, type NoticeCopyTarget, type NoticeCopyIntent } from './noticeReprintContracts.ts'
import { validateNoticeCopiesQuery, parseNoticeCopies, type NoticeCopiesQuery } from './noticeCopiesContracts.ts'
import { validateTransferItemsRequest, parseTransferItemsPreview, parseTransferItemsReceipt, TransferItemsRejected, type TransferItemsRequest } from './transferItemsContracts.ts'
import { parseTransferHistory, validateTransferHistoryQuery, type TransferHistoryQuery } from './transferItemsHistoryContracts.ts'
import { parseTransferItemDetails, validateTransferDetailsEntry } from './transferItemDetailsContracts.ts'
import type { TransferHistoryEntry } from './transferItemsHistoryContracts.ts'
import { validateCashHistoryPrintQuery, parseCashHistoryPrintEvidence, parseCashHistoryPrintAttempts, type CashHistoryPrintQuery, type CashHistoryPrintEvidence, type CashHistoryPrintAttemptsPage } from './cashHistoryPrintContracts.ts'
import { parseCashHistoryShiftContext, parseCashHistoryReceiptEvidence, parseCashHistoryReceiptPreview, type CashHistoryReceiptPreview, type CashHistoryShiftContext, type CashHistoryReceiptEvidence } from './cashHistoryContextContracts.ts'
import { captureCashHistoryProductionQuery, isProductionSnapshotId, parseCashHistoryProductionPage, parseCashHistoryProductionDetail, type CashHistoryProductionQuery, type CashHistoryProductionPage, type CashHistoryProductionDetail } from './cashHistoryProductionContracts.ts'
import { validateCashHistoryEventQuery, parseCashHistoryEventPage, type CashHistoryEventQuery, type CashHistoryEventPage } from './cashHistoryEventContracts.ts'
import { isCashHistoryId, validateCashHistoryQuery, parseCashHistoryPage, parseCashHistoryDetail, type CashHistoryQuery, type CashHistoryPage, type CashHistoryDetail } from './cashHistoryContracts.ts'
import { parseDeliveryOverview, type DeliveryOverview } from './deliveryOverviewContracts.ts'
import { isClosingReportId, validateClosingReportQuery, parseClosingReportPage, parseClosingReportDetail, parseClosingReportDelivery, type ClosingReportQuery, type ClosingReportPage, type ClosingReportDetail, type ClosingReportDelivery } from './closingReportWorkspaceContracts.ts'
import { parseClosingReportQueueStatus, type ClosingReportQueueStatus } from './closingReportContracts.ts'
import { parseStoreLifecycle, parseStoreLifecycleRecovery, parseStoreWorkspace, parseStoreShiftEntry, type StoreWorkspace, type StoreShiftEntry, type StoreLifecycleCommand, type StoreLifecycleState } from './storeLifecycleContracts.ts'
import { parseSoldOutPage, soldOutAdjustmentOutcome, type SoldOutAdjustment, type SoldOutAdjustmentOutcome, type SoldOutPage } from './soldOutContracts.ts'
import { captureCancellationQueue } from './cancellationQueueContracts.ts'
import type { ActiveTables, CommandResponse, MenuItem, OrderLine, OrderOption, SessionDetail, SessionMenu } from './orderingContracts.ts'
import { validateCashCommandArguments, parseCashSaleResult, isCashSaleRejection } from './cashSaleContracts.ts'
import { isPrintAttentionCursor, isUtcTimestamp, parsePrintAttentionPage, type PrintAttentionPage } from './printAttentionContracts.ts'
import { isOutboxSequence, parseCloudOutboxPage, type CloudOutboxPage } from './cloudOutboxContracts.ts'
import { parseCloudReplayPage, type CloudReplayPage } from './cloudReplayContracts.ts'
import { isPrinterId, parsePrinterInventoryPage, type PrinterInventoryPage } from './printerInventoryContracts.ts'
import { parseManualDrawerReadiness, type ManualDrawerReadiness } from './manualDrawerReadinessContracts.ts'
import { parseManualDrawerAuditDelivery, type ManualDrawerAuditDelivery } from './manualDrawerAuditDeliveryContracts.ts'
import { canonicalManualDrawerAuditRequestId, parseManualDrawerAuditRequestDelivery, type ManualDrawerAuditRequestDelivery } from './manualDrawerAuditRequestDeliveryContracts.ts'
import { parseManualDrawerHistory, validateManualDrawerHistoryQuery, type ManualDrawerHistoryQuery, type ManualDrawerHistoryPage } from './manualDrawerHistoryContracts.ts'
import { validateKitchenReprintTarget, isKitchenReprintCommandId, isKitchenReprintReason, parseKitchenReprintReceipt, parseKitchenReprintStatus, type KitchenReprintTarget, type KitchenReprintStatus, type KitchenReprintResult } from './kitchenReprintContracts.ts'
import { validateCashHistoryKitchenReprintQuery, parseCashHistoryKitchenReprintPage, parseCashHistoryKitchenReprintAttempts, type CashHistoryKitchenReprintQuery, type CashHistoryKitchenReprintPage, type CashHistoryKitchenReprintAttemptsPage } from './cashHistoryKitchenReprintContracts.ts'

export interface OrderingSession {
  readonly serviceOrigin: string
  readonly branchId: string
  readonly deviceId: string
  readonly employeeId: string
  readonly deviceCredential: string
  readonly employeeSessionToken: string
}
export interface PreparedCommand { readonly requestId: string; readonly tableSessionId: string; readonly action: 'OpenTable' | 'SubmitOrder' | 'CancelPaymentRequest' | 'CloseTable' | 'ChangeTable' }
export interface CommandScope { readonly serviceOrigin: string; readonly branchId: string; readonly deviceId: string }
export interface CommandSnapshot extends CommandScope, PreparedCommand {
  readonly formatVersion: 1
  readonly employeeId: string
  readonly body: string
}
type FailureReason = 'network' | 'timeout' | 'aborted' | 'protocol' | 'http'
export type CommandResult =
  | { readonly kind: 'draftPriceRejected'; readonly requestId: string }
  | { readonly kind: 'durable'; readonly response: CommandResponse }
  | { readonly kind: 'blocked'; readonly requestId: string; readonly httpStatus: number }
  | { readonly kind: 'uncertain'; readonly requestId: string; readonly reason: FailureReason; readonly httpStatus?: number }
export type QueryResult<T> =
  | { readonly kind: 'ok'; readonly value: T }
  | { readonly kind: 'notFound' }
  | { readonly kind: 'unavailable'; readonly reason: FailureReason; readonly httpStatus?: number }
export type CommandQueryResult =
  | { readonly kind: 'durable'; readonly response: CommandResponse }
  | { readonly kind: 'noDurableResult'; readonly requestId: string }
  | { readonly kind: 'unavailable'; readonly reason: FailureReason; readonly httpStatus?: number }
interface ClientOptions {
  readonly fetch?: (url: string, init: RequestInit) => Promise<Response>
  readonly timeoutMs?: number
  readonly maxResponseBytes?: number
  readonly requestId?: () => string
  readonly now?: () => Date
}
type TransportResult = { readonly status: number; readonly body: unknown } | { readonly reason: FailureReason }
class ProtocolFailure extends Error {}
function record(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value) }
function adjustmentError(value: unknown): value is { schemaVersion: 1; errorCode: string } {
  return record(value) && Object.keys(value).length === 2 && value.schemaVersion === 1 && typeof value.errorCode === 'string'
}
function id(value: unknown): value is string { return typeof value === 'string' && value.length > 0 && value.length <= 128 && value !== '.' && value !== '..' && value === value.trim() && ![...value].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127) }
function integer(value: unknown, minimum = 1): value is number { return Number.isSafeInteger(value) && (value as number) >= minimum }
function text(value: unknown): value is string { return typeof value === 'string' && value.trim().length > 0 }
const statuses = new Set(['Ordering', 'PaymentPending', 'PaymentInProgress', 'PartiallyPaid', 'Completed', 'Cancelled', 'Closed'])
const activeStatuses = new Set(['Ordering', 'PaymentPending', 'PaymentInProgress', 'PartiallyPaid'])
function requireValid(condition: unknown): asserts condition { if (!condition) throw new ProtocolFailure('Invalid Branch ordering response.') }

export function isCloseTableReason(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 500 && value === value.trim()
    && ![...value].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) >= 127 && character.charCodeAt(0) <= 159)
}

export function snapshotOrderLines(lines: readonly OrderLine[]) {
  if (!Array.isArray(lines) || lines.length === 0) throw new Error('An order requires lines.')
  return lines.map((line: OrderLine) => {
    if (!line || !id(line.sellableItemId) || !integer(line.quantity) || !['DineIn', 'Takeaway'].includes(line.fulfillmentType) || line.comment != null && typeof line.comment !== 'string' || line.options != null && !Array.isArray(line.options)) throw new Error('Invalid order line.')
    const options = (line.options ?? []).map((option: OrderOption) => {
      if (!option || !id(option.optionGroupId) || !id(option.sellableItemId) || !integer(option.quantity)) throw new Error('Invalid order option.')
      return { optionGroupId: option.optionGroupId, sellableItemId: option.sellableItemId, quantity: option.quantity }
    })
    if (line.priceAuthorizationId !== undefined && (typeof line.priceAuthorizationId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(line.priceAuthorizationId))) throw new Error('Invalid price authorization.')
    return { sellableItemId: line.sellableItemId, quantity: line.quantity, fulfillmentType: line.fulfillmentType, comment: line.comment ?? null, options, ...(line.priceAuthorizationId === undefined ? {} : { priceAuthorizationId: line.priceAuthorizationId }) }
  })
}

/** Local recovery format, not a Branch DTO. Reject unknown fields and noncanonical payloads. */
export function validateCommandSnapshot(value: unknown): CommandSnapshot {
  if (!record(value) || value.formatVersion !== 1 || !['OpenTable', 'SubmitOrder', 'CancelPaymentRequest', 'CloseTable', 'ChangeTable'].includes(value.action as string) || ![value.branchId, value.deviceId, value.employeeId, value.requestId, value.tableSessionId].every(id) || typeof value.serviceOrigin !== 'string' || typeof value.body !== 'string') throw new Error('Invalid command snapshot.')
  const origin = new URL(value.serviceOrigin)
  if (origin.protocol !== 'https:' || origin.origin !== value.serviceOrigin || new TextEncoder().encode(value.body).byteLength > 64 * 1024) throw new Error('Invalid command snapshot.')
  const payload: unknown = JSON.parse(value.body)
  if (!record(payload) || !record(payload.context)) throw new Error('Invalid command snapshot.')
  const { requestId, branchId, deviceId, employeeId, tableSessionId } = value
  const clientCreatedAt = payload.context.clientCreatedAt
  if (typeof clientCreatedAt !== 'string' || new Date(clientCreatedAt).toISOString() !== clientCreatedAt) throw new Error('Invalid command timestamp.')
  const fields = value.action === 'OpenTable'
    ? (id(payload.tableId) ? { tableId: payload.tableId } : null)
    : value.action === 'CancelPaymentRequest'
      ? (integer(payload.expectedVersion) ? { expectedVersion: payload.expectedVersion } : null)
      : value.action === 'ChangeTable'
        ? (integer(payload.expectedVersion) && id(payload.destinationTableId) && isCloseTableReason(payload.reason) ? { expectedVersion: payload.expectedVersion, destinationTableId: payload.destinationTableId, reason: payload.reason, ...(payload.notificationSelections === undefined ? {} : { notificationSelections: snapshotTransferSelections(payload.notificationSelections) }) } : null)
      : value.action === 'CloseTable'
        ? (integer(payload.expectedVersion) && isCloseTableReason(payload.reason) ? { expectedVersion: payload.expectedVersion, reason: payload.reason } : null)
        : { lines: snapshotOrderLines(payload.lines as OrderLine[]) }
  if (!fields || value.body !== JSON.stringify({ schemaVersion: 1, context: { requestId, branchId, deviceId, employeeId, tableSessionId, clientCreatedAt }, ...fields })) throw new Error('Invalid command payload.')
  const result = { formatVersion: 1 as const, serviceOrigin: value.serviceOrigin, branchId: branchId as string, deviceId: deviceId as string, employeeId: employeeId as string, requestId: requestId as string, tableSessionId: tableSessionId as string, action: value.action as PreparedCommand['action'], body: value.body }
  if (Object.keys(value).length !== Object.keys(result).length || Object.keys(value).some(key => !(key in result))) throw new Error('Invalid command snapshot fields.')
  return Object.freeze(result)
}

function commandResponse(body: unknown, requestId: string, expected: 'BranchAccepted' | 'Rejected' | 'NoDurableResult', sessionId?: string): CommandResponse {
  requireValid(record(body) && record(body.result))
  const result = body.result
  requireValid(result.schemaVersion === 1 && result.requestId === requestId && result.status === expected)
  if (expected === 'NoDurableResult') {
    requireValid(['tableSessionId', 'tableSessionStatus', 'tableVersion', 'errorCode', 'serverReceivedAt', 'branchSequence'].every(key => result[key] === null))
    requireValid(body.validationDetails === null)
  } else {
    requireValid(id(result.tableSessionId) && (sessionId === undefined || result.tableSessionId === sessionId))
    requireValid(result.tableSessionStatus === null || statuses.has(result.tableSessionStatus as string))
    requireValid(result.tableVersion === null || integer(result.tableVersion))
    requireValid(typeof result.serverReceivedAt === 'string' && /(?:Z|\+00:00)$/.test(result.serverReceivedAt) && Number.isFinite(Date.parse(result.serverReceivedAt)))
    requireValid(result.branchSequence === null || integer(result.branchSequence))
    requireValid(expected === 'BranchAccepted'
      ? result.errorCode === null && integer(result.tableVersion) && statuses.has(result.tableSessionStatus as string)
      : text(result.errorCode))
  }
  return body as unknown as CommandResponse
}
/** Validate a durable receipt before applying it to local basket state. */
export function validateCommandReceipt(body: unknown, command: CommandSnapshot): CommandResponse {
  requireValid(record(body) && record(body.result) && (body.result.status === 'BranchAccepted' || body.result.status === 'Rejected'))
  const response = commandResponse(body, command.requestId, body.result.status, command.action !== 'OpenTable' ? command.tableSessionId : undefined)
  if ((command.action === 'CancelPaymentRequest' || command.action === 'CloseTable' || command.action === 'ChangeTable') && response.result.status === 'BranchAccepted') {
    const payload = JSON.parse(command.body) as { expectedVersion: number }
    requireValid(response.result.tableSessionStatus === (command.action === 'CloseTable' ? 'Closed' : 'Ordering') && response.result.tableVersion === payload.expectedVersion + 1)
  }
  return response
}
function tables(body: unknown): ActiveTables {
  requireValid(record(body) && body.schemaVersion === 1 && body.includesAvailableTables === false && Array.isArray(body.sessions))
  const sessions = new Set<string>(), tableIds = new Set<string>()
  for (const session of body.sessions) {
    requireValid(record(session) && id(session.tableSessionId) && id(session.tableId) && integer(session.tableVersion) && activeStatuses.has(session.status as string))
    requireValid(!sessions.has(session.tableSessionId) && !tableIds.has(session.tableId))
    sessions.add(session.tableSessionId); tableIds.add(session.tableId)
  }
  return body as unknown as ActiveTables
}
function menuItem(value: unknown, expectedKind: string): asserts value is MenuItem {
  requireValid(record(value) && id(value.sellableItemId) && value.kind === expectedKind && text(value.displayName))
  requireValid(value.unitPrice === null || (typeof value.unitPrice === 'number' && Number.isFinite(value.unitPrice) && value.unitPrice >= 0))
  const availability = value.availability
  requireValid(record(availability) && ['existsInActivePackage', 'centralActive', 'branchEnabled', 'hasCurrentPrice', 'soldOut'].every(key => typeof availability[key] === 'boolean'))
  requireValid(Array.isArray(value.optionGroups))
  if (expectedKind !== 'Item') { requireValid(value.optionGroups.length === 0); return }
  const groups = new Set<string>()
  for (const group of value.optionGroups) {
    requireValid(record(group) && id(group.optionGroupId) && text(group.displayName) && !groups.has(group.optionGroupId))
    groups.add(group.optionGroupId)
    requireValid(group.optionType === 'SubItem' || group.optionType === 'Topping')
    requireValid(integer(group.minSelections, 0) && integer(group.maxSelections, 0) && group.maxSelections >= group.minSelections)
    requireValid(integer(group.maxQuantityPerOption) && typeof group.allowRepeatedOption === 'boolean' && Array.isArray(group.options))
    const options = new Set<string>()
    for (const option of group.options) {
      menuItem(option, group.optionType)
      requireValid(!options.has(option.sellableItemId)); options.add(option.sellableItemId)
    }
  }
}
function menu(body: unknown, sessionId: string): SessionMenu {
  requireValid(record(body) && body.schemaVersion === 1 && body.tableSessionId === sessionId && id(body.masterDataVersion) && Array.isArray(body.items))
  const ids = new Set<string>()
  for (const item of body.items) { menuItem(item, 'Item'); requireValid(!ids.has(item.sellableItemId)); ids.add(item.sellableItemId) }
  return body as unknown as SessionMenu
}

function utc(value: unknown): boolean { return typeof value === 'string' && /(?:Z|\+00:00)$/.test(value) && Number.isFinite(Date.parse(value)) }
function money(value: unknown): boolean { return typeof value === 'number' && Number.isFinite(value) && value >= 0 }
function detail(body: unknown, sessionId: string): SessionDetail {
  requireValid(record(body) && body.schemaVersion === 1 && record(body.session))
  requireValid(body.session.tableSessionId === sessionId && id(body.session.tableId) && activeStatuses.has(body.session.status as string) && integer(body.session.tableVersion))
  requireValid(utc(body.asOf) && typeof body.hasOpenCancellationRequest === 'boolean' && Array.isArray(body.batches))
  const batches = new Set<string>(), lines = new Set<string>()
  let hasActiveLines = false
  for (const batch of body.batches) {
    requireValid(record(batch) && text(batch.orderBatchId) && id(batch.requestId) && !batches.has(batch.orderBatchId))
    batches.add(batch.orderBatchId)
    requireValid((batch.branchSequence === null || integer(batch.branchSequence)) && utc(batch.serverReceivedAt) && batch.acceptanceStatus === 'BranchAccepted' && Array.isArray(batch.lines))
    requireValid([batch.activeGrossAmount, batch.activeLineDiscountAmount, batch.activeItemNetAmount].every(money))
    for (const line of batch.lines) {
      requireValid(record(line) && text(line.orderLineId) && !lines.has(line.orderLineId) && integer(line.lineSequence) && text(line.sellableItemId) && text(line.displayName))
      lines.add(line.orderLineId)
      requireValid(line.productionStationId === undefined || line.productionStationId === null || isTransferNoticeIdentifier(line.productionStationId, 1024))
      requireValid(integer(line.originalQuantity) && integer(line.activeQuantity, 0) && line.activeQuantity <= line.originalQuantity)
      requireValid(line.transferredQuantity === undefined || integer(line.transferredQuantity, 0) && line.transferredQuantity + line.activeQuantity <= line.originalQuantity)
      requireValid(line.status === 'Active' || line.status === 'Cancelled')
      requireValid(line.status !== 'Cancelled' || line.activeQuantity === 0)
      hasActiveLines ||= line.status === 'Active' && line.activeQuantity > 0
      requireValid(money(line.unitPrice) && (line.fulfillmentType === 'DineIn' || line.fulfillmentType === 'Takeaway') && (line.comment === null || typeof line.comment === 'string'))
      requireValid([line.activeGrossAmount, line.activeDiscountAmount, line.activeNetAmount].every(money) && Array.isArray(line.options))
      for (const option of line.options) {
        requireValid(record(option) && text(option.sellableItemId) && (option.optionGroupId === null || text(option.optionGroupId)) && text(option.displayName) && integer(option.quantityPerItem) && money(option.unitPrice))
      }
    }
  }
  const totals = body.billPreviewTotals
  requireValid(hasActiveLines ? record(totals) : totals === null)
  if (record(totals)) {
    requireValid(text(totals.masterDataVersion) && text(totals.calculationPolicyVersion))
    requireValid(['vatRate', 'serviceChargeRate', 'itemGrossAmount', 'lineDiscountAmount', 'itemNetAmount', 'billDiscountAmount', 'serviceChargeBase', 'serviceChargeAmount', 'totalBeforeRounding', 'netTotal', 'vatInclusiveAmount', 'amountBeforeVat'].every(key => money(totals[key])))
    requireValid(typeof totals.roundingAdjustment === 'number' && Number.isFinite(totals.roundingAdjustment))
  }
  return body as unknown as SessionDetail
}

/** Memory-only adapter. It never logs credentials, persists tokens, follows redirects, or retries a mutation. */
export function createOrderingClient(session: OrderingSession, options: ClientOptions = {}) {
  let origin: URL
  try { origin = new URL(session.serviceOrigin) } catch { throw new Error('Invalid Branch origin.') }
  if (origin.protocol !== 'https:' || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) throw new Error('An HTTPS Branch origin is required.')
  if (![session.branchId, session.deviceId, session.employeeId].every(id) || ![session.deviceCredential, session.employeeSessionToken].every(value => typeof value === 'string' && /^[A-Za-z0-9._-]{1,2048}$/.test(value))) throw new Error('Invalid ordering session.')
  const identity = { branchId: session.branchId, deviceId: session.deviceId, employeeId: session.employeeId }
  const headers = { Accept: 'application/json', Authorization: `Device ${session.deviceCredential}`, 'X-POS-Employee-Session': session.employeeSessionToken }
  const fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis)
  const timeoutMs = options.timeoutMs ?? 10_000, maxBytes = options.maxResponseBytes ?? 2 * 1024 * 1024
  if (!integer(timeoutMs) || timeoutMs > 2_147_483_647 || !integer(maxBytes)) throw new Error('Invalid ordering transport limits.')
  const requestIdFactory = options.requestId ?? (() => crypto.randomUUID())
  const now = options.now ?? (() => new Date())
  const prepared = new WeakMap<PreparedCommand, { path: string; body: string }>()
  const issuedBodies = new Map<string, string>()
  const scope = Object.freeze({ serviceOrigin: origin.origin, branchId: identity.branchId, deviceId: identity.deviceId })

  async function request(path: string, method: 'GET' | 'POST', body?: string, callerSignal?: AbortSignal, area: 'ordering' | 'branch' = 'ordering'): Promise<TransportResult> {
    const controller = new AbortController()
    let timedOut = false
    const abort = () => controller.abort()
    if (callerSignal?.aborted) controller.abort()
    else callerSignal?.addEventListener('abort', abort, { once: true })
    const timer = setTimeout(() => { timedOut = true; controller.abort() }, timeoutMs)
    try {
      controller.signal.throwIfAborted()
      const response = await fetchImpl(`${origin.origin}/api/v1${area === 'ordering' ? '/ordering' : ''}${path}`, { method, headers: { ...headers, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body, credentials: 'omit', cache: 'no-store', redirect: 'error', signal: controller.signal })
      if (![200, 404, 409].includes(response.status)) return { status: response.status, body: null }
      requireValid(/^(application\/json|application\/[a-z0-9.+-]+\+json)(;|$)/i.test(response.headers.get('Content-Type') ?? ''))
      const length = response.headers.get('Content-Length')
      requireValid(length === null || (Number.isSafeInteger(Number(length)) && Number(length) >= 0 && Number(length) <= maxBytes))
      requireValid(response.body !== null)
      const reader = response.body.getReader(), chunks: Uint8Array[] = []
      let total = 0
      try {
        for (;;) {
          const part = await reader.read()
          if (part.done) break
          total += part.value.byteLength
          requireValid(total <= maxBytes)
          chunks.push(part.value)
        }
      } finally { await reader.cancel().catch(() => {}); reader.releaseLock() }
      const bytes = new Uint8Array(total)
      let offset = 0
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
      controller.signal.throwIfAborted()
      try { return { status: response.status, body: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown } }
      catch { throw new ProtocolFailure('Invalid Branch ordering JSON.') }
    } catch (error) {
      const reason: FailureReason = timedOut ? 'timeout' : callerSignal?.aborted ? 'aborted' : error instanceof ProtocolFailure ? 'protocol' : 'network'
      return { reason }
    } finally { clearTimeout(timer); callerSignal?.removeEventListener('abort', abort) }
  }

  async function freshness(path: string, field: 'lastSynchronizedAt' | 'lastSentAt', signal?: AbortSignal): Promise<QueryResult<string | null>> {
    const result = await request(path, 'GET', undefined, signal, 'branch')
    if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
    if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
    const body = result.body
    if (!record(body) || body.schemaVersion !== 1 || !(field in body)) return { kind: 'unavailable', reason: 'protocol' }
    const value = body[field]
    // DateTimeOffset emits up to seven fractional digits. Require an explicit UTC offset.
    if (value !== null && !isUtcTimestamp(value)) return { kind: 'unavailable', reason: 'protocol' }
    return { kind: 'ok', value: value as string | null }
  }

  function prepare(action: PreparedCommand['action'], tableSessionId: string, payload: object): PreparedCommand {
    if (!id(tableSessionId)) throw new Error('Invalid table session identifier.')
    const requestId = requestIdFactory()
    if (!id(requestId) || issuedBodies.has(requestId)) throw new Error('A new request identifier is required.')
    const command = Object.freeze({ action, requestId, tableSessionId })
    const body = JSON.stringify({ schemaVersion: 1, context: { requestId, ...identity, tableSessionId, clientCreatedAt: now().toISOString() }, ...payload })
    if (new TextEncoder().encode(body).byteLength > 64 * 1024) throw new Error('Ordering request exceeds 64 KiB.')
    issuedBodies.set(requestId, body)
    prepared.set(command, { path: action === 'OpenTable' ? '/tables/open' : action === 'CancelPaymentRequest' ? '/tables/cancel-payment-request' : action === 'CloseTable' ? '/tables/close' : action === 'ChangeTable' ? '/tables/change' : '/orders', body })
    return command
  }
  return {
    scope,
    manualDrawerAuditDeliveryScope: Object.freeze({ ...scope, employeeId: identity.employeeId }),
    async manualDrawerAuditRequestDelivery(requestId: string, signal?: AbortSignal): Promise<QueryResult<ManualDrawerAuditRequestDelivery>> {
      let canonical: string
      try { canonical = canonicalManualDrawerAuditRequestId(requestId) } catch { return { kind: 'unavailable', reason: 'protocol' } }
      const result = await request(`/manual-drawer/requests/${encodeURIComponent(canonical)}/audit-delivery`, 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseManualDrawerAuditRequestDelivery(result.body, identity.branchId, canonical) } }
      catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async manualDrawerAuditDelivery(signal?: AbortSignal): Promise<QueryResult<ManualDrawerAuditDelivery>> {
      const result = await request('/manual-drawer/audit-delivery', 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseManualDrawerAuditDelivery(result.body, identity.branchId) } }
      catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    manualDrawerReadinessScope: Object.freeze({ ...scope, employeeId: identity.employeeId }),
    manualDrawerHistoryScope: Object.freeze({ ...scope, employeeId: identity.employeeId }),
    async manualDrawerHistory(query: ManualDrawerHistoryQuery = {}, signal?: AbortSignal): Promise<QueryResult<ManualDrawerHistoryPage>> {
      try { validateManualDrawerHistoryQuery(query) } catch { return { kind: 'unavailable', reason: 'protocol' } }
      const observation: ManualDrawerHistoryQuery = { limit: query.limit ?? 20,
        ...(query.cursor !== undefined ? { cursor: query.cursor } : {}),
        ...(query.publication !== undefined ? { publication: query.publication } : {}),
        ...(query.status !== undefined ? { status: query.status } : {}) }
      const parameters = new URLSearchParams({ limit: String(observation.limit) })
      if (observation.cursor !== undefined) parameters.set('cursor', observation.cursor)
      if (observation.publication !== undefined) parameters.set('publication', observation.publication)
      if (observation.status !== undefined) parameters.set('status', observation.status)
      const result = await request(`/manual-drawer/history?${parameters}`, 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseManualDrawerHistory(result.body, identity.branchId, observation) } }
      catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async manualDrawerReadiness(signal?: AbortSignal): Promise<QueryResult<ManualDrawerReadiness>> {
      const result = await request('/manual-drawer/readiness', 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseManualDrawerReadiness(result.body, identity.branchId) } }
      catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    kitchenReprintScope: Object.freeze({ ...scope, employeeId: identity.employeeId }),
    noticeReprintScope: Object.freeze({ ...scope, employeeId: identity.employeeId }),
    async transferItemDetails(entry: TransferHistoryEntry, signal?: AbortSignal) {
      const owner = { ...scope, employeeId: identity.employeeId }, parent = validateTransferDetailsEntry(entry, owner)
      const result = await request('/tables/transfer-items/' + parent.request.commandRequestId + '/details', 'GET', undefined, signal)
      if ('status' in result && result.status === 404 && record(result.body) && result.body.schemaVersion === 1 && result.body.errorCode === 'TransferDetailsNotFound') return { kind: 'notFound' as const }
      if (!('status' in result) || result.status !== 200) throw new Error('Transfer item evidence unavailable.')
      return { kind: 'ok' as const, value: parseTransferItemDetails(result.body, owner, parent) }
    },
    async transferItemsHistory(query: TransferHistoryQuery = {}, signal?: AbortSignal) {
      const selected = validateTransferHistoryQuery(query), parameters = new URLSearchParams({ limit: String(selected.limit) })
      if (selected.cursor !== undefined) parameters.set('cursor', selected.cursor)
      if (selected.tableSessionId !== undefined) parameters.set('tableSessionId', selected.tableSessionId)
      if (selected.commandRequestId !== undefined) parameters.set('commandRequestId', selected.commandRequestId)
      const result = await request('/tables/transfer-items/history?' + parameters, 'GET', undefined, signal)
      if (!('status' in result) || result.status !== 200) throw new Error('Transfer history unavailable.')
      return parseTransferHistory(result.body, { ...scope, employeeId: identity.employeeId }, selected)
    },
    async readDraftPriceHead(value: DraftPriceReceipt, signal?: AbortSignal) {
      const owner = { ...scope, employeeId: identity.employeeId }, previous = parseDraftPriceReceipt(value, owner, validateDraftPriceCommand(value.command))
      const result = await request('/draft-price-authorizations/heads/' + encodeURIComponent(previous.command.tableSessionId) + '/' + previous.command.draftLineId, 'GET', undefined, signal)
      if ('status' in result && result.status === 404 && adjustmentError(result.body) && result.body.errorCode === 'DraftPriceHeadNotFound') return { kind: 'notFound' as const }
      if (!('status' in result) || result.status !== 200) throw new Error('Draft price observation unavailable.')
      return { kind: 'ok' as const, value: parseDraftPriceHead(result.body, owner, previous) }
    },
    async cancelBill(value: CancelBillCommand, pin: string, signal?: AbortSignal) {
      const command = validateCancelBillCommand(value)
      requireValid(typeof pin === 'string' && pin.length > 0 && pin.length <= 128)
      const result = await request('/tables/cancel-bill', 'POST', JSON.stringify({ command, pin }), signal)
      if ('status' in result && [401, 403].includes(result.status)) throw new CancelBillRejected(result.status === 401 ? 'InvalidPin' : 'PermissionDenied')
      if ('status' in result && result.status === 409 && adjustmentError(result.body) && ['TableSessionNotFound', 'TableVersionConflict', 'InvalidTableSessionState', 'BillRequiresItemCancellation', 'OpenCancellationRequest', 'BillHasEffectivePayment'].includes(result.body.errorCode)) throw new CancelBillRejected(result.body.errorCode, true)
      if (!('status' in result) || result.status !== 200) throw new Error('Bill cancellation unavailable.')
      return parseCancelBillReceipt(result.body, { ...scope, employeeId: identity.employeeId }, command)
    },
    async cancelledBills(value: Partial<CancelledBillCriteria> = {}, cursor?: string, signal?: AbortSignal) {
      const criteria = normalizeCancelledBillCriteria(value), query = new URLSearchParams({ limit: String(criteria.limit) })
      for (const key of ['tableId', 'tableSessionId', 'commandRequestId', 'requesterEmployeeId', 'approverEmployeeId', 'reasonContains'] as const) { const field = criteria[key]; if (field !== null && field !== undefined) query.set(key, field) }
      if (criteria.businessDate !== undefined) query.set('businessDate', criteria.businessDate)
      if (cursor !== undefined) { requireValid(criteria.businessDate !== 'Today' && isCancelledBillCursor(cursor)); query.set('cursor', cursor) }
      const result = await request('/transaction-history/cancelled-bills?' + query, 'GET', undefined, signal)
      if ('reason' in result && (result.reason === 'timeout' || result.reason === 'network')) {
        throw new CancelledHistoryReadInterrupted('Cancelled bill history interrupted.')
      }
      if (!('status' in result) || result.status !== 200) throw new Error('Cancelled bill history unavailable.')
      return parseCancelledBillPage(result.body, { ...scope, employeeId: identity.employeeId }, criteria)
    },
    async cancelledBillDetail(id: string, signal?: AbortSignal) {
      requireValid(isNoticeCopyCommandId(id))
      const result = await request('/transaction-history/cancelled-bills/' + id, 'GET', undefined, signal)
      if ('reason' in result && (result.reason === 'timeout' || result.reason === 'network')) {
        throw new CancelledHistoryReadInterrupted('Cancelled bill detail interrupted.')
      }
      if (!('status' in result) || result.status !== 200) throw new Error('Cancelled bill detail unavailable.')
      return parseCancelledBillDetail(result.body, { ...scope, employeeId: identity.employeeId }, id)
    },
    async cancelledBillPrintEvidence(value: CancelledBillDetail, original: CancelledBillOrderDetail, signal?: AbortSignal): Promise<QueryResult<CancelledBillPrintEvidence>> {
      let subject: CancelledBillDetail, order: CancelledBillOrderDetail
      try { subject = parseCancelledBillDetail(value, { ...scope, employeeId: identity.employeeId }, value.receipt.command.commandRequestId); order = parseCancelledBillOrderDetail(original, subject, original.snapshot.snapshotId) } catch { return { kind: 'unavailable', reason: 'protocol' } }
      const result = await request('/transaction-history/cancelled-bills/' + subject.receipt.command.commandRequestId + '/production-orders/' + encodeURIComponent(order.snapshot.snapshotId) + '/print-evidence', 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status === 404) return { kind: 'notFound' }; if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseCancelledBillPrintEvidence(result.body, subject, order) } } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async cancelledBillPrintAttempts(value: CancelledBillDetail, original: CancelledBillOrderDetail, job: import('./cashHistoryPrintContracts.ts').CashHistoryPrintJob, query: CancelledBillPagingQuery = {}, signal?: AbortSignal): Promise<QueryResult<CancelledBillPrintAttempts>> {
      let subject: CancelledBillDetail, order: CancelledBillOrderDetail
      try { subject = parseCancelledBillDetail(value, { ...scope, employeeId: identity.employeeId }, value.receipt.command.commandRequestId); order = parseCancelledBillOrderDetail(original, subject, original.snapshot.snapshotId); validateCancelledBillPagingQuery(query); if (!job) throw new Error(); parseCancelledBillPrintEvidence({ schemaVersion: 1, branchId: subject.branchId, asOf: original.asOf, commandRequestId: subject.receipt.command.commandRequestId, tableSessionId: order.tableSessionId, snapshotId: order.snapshot.snapshotId, job }, subject, order) } catch { return { kind: 'unavailable', reason: 'protocol' } }
      const parameters = new URLSearchParams({ limit: String(query.limit ?? 20) }); if (query.cursor !== undefined) parameters.set('cursor', query.cursor)
      const result = await request('/transaction-history/cancelled-bills/' + subject.receipt.command.commandRequestId + '/production-orders/' + encodeURIComponent(order.snapshot.snapshotId) + '/print-evidence/' + encodeURIComponent(job.printJobId) + '/attempts?' + parameters, 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status === 404) return { kind: 'notFound' }; if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseCancelledBillPrintAttempts(result.body, subject, order, job, query) } } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async cancelledBillDraftPrices(value: CancelledBillDetail, query: DraftPriceHistoryQuery = {}, signal?: AbortSignal): Promise<QueryResult<CancelledDraftPricePage>> {
      let subject: CancelledBillDetail
      try { subject = parseCancelledBillDetail(value, { ...scope, employeeId: identity.employeeId }, value.receipt.command.commandRequestId); validateDraftPriceHistoryQuery(query) } catch { return { kind: 'unavailable', reason: 'protocol' } }
      const parameters = new URLSearchParams({ limit: String(query.limit ?? 10) }); if (query.cursor !== undefined) parameters.set('cursor', query.cursor)
      const result = await request('/transaction-history/cancelled-bills/' + subject.receipt.command.commandRequestId + '/draft-prices?' + parameters, 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status === 404) return { kind: 'notFound' }; if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseCancelledBillDraftPrices(result.body, subject, query) } } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async cancelledBillAdjustments(value: CancelledBillDetail, query: AdjustmentQuery = {}, signal?: AbortSignal): Promise<QueryResult<CancelledAdjustmentPage>> {
      let subject: CancelledBillDetail
      try { subject = parseCancelledBillDetail(value, { ...scope, employeeId: identity.employeeId }, value.receipt.command.commandRequestId); validateAdjustmentQuery(query) } catch { return { kind: 'unavailable', reason: 'protocol' } }
      const parameters = new URLSearchParams({ source: query.source ?? 'Discount', limit: String(query.limit ?? 10) }); if (query.cursor !== undefined) parameters.set('cursor', query.cursor)
      const result = await request('/transaction-history/cancelled-bills/' + subject.receipt.command.commandRequestId + '/adjustments?' + parameters, 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status === 404) return { kind: 'notFound' }; if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseCancelledBillAdjustments(result.body, subject, query) } } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async cancelledTransferPrint(value: CancelledBillDetail, transfer: CancelledTransferItem, signal?: AbortSignal): Promise<QueryResult<CancelledTransferPrintEvidence>> {
      let subject: CancelledBillDetail
      try { subject = parseCancelledBillDetail(value, { ...scope, employeeId: identity.employeeId }, value.receipt.command.commandRequestId); validateCancelledTransferPrintReference(subject, transfer) } catch { return { kind: 'unavailable', reason: 'protocol' } }
      const result = await request('/transaction-history/cancelled-bills/' + encodeURIComponent(subject.receipt.command.commandRequestId) + '/transfers/' + encodeURIComponent(transfer.transferRequestId) + '/print-evidence', 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }; if (result.status === 404) return { kind: 'notFound' }; if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseCancelledTransferPrint(result.body, subject, transfer) } } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async cancelledTransferPrintAttempts(value: CancelledBillDetail, transfer: CancelledTransferItem, proof: CancelledTransferPrintEvidence, job: string, query: CancelledTransferPrintQuery = {}, signal?: AbortSignal): Promise<QueryResult<CancelledTransferPrintAttempts>> {
      let subject: CancelledBillDetail
      try { subject = parseCancelledBillDetail(value, { ...scope, employeeId: identity.employeeId }, value.receipt.command.commandRequestId); const parent = parseCancelledTransferPrint(proof, subject, transfer); if (!parent.jobs.some(j => j.printJobId === job)) throw new Error(); validateCancelledTransferPrintQuery(query) } catch { return { kind: 'unavailable', reason: 'protocol' } }
      const parameters = new URLSearchParams({ limit: String(query.limit ?? 20) }); if (query.cursor !== undefined) parameters.set('cursor', query.cursor)
      const result = await request('/transaction-history/cancelled-bills/' + encodeURIComponent(subject.receipt.command.commandRequestId) + '/transfers/' + encodeURIComponent(transfer.transferRequestId) + '/print-jobs/' + encodeURIComponent(job) + '/attempts?' + parameters, 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }; if (result.status === 404) return { kind: 'notFound' }; if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseCancelledTransferPrintAttempts(result.body, subject, transfer, proof, job, query) } } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async cancelledTransferCopies(value: CancelledBillDetail, transfer: CancelledTransferItem, proof: CancelledTransferPrintEvidence, job: string, query: CancelledTransferCopyQuery = {}, signal?: AbortSignal): Promise<QueryResult<CancelledTransferCopiesPage>> {
      let subject: CancelledBillDetail, parent: CancelledTransferPrintEvidence
      try { subject = parseCancelledBillDetail(value, { ...scope, employeeId: identity.employeeId }, value.receipt.command.commandRequestId); parent = parseCancelledTransferPrint(proof, subject, transfer); if (!parent.jobs.some(j => j.printJobId === job)) throw new Error(); validateCancelledTransferCopyQuery(query) } catch { return { kind: 'unavailable', reason: 'protocol' } }
      const parameters = new URLSearchParams({ limit: String(query.limit ?? 20) }); if (query.cursor !== undefined) parameters.set('cursor', query.cursor)
      const result = await request('/transaction-history/cancelled-bills/' + encodeURIComponent(subject.receipt.command.commandRequestId) + '/transfers/' + encodeURIComponent(transfer.transferRequestId) + '/print-jobs/' + encodeURIComponent(job) + '/copies?' + parameters, 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }; if (result.status === 404) return { kind: 'notFound' }; if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseCancelledTransferCopies(result.body, subject, transfer, parent, job, query) } } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async cancelledTransferCopyAttempts(value: CancelledBillDetail, transfer: CancelledTransferItem, proof: CancelledTransferPrintEvidence, job: string, selected: CancelledTransferCopyItem, query: CancelledTransferCopyQuery = {}, signal?: AbortSignal): Promise<QueryResult<CancelledTransferCopyAttempts>> {
      let subject: CancelledBillDetail, parent: CancelledTransferPrintEvidence, copy: CancelledTransferCopyItem
      try { subject = parseCancelledBillDetail(value, { ...scope, employeeId: identity.employeeId }, value.receipt.command.commandRequestId); parent = parseCancelledTransferPrint(proof, subject, transfer); const original = parent.jobs.find(j => j.printJobId === job); if (!original) throw new Error(); copy = parseCancelledTransferCopyItem(selected, original); validateCancelledTransferCopyQuery(query) } catch { return { kind: 'unavailable', reason: 'protocol' } }
      const parameters = new URLSearchParams({ limit: String(query.limit ?? 20) }); if (query.cursor !== undefined) parameters.set('cursor', query.cursor)
      const result = await request('/transaction-history/cancelled-bills/' + encodeURIComponent(subject.receipt.command.commandRequestId) + '/transfers/' + encodeURIComponent(transfer.transferRequestId) + '/print-jobs/' + encodeURIComponent(job) + '/copies/' + encodeURIComponent(copy.reprintPrintJobId) + '/attempts?' + parameters, 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }; if (result.status === 404) return { kind: 'notFound' }; if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseCancelledTransferCopyAttempts(result.body, subject, transfer, parent, job, copy, query) } } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async tableChangeCopies(value: TableChangeSubject, change: TableChangeItem, proof: TableChangePrintEvidence, job: string, query: TableChangeCopyQuery = {}, signal?: AbortSignal): Promise<QueryResult<TableChangeCopiesPage>> {
      let subject: TableChangeSubject
      try { if (value.kind === 'CashSale') subject = { kind: 'CashSale', detail: parseCashHistoryDetail(value.detail, session.branchId, value.detail.transaction.requestId) }
        else if (value.kind === 'CancelledBill') subject = { kind: 'CancelledBill', detail: parseCancelledBillDetail(value.detail, { ...scope, employeeId: identity.employeeId }, value.detail.receipt.command.commandRequestId) }
        else throw new Error(); const parent = parseTableChangePrint(proof, subject, change); if (!parent.jobs.some(j => j.printJobId === job)) throw new Error(); validateTableChangeCopyQuery(query) } catch { return { kind: 'unavailable', reason: 'protocol' } }
      const parameters = new URLSearchParams({ limit: String(query.limit ?? 20) }); if (query.cursor !== undefined) parameters.set('cursor', query.cursor)
      const result = await request('/transaction-history/' + (subject.kind === 'CashSale' ? 'cash-sales/' : 'cancelled-bills/') + encodeURIComponent(tableChangeReference(subject).requestId) + '/table-changes/' + encodeURIComponent(change.requestId) + '/print-jobs/' + encodeURIComponent(job) + '/copies?' + parameters, 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }; if (result.status === 404) return { kind: 'notFound' }; if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseTableChangeCopies(result.body, subject, change, proof, job, query) } } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async tableChangeCopyAttempts(value: TableChangeSubject, change: TableChangeItem, proof: TableChangePrintEvidence, job: string, copy: TableChangeCopyItem, query: TableChangeCopyQuery = {}, signal?: AbortSignal): Promise<QueryResult<TableChangeCopyAttempts>> {
      let subject: TableChangeSubject
      try { if (value.kind === 'CashSale') subject = { kind: 'CashSale', detail: parseCashHistoryDetail(value.detail, session.branchId, value.detail.transaction.requestId) }
        else if (value.kind === 'CancelledBill') subject = { kind: 'CancelledBill', detail: parseCancelledBillDetail(value.detail, { ...scope, employeeId: identity.employeeId }, value.detail.receipt.command.commandRequestId) }
        else throw new Error(); const parent = parseTableChangePrint(proof, subject, change), original = parent.jobs.find(j => j.printJobId === job); if (!original) throw new Error(); parseTableChangeCopyItem(copy, original); validateTableChangeCopyQuery(query) } catch { return { kind: 'unavailable', reason: 'protocol' } }
      const parameters = new URLSearchParams({ limit: String(query.limit ?? 20) }); if (query.cursor !== undefined) parameters.set('cursor', query.cursor)
      const result = await request('/transaction-history/' + (subject.kind === 'CashSale' ? 'cash-sales/' : 'cancelled-bills/') + encodeURIComponent(tableChangeReference(subject).requestId) + '/table-changes/' + encodeURIComponent(change.requestId) + '/print-jobs/' + encodeURIComponent(job) + '/copies/' + encodeURIComponent(copy.reprintPrintJobId) + '/attempts?' + parameters, 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }; if (result.status === 404) return { kind: 'notFound' }; if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseTableChangeCopyAttempts(result.body, subject, change, proof, job, copy, query) } } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async tableChangePrint(value: TableChangeSubject, change: TableChangeItem, signal?: AbortSignal): Promise<QueryResult<TableChangePrintEvidence>> {
      let subject: TableChangeSubject
      try { if (value.kind === 'CashSale') subject = { kind: 'CashSale', detail: parseCashHistoryDetail(value.detail, session.branchId, value.detail.transaction.requestId) }
        else if (value.kind === 'CancelledBill') subject = { kind: 'CancelledBill', detail: parseCancelledBillDetail(value.detail, { ...scope, employeeId: identity.employeeId }, value.detail.receipt.command.commandRequestId) }
        else throw new Error(); validateTableChangePrintReference(subject, change) } catch { return { kind: 'unavailable', reason: 'protocol' } }
      const result = await request('/transaction-history/' + (subject.kind === 'CashSale' ? 'cash-sales/' : 'cancelled-bills/') + encodeURIComponent(tableChangeReference(subject).requestId) + '/table-changes/' + encodeURIComponent(change.requestId) + '/print-evidence', 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }; if (result.status === 404) return { kind: 'notFound' }; if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseTableChangePrint(result.body, subject, change) } } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async tableChangePrintAttempts(value: TableChangeSubject, change: TableChangeItem, proof: TableChangePrintEvidence, job: string, query: TableChangePrintQuery = {}, signal?: AbortSignal): Promise<QueryResult<TableChangePrintAttempts>> {
      let subject: TableChangeSubject
      try { if (value.kind === 'CashSale') subject = { kind: 'CashSale', detail: parseCashHistoryDetail(value.detail, session.branchId, value.detail.transaction.requestId) }
        else if (value.kind === 'CancelledBill') subject = { kind: 'CancelledBill', detail: parseCancelledBillDetail(value.detail, { ...scope, employeeId: identity.employeeId }, value.detail.receipt.command.commandRequestId) }
        else throw new Error(); const parent = parseTableChangePrint(proof, subject, change); if (!parent.jobs.some(j => j.printJobId === job)) throw new Error(); validateTableChangePrintQuery(query) } catch { return { kind: 'unavailable', reason: 'protocol' } }
      const parameters = new URLSearchParams({ limit: String(query.limit ?? 20) }); if (query.cursor !== undefined) parameters.set('cursor', query.cursor)
      const result = await request('/transaction-history/' + (subject.kind === 'CashSale' ? 'cash-sales/' : 'cancelled-bills/') + encodeURIComponent(tableChangeReference(subject).requestId) + '/table-changes/' + encodeURIComponent(change.requestId) + '/print-jobs/' + encodeURIComponent(job) + '/attempts?' + parameters, 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }; if (result.status === 404) return { kind: 'notFound' }; if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseTableChangePrintAttempts(result.body, subject, change, proof, job, query) } } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async tableChangeHistory(value: TableChangeSubject, query: TableChangeQuery = {}, signal?: AbortSignal): Promise<QueryResult<TableChangePage>> {
      let subject: TableChangeSubject
      try {
        if (value.kind === 'CashSale') subject = { kind: 'CashSale', detail: parseCashHistoryDetail(value.detail, session.branchId, value.detail.transaction.requestId) }
        else if (value.kind === 'CancelledBill') subject = { kind: 'CancelledBill', detail: parseCancelledBillDetail(value.detail, { ...scope, employeeId: identity.employeeId }, value.detail.receipt.command.commandRequestId) }
        else throw new Error()
        tableChangeReference(subject); validateTableChangeQuery(query)
      } catch { return { kind: 'unavailable', reason: 'protocol' } }
      const root = tableChangeReference(subject), parameters = new URLSearchParams({ limit: String(query.limit ?? 10) }); if (query.cursor !== undefined) parameters.set('cursor', query.cursor)
      const result = await request('/transaction-history/' + (subject.kind === 'CashSale' ? 'cash-sales/' : 'cancelled-bills/') + encodeURIComponent(root.requestId) + '/table-changes?' + parameters, 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }; if (result.status === 404) return { kind: 'notFound' }; if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseTableChangeHistory(result.body, subject, query) } } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async cancelledBillTransfers(value: CancelledBillDetail, query: CancelledBillTransferQuery = {}, signal?: AbortSignal): Promise<QueryResult<CancelledTransferPage>> {
      let subject: CancelledBillDetail
      try { subject = parseCancelledBillDetail(value, { ...scope, employeeId: identity.employeeId }, value.receipt.command.commandRequestId); validateCancelledBillTransferQuery(query) } catch { return { kind: 'unavailable', reason: 'protocol' } }
      const parameters = new URLSearchParams({ limit: String(query.limit ?? 10) }); if (query.cursor !== undefined) parameters.set('cursor', query.cursor)
      const result = await request('/transaction-history/cancelled-bills/' + subject.receipt.command.commandRequestId + '/transfers?' + parameters, 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status === 404) return { kind: 'notFound' }; if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseCancelledBillTransfers(result.body, subject, query) } } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async cancelledBillOrders(value: CancelledBillDetail, query: CancelledBillOrderQuery = {}, signal?: AbortSignal): Promise<QueryResult<CancelledBillOrderPage>> {
      let subject: CancelledBillDetail, observation: Readonly<CashHistoryProductionQuery>
      try { subject = parseCancelledBillDetail(value, { ...scope, employeeId: identity.employeeId }, value.receipt.command.commandRequestId); observation = captureCashHistoryProductionQuery(query) } catch { return { kind: 'unavailable', reason: 'protocol' } }
      const parameters = new URLSearchParams({ limit: String(observation.limit ?? 20) }); for (const key of ['orderBatchId', 'orderLineId', 'productionStationId', 'cursor'] as const) if (observation[key] !== undefined) parameters.set(key, observation[key]!)
      const result = await request('/transaction-history/cancelled-bills/' + subject.receipt.command.commandRequestId + '/production-orders?' + parameters, 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status === 404) return { kind: 'notFound' }; if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseCancelledBillOrderPage(result.body, subject, observation) } } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async cancelledBillOrderDetail(value: CancelledBillDetail, snapshotId: string, signal?: AbortSignal): Promise<QueryResult<CancelledBillOrderDetail>> {
      let subject: CancelledBillDetail
      try { subject = parseCancelledBillDetail(value, { ...scope, employeeId: identity.employeeId }, value.receipt.command.commandRequestId); if (!isProductionSnapshotId(snapshotId)) throw new Error() } catch { return { kind: 'unavailable', reason: 'protocol' } }
      const result = await request('/transaction-history/cancelled-bills/' + subject.receipt.command.commandRequestId + '/production-orders/' + encodeURIComponent(snapshotId), 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status === 404) return { kind: 'notFound' }; if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseCancelledBillOrderDetail(result.body, subject, snapshotId) } } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async cancelledBillEvents(value: CancelledBillDetail, query: CashHistoryEventQuery = {}, signal?: AbortSignal): Promise<QueryResult<CancelledBillEventPage>> {
      let subject: CancelledBillDetail
      try { subject = parseCancelledBillDetail(value, { ...scope, employeeId: identity.employeeId }, value.receipt.command.commandRequestId); validateCancelledBillEventQuery(query) }
      catch { return { kind: 'unavailable', reason: 'protocol' } }
      const parameters = new URLSearchParams({ source: query.source ?? 'Session', limit: String(query.limit ?? 20) }); if (query.cursor !== undefined) parameters.set('cursor', query.cursor)
      const result = await request('/transaction-history/cancelled-bills/' + subject.receipt.command.commandRequestId + '/events?' + parameters, 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status === 404) return { kind: 'notFound' }; if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseCancelledBillEventPage(result.body, subject, query) } } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async readCancelBill(value: CancelBillCommand, signal?: AbortSignal) {
      const command = validateCancelBillCommand(value), result = await request('/tables/cancel-bill/' + command.commandRequestId, 'GET', undefined, signal)
      if ('status' in result && result.status === 404 && adjustmentError(result.body) && result.body.errorCode === 'CancelBillNotFound') return { kind: 'notFound' as const }
      if (!('status' in result) || result.status !== 200) throw new Error('Bill cancellation recovery unavailable.')
      return { kind: 'ok' as const, value: parseCancelBillReceipt(result.body, { ...scope, employeeId: identity.employeeId }, command) }
    },
    async authorizeDraftPrice(value: DraftPriceCommand, pin: string, signal?: AbortSignal) {
      const command = validateDraftPriceCommand(value)
      requireValid(typeof pin === 'string' && pin.length > 0 && pin.length <= 128)
      const result = await request('/draft-price-authorizations', 'POST', JSON.stringify({ command, pin }), signal)
      if ('status' in result && [401, 403].includes(result.status)) throw new DraftPriceRejected(result.status === 401 ? 'InvalidPin' : 'PermissionDenied')
      if ('status' in result && result.status === 409 && adjustmentError(result.body) && ['TableSessionNotFound', 'InvalidTableSessionState', 'TableVersionConflict', 'InvalidDraftPriceTarget', 'DraftPriceAuthorizationChanged', 'DraftPriceAlreadyConsumed'].includes(result.body.errorCode)) throw new DraftPriceRejected(result.body.errorCode, true)
      if (!('status' in result) || result.status !== 200) throw new Error('Draft price outcome unconfirmed.')
      return parseDraftPriceReceipt(result.body, { ...scope, employeeId: identity.employeeId }, command)
    },
    async readDraftPrice(value: DraftPriceCommand, signal?: AbortSignal) {
      const command = validateDraftPriceCommand(value), result = await request('/draft-price-authorizations/' + command.commandRequestId, 'GET', undefined, signal)
      if ('status' in result && result.status === 404 && adjustmentError(result.body) && result.body.errorCode === 'DraftPriceNotFound') return { kind: 'notFound' as const }
      if (!('status' in result) || result.status !== 200) throw new Error('Draft price recovery unavailable.')
      return { kind: 'ok' as const, value: parseDraftPriceReceipt(result.body, { ...scope, employeeId: identity.employeeId }, command) }
    },
    async overrideItemPrice(value: PriceOverrideCommand, pin: string, signal?: AbortSignal) {
      const command = validatePriceOverrideCommand(value)
      requireValid(typeof pin === 'string' && pin.length > 0 && pin.length <= 128)
      const result = await request('/tables/price-overrides', 'POST', JSON.stringify({ command, pin }), signal)
      if ('status' in result && [401, 403].includes(result.status)) throw new PriceOverrideRejected(result.status === 401 ? 'InvalidPin' : 'PermissionDenied')
      if ('status' in result && result.status === 409 && adjustmentError(result.body) && ['TableSessionNotFound', 'InvalidTableSessionState', 'TableVersionConflict', 'InvalidPriceOverrideTarget'].includes(result.body.errorCode)) throw new PriceOverrideRejected(result.body.errorCode, true)
      if (!('status' in result) || result.status !== 200) throw new Error('Price outcome unconfirmed.')
      return parsePriceOverrideReceipt(result.body, { ...scope, employeeId: identity.employeeId }, command)
    },
    async readPriceOverride(value: PriceOverrideCommand, signal?: AbortSignal) {
      const command = validatePriceOverrideCommand(value), result = await request('/tables/price-overrides/' + command.commandRequestId, 'GET', undefined, signal)
      if ('status' in result && result.status === 404 && adjustmentError(result.body) && result.body.errorCode === 'PriceOverrideNotFound') return { kind: 'notFound' as const }
      if (!('status' in result) || result.status !== 200) throw new Error('Price recovery unavailable.')
      return { kind: 'ok' as const, value: parsePriceOverrideReceipt(result.body, { ...scope, employeeId: identity.employeeId }, command) }
    },
    async applyDiscount(value: DiscountCommand, pin: string, signal?: AbortSignal) {
      const command = validateDiscountCommand(value)
      requireValid(typeof pin === 'string' && pin.length > 0 && pin.length <= 128)
      const result = await request('/tables/discounts', 'POST', JSON.stringify({ command, pin }), signal)
      if ('status' in result && [401, 403].includes(result.status)) throw new DiscountRejected(result.status === 401 ? 'InvalidPin' : 'PermissionDenied')
      if ('status' in result && result.status === 409 && adjustmentError(result.body) && ['TableSessionNotFound', 'InvalidTableSessionState', 'TableVersionConflict', 'InvalidDiscountTarget'].includes(result.body.errorCode)) throw new DiscountRejected(result.body.errorCode, true)
      if (!('status' in result) || result.status !== 200) throw new Error('Discount outcome unconfirmed.')
      return parseDiscountReceipt(result.body, { ...scope, employeeId: identity.employeeId }, command)
    },
    async readDiscount(value: DiscountCommand, signal?: AbortSignal) {
      const command = validateDiscountCommand(value), result = await request('/tables/discounts/' + command.commandRequestId, 'GET', undefined, signal)
      if ('status' in result && result.status === 404 && adjustmentError(result.body) && result.body.errorCode === 'DiscountNotFound') return { kind: 'notFound' as const }
      if (!('status' in result) || result.status !== 200) throw new Error('Discount recovery unavailable.')
      return { kind: 'ok' as const, value: parseDiscountReceipt(result.body, { ...scope, employeeId: identity.employeeId }, command) }
    },
    async previewTransferItems(value: TransferItemsRequest, signal?: AbortSignal) {
      const body = validateTransferItemsRequest(value)
      const result = await request('/tables/transfer-items/preview', 'POST', JSON.stringify(body), signal)
      if (!('status' in result) || result.status !== 200) throw new Error('Transfer preview unavailable.')
      return parseTransferItemsPreview(result.body, identity.branchId, body)
    },
    async commitTransferItems(value: TransferItemsRequest, signal?: AbortSignal) {
      const body = validateTransferItemsRequest(value)
      if (body.previewToken === null) throw new Error('Transfer preview required.')
      const result = await request('/tables/transfer-items', 'POST', JSON.stringify(body), signal)
      if ('status' in result && result.status === 409 && record(result.body) && result.body.schemaVersion === 1 &&
        ['TableSessionNotFound', 'InvalidTableSessionState', 'TableVersionConflict', 'OpenCancellationRequest', 'InvalidTransferQuantity', 'InvalidTransferNotificationSelection', 'TransferPreviewChanged'].includes(String(result.body.errorCode))) throw new TransferItemsRejected(String(result.body.errorCode))
      if (!('status' in result) || result.status !== 200) throw new Error('Transfer outcome unconfirmed.')
      return parseTransferItemsReceipt(result.body, identity.branchId, body)
    },
    async readTransferItems(value: TransferItemsRequest, signal?: AbortSignal) {
      const body = validateTransferItemsRequest(value)
      const result = await request('/tables/transfer-items/' + body.commandRequestId, 'GET', undefined, signal)
      if ('status' in result && result.status === 404 && record(result.body) && result.body.schemaVersion === 1 && result.body.errorCode === 'TransferItemsNotFound') return { kind: 'notFound' as const }
      if (!('status' in result) || result.status !== 200) throw new Error('Transfer status unavailable.')
      return { kind: 'ok' as const, value: parseTransferItemsReceipt(result.body, identity.branchId, body) }
    },
    async noticeCopies(target: NoticeCopyTarget, query: NoticeCopiesQuery = {}, signal?: AbortSignal) {
      const selected = validateNoticeCopyTarget(target), validated = validateNoticeCopiesQuery(query)
      const parameters = new URLSearchParams({ limit: String(validated.limit) })
      if (validated.cursor !== undefined) parameters.set('cursor', validated.cursor)
      const result = await request('/tables/change/' + encodeURIComponent(selected.requestId) + '/notices/' + encodeURIComponent(selected.printJobId) + '/reprints?' + parameters, 'GET', undefined, signal)
      if ('status' in result && result.status === 404 && record(result.body) && result.body.schemaVersion === 1 && result.body.errorCode === 'NoticeCopiesNotFound') return { kind: 'notFound' as const }
      if (!('status' in result) || result.status !== 200) throw new Error('Notice copy history unavailable.')
      return { kind: 'ok' as const, value: parseNoticeCopies(result.body, selected, query) }
    },
    async queueNoticeReprint(target: NoticeCopyTarget, intent: NoticeCopyIntent, signal?: AbortSignal) {
      const selected = validateNoticeCopyTarget(target), body = validateNoticeCopyIntent(intent)
      const result = await request('/tables/change/' + encodeURIComponent(selected.requestId) + '/notices/' + encodeURIComponent(selected.printJobId) + '/reprints', 'POST', JSON.stringify(body), signal)
      if (!('status' in result) || result.status !== 200) throw new Error('Notice copy outcome unconfirmed.')
      return parseNoticeCopyReceipt(result.body, identity.branchId, body.commandRequestId, selected)
    },
    async noticeReprintStatus(command: string, target: NoticeCopyTarget, signal?: AbortSignal) {
      validateNoticeCopyTarget(target); if (!isNoticeCopyCommandId(command)) throw new Error('Invalid notice copy command.')
      const result = await request('/tables/change/notice-reprints/' + command, 'GET', undefined, signal)
      if ('status' in result && result.status === 404 && record(result.body) && result.body.schemaVersion === 1 && result.body.errorCode === 'NoticeReprintNotFound') return { kind: 'notFound' as const }
      if (!('status' in result) || result.status !== 200) throw new Error('Notice copy status unavailable.')
      return { kind: 'ok' as const, value: parseNoticeCopyStatus(result.body, identity.branchId, command, target) }
    },
    async kitchenReprint(target: KitchenReprintTarget, commandRequestId: string, reason: string, pin: string, signal?: AbortSignal): Promise<KitchenReprintResult> {
      let selected: KitchenReprintTarget
      try {
        selected = validateKitchenReprintTarget(target)
        if (!isKitchenReprintCommandId(commandRequestId) || !isKitchenReprintReason(reason) || typeof pin !== 'string' || pin.length < 1 || pin.length > 128) throw new Error('Invalid command.')
      } catch { return { kind: 'rejected', httpStatus: 400 } }
      const body = JSON.stringify({ schemaVersion: 1, commandRequestId, originalPrintJobId: selected.originalPrintJobId, reason, pin })
      if (new TextEncoder().encode(body).byteLength > 64 * 1024) return { kind: 'rejected', httpStatus: 400 }
      const result = await request(`/transaction-history/cash-sales/${encodeURIComponent(selected.cashRequestId)}/production-orders/${encodeURIComponent(selected.snapshotId)}/lines/${encodeURIComponent(selected.orderLineId)}/reprints`, 'POST', body, signal)
      if ('reason' in result) return { kind: 'uncertain', reason: result.reason }
      if ([400, 401, 403, 404, 413].includes(result.status)) return { kind: 'rejected', httpStatus: result.status }
      if (result.status !== 200) return { kind: 'uncertain', reason: 'http', httpStatus: result.status }
      try { return { kind: 'queued', receipt: parseKitchenReprintReceipt(result.body, identity.branchId, commandRequestId, selected) } }
      catch { return { kind: 'uncertain', reason: 'protocol' } }
    },
    async kitchenReprintStatus(commandRequestId: string, signal?: AbortSignal): Promise<QueryResult<KitchenReprintStatus>> {
      if (!isKitchenReprintCommandId(commandRequestId)) return { kind: 'unavailable', reason: 'protocol' }
      const result = await request(`/transaction-history/kitchen-reprints/${encodeURIComponent(commandRequestId)}`, 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status === 404) return { kind: 'notFound' }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseKitchenReprintStatus(result.body, identity.branchId, commandRequestId) } }
      catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async refreshEmployeePermissions(signal?: AbortSignal): Promise<'Updated' | 'NoUpdate' | 'Busy' | 'Unavailable'> {
      const result = await request('/employee-permissions/refresh', 'POST', undefined, signal)
      if ('reason' in result || result.status !== 200) return 'Unavailable'
      const body = result.body as { schemaVersion?: unknown; outcome?: unknown } | null
      if (body?.schemaVersion !== 1) return 'Unavailable'
      const outcome = body.outcome
      return outcome === 'Updated' || outcome === 'NoUpdate' || outcome === 'Busy' ? outcome : 'Unavailable'
    },
    async adjustSoldOut(adjustment: SoldOutAdjustment, signal?: AbortSignal): Promise<SoldOutAdjustmentOutcome> {
      const result = await request('/sold-out/adjustments', 'POST', JSON.stringify(adjustment), signal)
      return 'reason' in result ? 'Unknown' : soldOutAdjustmentOutcome(result.status, result.body)
    },
    async soldOut(search: string, offset: number, signal?: AbortSignal): Promise<QueryResult<SoldOutPage>> {
      const query = new URLSearchParams({ search, offset: String(offset) })
      const result = await request(`/sold-out?${query}`, 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      const page = parseSoldOutPage(result.body, offset)
      return page ? { kind: 'ok', value: page } : { kind: 'unavailable', reason: 'protocol' }
    },
    async confirmCancellation(cancellationId: string, lines: readonly ProductionCheck[]): Promise<QueryResult<'Confirmed' | 'PartiallyConfirmed'>> {
      if (!id(cancellationId)) return { kind: 'unavailable', reason: 'protocol' }
      const result = await request('/cancellation-queue/' + encodeURIComponent(cancellationId) + '/confirm',
        'POST', JSON.stringify({ schemaVersion: 1, lines }))
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      const body = result.body
      return record(body) && body.schemaVersion === 1 && (body.status === 'Confirmed' || body.status === 'PartiallyConfirmed')
        ? { kind: 'ok', value: body.status } : { kind: 'unavailable', reason: 'protocol' }
    },
    async rejectCancellation(cancellationId: string): Promise<QueryResult<'Rejected'>> {
      if (!id(cancellationId)) return { kind: 'unavailable', reason: 'protocol' }
      const result = await request('/cancellation-queue/' + encodeURIComponent(cancellationId) + '/reject', 'POST')
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      return record(result.body) && result.body.schemaVersion === 1 && result.body.status === 'Rejected'
        ? { kind: 'ok', value: 'Rejected' } : { kind: 'unavailable', reason: 'protocol' }
    },
    async recordCancellationProduction(cancellationId: string, lines: readonly ProductionCheck[]): Promise<QueryResult<'StatusRecorded'>> {
      if (!id(cancellationId)) return { kind: 'unavailable', reason: 'protocol' }
      const result = await request('/cancellation-queue/' + encodeURIComponent(cancellationId) + '/production-status',
        'POST', JSON.stringify({ schemaVersion: 1, lines }))
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      return record(result.body) && result.body.schemaVersion === 1 && result.body.status === 'StatusRecorded'
        ? { kind: 'ok', value: 'StatusRecorded' } : { kind: 'unavailable', reason: 'protocol' }
    },
    async queueCancellationInspection(cancellationId: string): Promise<QueryResult<string>> {
      if (!id(cancellationId)) return { kind: 'unavailable', reason: 'protocol' }
      const result = await request('/cancellation-queue/' + encodeURIComponent(cancellationId) + '/inspection', 'POST')
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      const body = result.body
      return record(body) && body.schemaVersion === 1 && typeof body.printJobId === 'string' && id(body.printJobId)
        ? { kind: 'ok', value: body.printJobId } : { kind: 'unavailable', reason: 'protocol' }
    },
    async cancellationQueue(signal?: AbortSignal): Promise<QueryResult<readonly CancellationQueueEntry[]>> {
      const result = await request('/cancellation-queue', 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      const body = result.body
      if (!record(body) || body.schemaVersion !== 1 || (body.canConfirm !== undefined && typeof body.canConfirm !== 'boolean')) {
        return { kind: 'unavailable', reason: 'protocol' }
      }
      const entries = captureCancellationQueue(body.requests, body.canConfirm === true)
      return entries ? { kind: 'ok', value: entries } : { kind: 'unavailable', reason: 'protocol' }
    },
    async branchReadiness(signal?: AbortSignal): Promise<QueryResult<{ checkedAt: string; orderingDatabaseReady: boolean }>> {
      const result = await request('/branch-readiness', 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      const body = result.body as Record<string, unknown> | null
      if (!body || body.schemaVersion !== 1 || !isUtcTimestamp(body.checkedAt) || typeof body.orderingDatabaseReady !== 'boolean') {
        return { kind: 'unavailable', reason: 'protocol' }
      }
      return { kind: 'ok', value: { checkedAt: body.checkedAt, orderingDatabaseReady: body.orderingDatabaseReady } }
    },
    async printerInventory(after?: string, signal?: AbortSignal): Promise<QueryResult<PrinterInventoryPage>> {
      if (after !== undefined && !isPrinterId(after)) throw new Error('Invalid printer cursor.')
      const result = await request(`/printer-inventory${after === undefined ? '' : `?afterPrinterId=${encodeURIComponent(after)}`}`, 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parsePrinterInventoryPage(result.body, after) } } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async cloudReplayStatus(after?: string, signal?: AbortSignal): Promise<QueryResult<CloudReplayPage>> {
      if (after !== undefined && !isOutboxSequence(after)) throw new Error('Invalid replay sequence.')
      const result = await request(`/cloud-replay-status${after === undefined ? '' : `?afterSequence=${after}`}`, 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseCloudReplayPage(result.body, after) } } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async cloudOutboxStatus(after?: string, signal?: AbortSignal): Promise<QueryResult<CloudOutboxPage>> {
      if (after !== undefined && !isOutboxSequence(after)) throw new Error('Invalid outbox sequence.')
      const result = await request(`/cloud-outbox-status${after === undefined ? '' : `?afterSequence=${after}`}`, 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseCloudOutboxPage(result.body, after) } } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async printAttention(cursor?: string, signal?: AbortSignal): Promise<QueryResult<PrintAttentionPage>> {
      if (cursor !== undefined && !isPrintAttentionCursor(cursor)) throw new Error('Invalid print attention cursor.')
      const result = await request(`/print-attention${cursor === undefined ? '' : `?cursor=${encodeURIComponent(cursor)}`}`, 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parsePrintAttentionPage(result.body) } } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async deliveryOverview(signal?: AbortSignal): Promise<QueryResult<DeliveryOverview>> {
      const result = await request('/delivery-overview', 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseDeliveryOverview(result.body, session.branchId) } }
      catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    dataSyncStatus: (signal?: AbortSignal) => freshness('/employee-data-sync-status', 'lastSynchronizedAt', signal),
    dataSentStatus: (signal?: AbortSignal) => freshness('/cloud-data-sent-status', 'lastSentAt', signal),
    get employeeId() { return identity.employeeId },
    snapshot(command: PreparedCommand): CommandSnapshot {
      const saved = prepared.get(command)
      if (!saved) throw new Error('Command belongs to another ordering session.')
      return validateCommandSnapshot({ formatVersion: 1, ...scope, employeeId: identity.employeeId, ...command, body: saved.body })
    },
    restore(value: unknown): PreparedCommand {
      const snapshot = validateCommandSnapshot(value)
      if (snapshot.serviceOrigin !== scope.serviceOrigin || snapshot.branchId !== scope.branchId || snapshot.deviceId !== scope.deviceId || snapshot.employeeId !== identity.employeeId) throw new Error('The original ordering identity is required.')
      const existing = issuedBodies.get(snapshot.requestId)
      if (existing !== undefined && existing !== snapshot.body) throw new Error('Request identifier already has another payload.')
      const command = Object.freeze({ requestId: snapshot.requestId, tableSessionId: snapshot.tableSessionId, action: snapshot.action })
      issuedBodies.set(command.requestId, snapshot.body)
      prepared.set(command, { path: command.action === 'OpenTable' ? '/tables/open' : command.action === 'CancelPaymentRequest' ? '/tables/cancel-payment-request' : command.action === 'CloseTable' ? '/tables/close' : command.action === 'ChangeTable' ? '/tables/change' : '/orders', body: snapshot.body })
      return command
    },
    prepareOpenTable(tableId: string, proposedSessionId: string) {
      if (!id(tableId)) throw new Error('Invalid table identifier.')
      return prepare('OpenTable', proposedSessionId, { tableId })
    },
    prepareCancelPaymentRequest(tableSessionId: string, expectedVersion: number) {
      if (!integer(expectedVersion)) throw new Error('Invalid table version.')
      return prepare('CancelPaymentRequest', tableSessionId, { expectedVersion })
    },
    prepareChangeTable(tableSessionId: string, expectedVersion: number, destinationTableId: string, reason: string, notificationSelections?: readonly TransferNotificationSelection[]) {
      if (!integer(expectedVersion) || !id(destinationTableId) || !isCloseTableReason(reason)) throw new Error('Invalid change-table request.')
      return prepare('ChangeTable', tableSessionId, { expectedVersion, destinationTableId, reason, ...(notificationSelections === undefined ? {} : { notificationSelections: snapshotTransferSelections(notificationSelections) }) })
    },
    async transferNoticeStatus(requestId: string, tableSessionId: string, signal?: AbortSignal) {
      if (!id(requestId) || !id(tableSessionId)) throw new Error('Invalid notice identity.')
      const result = await request('/tables/change/' + encodeURIComponent(requestId) + '/notices', 'GET', undefined, signal)
      if ('status' in result && result.status === 404 && record(result.body) && result.body.schemaVersion === 1 && result.body.errorCode === 'TransferNoticeNotFound') return { kind: 'notFound' as const }
      if (!('status' in result) || result.status !== 200) throw new Error('Transfer notice status unavailable.')
      return { kind: 'ok' as const, value: parseTransferNoticeStatus(result.body, requestId, tableSessionId) }
    },
    async transferNoticeInspection(requestId: string, tableSessionId: string, printJobId: string, signal?: AbortSignal) {
      if (!id(requestId) || !id(tableSessionId) || !isTransferNoticeIdentifier(printJobId, 1024)) throw new Error('Invalid notice identity.')
      const result = await request('/tables/change/' + encodeURIComponent(requestId) + '/notices/' + encodeURIComponent(printJobId) + '/inspection', 'GET', undefined, signal)
      if ('status' in result && result.status === 404 && record(result.body) && result.body.schemaVersion === 1 && result.body.errorCode === 'TransferNoticeInspectionNotFound') return { kind: 'notFound' as const }
      if (!('status' in result) || result.status !== 200) throw new Error('Transfer notice inspection unavailable.')
      return { kind: 'ok' as const, value: parseTransferNoticeInspection(result.body, requestId, tableSessionId, printJobId) }
    },
    async transferNoticeAttempts(requestId: string, tableSessionId: string, printJobId: string, query: TransferNoticeAttemptsQuery = {}, signal?: AbortSignal) {
      if (!id(requestId) || !id(tableSessionId) || !isTransferNoticeIdentifier(printJobId, 1024)) throw new Error('Invalid notice identity.')
      const validated = validateTransferNoticeAttemptsQuery(query), parameters = new URLSearchParams({ limit: String(validated.limit) })
      if (validated.cursor !== undefined) parameters.set('cursor', validated.cursor)
      const result = await request('/tables/change/' + encodeURIComponent(requestId) + '/notices/' + encodeURIComponent(printJobId) + '/attempts?' + parameters, 'GET', undefined, signal)
      if ('status' in result && result.status === 404 && record(result.body) && result.body.schemaVersion === 1 && result.body.errorCode === 'TransferNoticeAttemptsNotFound') return { kind: 'notFound' as const }
      if (!('status' in result) || result.status !== 200) throw new Error('Transfer notice history unavailable.')
      return { kind: 'ok' as const, value: parseTransferNoticeAttempts(result.body, requestId, tableSessionId, printJobId, validated) }
    },
    prepareCloseTable(tableSessionId: string, expectedVersion: number, reason: string) {
      if (!integer(expectedVersion) || !isCloseTableReason(reason)) throw new Error('Invalid close-table request.')
      return prepare('CloseTable', tableSessionId, { expectedVersion, reason })
    },
    prepareSubmitOrder(tableSessionId: string, lines: readonly OrderLine[]) {
      return prepare('SubmitOrder', tableSessionId, { lines: snapshotOrderLines(lines) })
    },
    async execute(command: PreparedCommand, signal?: AbortSignal): Promise<CommandResult> {
      const saved = prepared.get(command)
      if (!saved) throw new Error('Command belongs to another ordering session.')
      const result = await request(saved.path, 'POST', saved.body, signal)
      if ('reason' in result) return { kind: 'uncertain', requestId: command.requestId, reason: result.reason }
      if (command.action === 'SubmitOrder' && result.status === 409 && record(result.body) && Object.keys(result.body).length === 2 && result.body.schemaVersion === 1 && result.body.errorCode === 'InvalidDraftPriceAuthorization' && JSON.parse(saved.body).lines.some((line: OrderLine) => line.priceAuthorizationId !== undefined)) return { kind: 'draftPriceRejected', requestId: command.requestId }
      if ([400, 401, 403, 413].includes(result.status)) return { kind: 'blocked', requestId: command.requestId, httpStatus: result.status }
      if (result.status !== 200 && result.status !== 409) return { kind: 'uncertain', requestId: command.requestId, reason: 'http', httpStatus: result.status }
      try {
        const response = commandResponse(result.body, command.requestId, result.status === 200 ? 'BranchAccepted' : 'Rejected', command.action !== 'OpenTable' ? command.tableSessionId : undefined)
        return { kind: 'durable', response: validateCommandReceipt(response, { formatVersion: 1, ...scope, employeeId: identity.employeeId, ...command, body: saved.body }) }
      } catch { return { kind: 'uncertain', requestId: command.requestId, reason: 'protocol' } }
    },
    async commandStatus(requestId: string, signal?: AbortSignal): Promise<CommandQueryResult> {
      if (!id(requestId)) throw new Error('Invalid request identifier.')
      const result = await request(`/commands/${encodeURIComponent(requestId)}`, 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status !== 200 && result.status !== 404) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try {
        const expected = result.status === 404 ? 'NoDurableResult' : record(result.body) && record(result.body.result) && result.body.result.status === 'Rejected' ? 'Rejected' : 'BranchAccepted'
        const response = commandResponse(result.body, requestId, expected)
        return expected === 'NoDurableResult' ? { kind: 'noDurableResult', requestId } : { kind: 'durable', response }
      } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async cashHistory(query: CashHistoryQuery = {}, signal?: AbortSignal): Promise<QueryResult<CashHistoryPage>> {
      try { validateCashHistoryQuery(query) } catch { return { kind: 'unavailable', reason: 'protocol' } }
      const observation: CashHistoryQuery = { receiptOutcome: query.receiptOutcome, allDates: query.allDates, businessDate: query.businessDate, receiptNumber: query.receiptNumber,
        tableSessionId: query.tableSessionId, tableId: query.tableId, orderBatchId: query.orderBatchId, employeeId: query.employeeId, storeSessionId: query.storeSessionId, shiftId: query.shiftId,
        paymentMethod: query.paymentMethod, status: query.status, limit: query.limit, cursor: query.cursor }
      try { validateCashHistoryQuery(observation) } catch { return { kind: 'unavailable', reason: 'protocol' } }
      const parameters = new URLSearchParams({ paymentMethod: observation.paymentMethod ?? 'All', status: observation.status ?? 'All', limit: String(observation.limit ?? 20) })
      for (const key of ['businessDate', 'receiptNumber', 'tableSessionId', 'tableId', 'orderBatchId', 'employeeId', 'storeSessionId', 'shiftId', 'receiptOutcome', 'cursor'] as const) if (observation[key] !== undefined) parameters.set(key, observation[key]!)
      if (observation.allDates === true) parameters.set('allDates', 'true')
      const result = await request('/transaction-history/cash-sales?' + parameters.toString(), 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseCashHistoryPage(result.body, session.branchId, observation) } }
      catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async cashHistoryKitchenReprints(requestId: string, snapshotId: string, query: CashHistoryKitchenReprintQuery = {}, signal?: AbortSignal): Promise<QueryResult<CashHistoryKitchenReprintPage>> {
      try { if (!isCashHistoryId(requestId) || !isProductionSnapshotId(snapshotId)) throw new Error('Invalid identity'); validateCashHistoryKitchenReprintQuery(query) } catch { return { kind: 'unavailable', reason: 'protocol' } }
      const params = new URLSearchParams({ limit: String(query.limit ?? 20) }); if (query.cursor !== undefined) params.set('cursor', query.cursor)
      const result = await request(`/transaction-history/cash-sales/${encodeURIComponent(requestId)}/production-orders/${encodeURIComponent(snapshotId)}/reprints?${params}`, 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status === 404) return { kind: 'notFound' }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseCashHistoryKitchenReprintPage(result.body, identity.branchId, requestId, snapshotId, query) } } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async cashHistoryKitchenReprintAttempts(requestId: string, snapshotId: string, commandRequestId: string, query: CashHistoryKitchenReprintQuery = {}, signal?: AbortSignal): Promise<QueryResult<CashHistoryKitchenReprintAttemptsPage>> {
      try { if (!isCashHistoryId(requestId) || !isProductionSnapshotId(snapshotId) || !isKitchenReprintCommandId(commandRequestId)) throw new Error('Invalid identity'); validateCashHistoryKitchenReprintQuery(query) } catch { return { kind: 'unavailable', reason: 'protocol' } }
      const params = new URLSearchParams({ limit: String(query.limit ?? 20) }); if (query.cursor !== undefined) params.set('cursor', query.cursor)
      const result = await request(`/transaction-history/cash-sales/${encodeURIComponent(requestId)}/production-orders/${encodeURIComponent(snapshotId)}/reprints/${encodeURIComponent(commandRequestId)}/attempts?${params}`, 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status === 404) return { kind: 'notFound' }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseCashHistoryKitchenReprintAttempts(result.body, identity.branchId, requestId, snapshotId, commandRequestId, query) } } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async cashHistoryPrintEvidence(requestId: string, snapshotId: string, signal?: AbortSignal): Promise<QueryResult<CashHistoryPrintEvidence>> {
      if (!isCashHistoryId(requestId) || !isProductionSnapshotId(snapshotId)) return { kind: 'unavailable', reason: 'protocol' }
      const result = await request('/transaction-history/cash-sales/' + encodeURIComponent(requestId) + '/production-orders/' + encodeURIComponent(snapshotId) + '/print-evidence', 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status === 404) return { kind: 'notFound' }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseCashHistoryPrintEvidence(result.body, session.branchId, requestId, snapshotId) } } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async cashHistoryPrintAttempts(requestId: string, snapshotId: string, printJobId: string, query: CashHistoryPrintQuery = {}, signal?: AbortSignal): Promise<QueryResult<CashHistoryPrintAttemptsPage>> {
      try { if (!isCashHistoryId(requestId) || !isProductionSnapshotId(snapshotId) || !isProductionSnapshotId(printJobId)) throw new Error('Invalid identity'); validateCashHistoryPrintQuery(query) } catch { return { kind: 'unavailable', reason: 'protocol' } }
      const parameters = new URLSearchParams({ limit: String(query.limit ?? 20) }); if (query.cursor !== undefined) parameters.set('cursor', query.cursor)
      const result = await request('/transaction-history/cash-sales/' + encodeURIComponent(requestId) + '/production-orders/' + encodeURIComponent(snapshotId) + '/print-jobs/' + encodeURIComponent(printJobId) + '/attempts?' + parameters.toString(), 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status === 404) return { kind: 'notFound' }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseCashHistoryPrintAttempts(result.body, session.branchId, requestId, snapshotId, printJobId, query) } } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async cashHistoryShiftContext(requestId: string, signal?: AbortSignal): Promise<QueryResult<CashHistoryShiftContext>> {
      if (!isCashHistoryId(requestId)) return { kind: 'unavailable', reason: 'protocol' }
      const result = await request('/transaction-history/cash-sales/' + encodeURIComponent(requestId) + '/shift-context', 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status === 404) return { kind: 'notFound' }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseCashHistoryShiftContext(result.body, session.branchId, requestId) } }
      catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async cashHistoryReceiptEvidence(requestId: string, signal?: AbortSignal): Promise<QueryResult<CashHistoryReceiptEvidence>> {
      if (!isCashHistoryId(requestId)) return { kind: 'unavailable', reason: 'protocol' }
      const result = await request('/transaction-history/cash-sales/' + encodeURIComponent(requestId) + '/receipt-evidence', 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status === 404) return { kind: 'notFound' }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseCashHistoryReceiptEvidence(result.body, session.branchId, requestId) } }
      catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async cashHistoryReceiptPreview(requestId: string, signal?: AbortSignal): Promise<QueryResult<CashHistoryReceiptPreview>> {
      if (!isCashHistoryId(requestId)) return { kind: 'unavailable', reason: 'protocol' }
      const result = await request('/transaction-history/cash-sales/' + encodeURIComponent(requestId) + '/receipt-preview', 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status === 404) return { kind: 'notFound' }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseCashHistoryReceiptPreview(result.body, session.branchId, requestId) } }
      catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async cashHistoryProductionOrders(requestId: string, query: CashHistoryProductionQuery = {}, signal?: AbortSignal): Promise<QueryResult<CashHistoryProductionPage>> {
      let observation: Readonly<CashHistoryProductionQuery>
      try { if (!isCashHistoryId(requestId)) throw new Error('Invalid identity'); observation = captureCashHistoryProductionQuery(query) } catch { return { kind: 'unavailable', reason: 'protocol' } }
      const parameters = new URLSearchParams({ limit: String(observation.limit ?? 20) })
      for (const key of ['orderBatchId', 'orderLineId', 'productionStationId', 'cursor'] as const) if (observation[key] !== undefined) parameters.set(key, observation[key]!)
      const result = await request('/transaction-history/cash-sales/' + encodeURIComponent(requestId) + '/production-orders?' + parameters.toString(), 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status === 404) return { kind: 'notFound' }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseCashHistoryProductionPage(result.body, session.branchId, requestId, observation) } }
      catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async cashHistoryProductionOrderDetail(requestId: string, snapshotId: string, signal?: AbortSignal): Promise<QueryResult<CashHistoryProductionDetail>> {
      if (!isCashHistoryId(requestId) || !isProductionSnapshotId(snapshotId)) return { kind: 'unavailable', reason: 'protocol' }
      const result = await request('/transaction-history/cash-sales/' + encodeURIComponent(requestId) + '/production-orders/' + encodeURIComponent(snapshotId), 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status === 404) return { kind: 'notFound' }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseCashHistoryProductionDetail(result.body, session.branchId, requestId, snapshotId) } }
      catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async cashHistoryEvents(requestId: string, query: CashHistoryEventQuery = {}, signal?: AbortSignal): Promise<QueryResult<CashHistoryEventPage>> {
      try { if (!isCashHistoryId(requestId)) throw new Error('Invalid identity'); validateCashHistoryEventQuery(query) } catch { return { kind: 'unavailable', reason: 'protocol' } }
      const parameters = new URLSearchParams({ source: query.source ?? 'Session', limit: String(query.limit ?? 20) })
      if (query.cursor !== undefined) parameters.set('cursor', query.cursor)
      const result = await request('/transaction-history/cash-sales/' + encodeURIComponent(requestId) + '/events?' + parameters.toString(), 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status === 404) return { kind: 'notFound' }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseCashHistoryEventPage(result.body, session.branchId, requestId, query) } }
      catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async cashPriceHistory(value: CashHistoryDetail, query: CashPriceHistoryQuery = {}, signal?: AbortSignal): Promise<QueryResult<CashPriceHistoryPage>> {
      let subject: CashHistoryDetail
      try { subject = parseCashHistoryDetail(value, session.branchId, value.transaction.requestId); if (!subject.bill) throw new Error(); validateCashPriceHistoryQuery(query) } catch { return { kind: 'unavailable', reason: 'protocol' } }
      const parameters = new URLSearchParams({ source: query.source ?? 'Discount', limit: String(query.limit ?? 10) }); if (query.cursor !== undefined) parameters.set('cursor', query.cursor)
      const result = await request('/transaction-history/cash-sales/' + encodeURIComponent(subject.transaction.requestId) + '/price-history?' + parameters, 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status === 404) return { kind: 'notFound' }; if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseCashPriceHistory(result.body, subject, query) } } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async cashTransfers(value: CashHistoryDetail, query: CashTransferQuery = {}, signal?: AbortSignal): Promise<QueryResult<CashTransferPage>> {
      let subject: CashHistoryDetail
      try { subject = parseCashHistoryDetail(value, session.branchId, value.transaction.requestId); if (!subject.bill) throw new Error(); validateCashTransferQuery(query) } catch { return { kind: 'unavailable', reason: 'protocol' } }
      const parameters = new URLSearchParams({ limit: String(query.limit ?? 10) }); if (query.cursor !== undefined) parameters.set('cursor', query.cursor)
      const result = await request('/transaction-history/cash-sales/' + encodeURIComponent(subject.transaction.requestId) + '/transfers?' + parameters, 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status === 404) return { kind: 'notFound' }; if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseCashTransfers(result.body, subject, query) } } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async cashTransferPrint(value: CashHistoryDetail, transfer: CashTransferItem, signal?: AbortSignal): Promise<QueryResult<CashTransferPrintEvidence>> {
      let subject: CashHistoryDetail
      try { subject = parseCashHistoryDetail(value, session.branchId, value.transaction.requestId); validateCashTransferPrintReference(subject, transfer) } catch { return { kind: 'unavailable', reason: 'protocol' } }
      const result = await request('/transaction-history/cash-sales/' + encodeURIComponent(subject.transaction.requestId) + '/transfers/' + encodeURIComponent(transfer.transferRequestId) + '/print-evidence', 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }; if (result.status === 404) return { kind: 'notFound' }; if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseCashTransferPrint(result.body, subject, transfer) } } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async cashTransferPrintAttempts(value: CashHistoryDetail, transfer: CashTransferItem, proof: CashTransferPrintEvidence, job: string, query: CashTransferPrintQuery = {}, signal?: AbortSignal): Promise<QueryResult<CashTransferPrintAttempts>> {
      let subject: CashHistoryDetail
      try { subject = parseCashHistoryDetail(value, session.branchId, value.transaction.requestId); const parent = parseCashTransferPrint(proof, subject, transfer); if (!parent.jobs.some(j => j.printJobId === job)) throw new Error(); validateCashTransferPrintQuery(query) } catch { return { kind: 'unavailable', reason: 'protocol' } }
      const parameters = new URLSearchParams({ limit: String(query.limit ?? 20) }); if (query.cursor !== undefined) parameters.set('cursor', query.cursor)
      const result = await request('/transaction-history/cash-sales/' + encodeURIComponent(subject.transaction.requestId) + '/transfers/' + encodeURIComponent(transfer.transferRequestId) + '/print-jobs/' + encodeURIComponent(job) + '/attempts?' + parameters, 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }; if (result.status === 404) return { kind: 'notFound' }; if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseCashTransferPrintAttempts(result.body, subject, transfer, proof, job, query) } } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async cashTransferCopies(value: CashHistoryDetail, transfer: CashTransferItem, proof: CashTransferPrintEvidence, job: string, query: CashTransferCopyQuery = {}, signal?: AbortSignal): Promise<QueryResult<CashTransferCopiesPage>> {
      let subject: CashHistoryDetail, parent: CashTransferPrintEvidence
      try { subject = parseCashHistoryDetail(value, session.branchId, value.transaction.requestId); parent = parseCashTransferPrint(proof, subject, transfer); if (!parent.jobs.some(j => j.printJobId === job)) throw new Error(); validateCashTransferCopyQuery(query) } catch { return { kind: 'unavailable', reason: 'protocol' } }
      const parameters = new URLSearchParams({ limit: String(query.limit ?? 20) }); if (query.cursor !== undefined) parameters.set('cursor', query.cursor)
      const result = await request('/transaction-history/cash-sales/' + encodeURIComponent(subject.transaction.requestId) + '/transfers/' + encodeURIComponent(transfer.transferRequestId) + '/print-jobs/' + encodeURIComponent(job) + '/copies?' + parameters, 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }; if (result.status === 404) return { kind: 'notFound' }; if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseCashTransferCopies(result.body, subject, transfer, parent, job, query) } } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async cashTransferCopyAttempts(value: CashHistoryDetail, transfer: CashTransferItem, proof: CashTransferPrintEvidence, job: string, selected: CashTransferCopyItem, query: CashTransferCopyQuery = {}, signal?: AbortSignal): Promise<QueryResult<CashTransferCopyAttempts>> {
      let subject: CashHistoryDetail, parent: CashTransferPrintEvidence, copy: CashTransferCopyItem
      try { subject = parseCashHistoryDetail(value, session.branchId, value.transaction.requestId); parent = parseCashTransferPrint(proof, subject, transfer); const original = parent.jobs.find(j => j.printJobId === job); if (!original) throw new Error(); copy = parseCashTransferCopyItem(selected, original); validateCashTransferCopyQuery(query) } catch { return { kind: 'unavailable', reason: 'protocol' } }
      const parameters = new URLSearchParams({ limit: String(query.limit ?? 20) }); if (query.cursor !== undefined) parameters.set('cursor', query.cursor)
      const result = await request('/transaction-history/cash-sales/' + encodeURIComponent(subject.transaction.requestId) + '/transfers/' + encodeURIComponent(transfer.transferRequestId) + '/print-jobs/' + encodeURIComponent(job) + '/copies/' + encodeURIComponent(copy.reprintPrintJobId) + '/attempts?' + parameters, 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }; if (result.status === 404) return { kind: 'notFound' }; if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseCashTransferCopyAttempts(result.body, subject, transfer, parent, job, copy, query) } } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async cashHistoryDetail(requestId: string, signal?: AbortSignal): Promise<QueryResult<CashHistoryDetail>> {
      if (!isCashHistoryId(requestId)) return { kind: 'unavailable', reason: 'protocol' }
      const result = await request('/transaction-history/cash-sales/' + encodeURIComponent(requestId), 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status === 404) return { kind: 'notFound' }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseCashHistoryDetail(result.body, session.branchId, requestId) } }
      catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async closingReports(query: ClosingReportQuery = {}, signal?: AbortSignal): Promise<QueryResult<ClosingReportPage>> {
      try { validateClosingReportQuery(query) } catch { return { kind: 'unavailable', reason: 'protocol' } }
      const parameters = new URLSearchParams({ status: query.status ?? 'All', limit: String(query.limit ?? 20) })
      for (const key of ['lifecycleStatus', 'storeSessionId', 'shiftId', 'businessDate', 'cursor'] as const) if (query[key] !== undefined) parameters.set(key, query[key]!)
      const result = await request('/store-lifecycle/closing-reports?' + parameters.toString(), 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseClosingReportPage(result.body, session.branchId, query) } }
      catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async closingReportDetail(requestId: string, signal?: AbortSignal): Promise<QueryResult<ClosingReportDetail>> {
      if (!isClosingReportId(requestId)) return { kind: 'unavailable', reason: 'protocol' }
      const result = await request('/store-lifecycle/closing-reports/' + encodeURIComponent(requestId), 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status === 404) return { kind: 'notFound' }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseClosingReportDetail(result.body, session.branchId, requestId) } }
      catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async closingReportDelivery(signal?: AbortSignal): Promise<QueryResult<ClosingReportDelivery>> {
      const result = await request('/store-lifecycle/closing-reports/delivery', 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseClosingReportDelivery(result.body, session.branchId) } }
      catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async closingReportQueueStatus(signal?: AbortSignal): Promise<QueryResult<ClosingReportQueueStatus>> {
      const result = await request('/store-lifecycle/closing-outbox', 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseClosingReportQueueStatus(result.body, session.branchId) } }
      catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async storeLifecycleWorkspace(signal?: AbortSignal): Promise<QueryResult<StoreWorkspace>> {
      const result = await request('/store-lifecycle/workspace', 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseStoreWorkspace(result.body, session.branchId) } }
      catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async storeShiftClosing(storeSessionId: string, shiftId: string, signal?: AbortSignal): Promise<QueryResult<StoreShiftEntry>> {
      const result = await request('/store-lifecycle/' + encodeURIComponent(storeSessionId) + '/shifts/' + encodeURIComponent(shiftId) + '/closing', 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status === 404) return { kind: 'notFound' }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try {
        const value = parseStoreShiftEntry(result.body, storeSessionId, shiftId)
        if (!value.closing) throw new Error('Closing is unavailable.')
        return { kind: 'ok', value }
      } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async storeLifecycleCurrent(signal?: AbortSignal): Promise<QueryResult<StoreLifecycleState>> {
      const result = await request('/store-lifecycle/current', 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status === 404) return { kind: 'notFound' }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseStoreLifecycle(result.body) } }
      catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async storeLifecycleRequestStatus(command: StoreLifecycleCommand, signal?: AbortSignal) {
      const query = new URLSearchParams({
        storeSessionId: command.storeSessionId, shiftId: command.shiftId, operation: command.operation,
      })
      if (command.cashAmount !== null) query.set('cashAmount', String(command.cashAmount))
      const result = await request('/store-lifecycle/requests/' + encodeURIComponent(command.requestId) + '?' + query, 'GET', undefined, signal)
      if ('status' in result && result.status === 200) {
        try { return { status: 200, body: parseStoreLifecycleRecovery(result.body, command) } }
        catch { return { reason: 'protocol' as const } }
      }
      return result
    },
    async retireStoreLifecycleRequest(command: StoreLifecycleCommand, pin: string) {
      const result = await request('/store-lifecycle/requests/retire', 'POST', JSON.stringify({ ...command, pin }))
      if ('status' in result && result.status === 200) {
        try {
          const body = parseStoreLifecycleRecovery(result.body, command)
          if (body.status === 'NotFound') throw new Error('Retirement was not confirmed.')
          return { status: 200, body }
        } catch { return { reason: 'protocol' as const } }
      }
      return result
    },
    async storeLifecycleCommand(command: StoreLifecycleCommand, pin: string) {
      const result = await request('/store-lifecycle', 'POST', JSON.stringify({ ...command, pin }))
      if ('status' in result && result.status === 200) {
        try {
          const state = parseStoreLifecycle(result.body)
          if (state.storeSessionId !== command.storeSessionId) throw new Error('Different store response.')
          if (command.operation === 'OpenStore' || command.operation === 'OpenShift') {
            if (state.isClosed || state.activeShiftId !== command.shiftId) throw new Error('Different active shift.')
          } else if (state.activeShiftId !== null || state.isClosed !== (command.operation === 'CloseStore') ||
              state.closing?.shiftId !== command.shiftId || state.closing.closesStore !== (command.operation === 'CloseStore')) {
            throw new Error('Different closing result.')
          }
          return { status: 200, body: state }
        } catch { return { reason: 'protocol' as const } }
      }
      return result
    },
    async simulateReceipt(receiptNumber: string, fail: boolean) {
      return request('/test-cash-cycle/receipts/' + encodeURIComponent(receiptNumber) + '/simulate',
        'POST', JSON.stringify({ fail }))
    },
    async testCashShiftStatus(shiftId: string | null) {
      return request('/test-cash-cycle/status' + (shiftId ? '?shiftId=' + encodeURIComponent(shiftId) : ''), 'GET')
    },
    async testCashCycle(operation: 'open' | 'close', shiftId: string, cash: number, pin: string) {
      return request('/test-cash-cycle', 'POST', JSON.stringify({operation, shiftId, cash, pin}))
    },
    async cashStep(action: 'request-payment' | 'complete-cash-sale', tableSessionId: string, expectedVersion: number, requestId: string, clientCreatedAt: string, tenderedAmount?: number) {
      const args = [action, tableSessionId, expectedVersion, requestId, clientCreatedAt, tenderedAmount] as const
      try { validateCashCommandArguments(args) } catch { return { reason: 'protocol' as const } }
      const result = await request('/tables/' + action, 'POST', JSON.stringify({
        schemaVersion: 1, context: { requestId, tableSessionId, clientCreatedAt, branchId: identity.branchId,
          deviceId: identity.deviceId, employeeId: identity.employeeId },
        expectedVersion, tenderedAmount,
      }))
      if ('reason' in result || result.status !== 200 && result.status !== 409) return result
      try {
        if (action === 'complete-cash-sale') {
          if (result.status === 200) parseCashSaleResult(result.body, args, identity)
          else requireValid(isCashSaleRejection(result.body))
        } else {
          const receipt = commandResponse(result.body, requestId, result.status === 200 ? 'BranchAccepted' : 'Rejected', tableSessionId)
          if (result.status === 200) requireValid(receipt.result.tableSessionStatus === 'PaymentPending' && receipt.result.tableVersion === expectedVersion + 1)
        }
        return result
      } catch { return { reason: 'protocol' as const } }
    },
    async homeOperationalTotals(signal?: AbortSignal): Promise<QueryResult<HomeOperationalTotals>> {
      const result = await request('/home/operational-totals', 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseHomeOperationalTotals(result.body, identity.branchId) } } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async homeCashSummary(signal?: AbortSignal): Promise<QueryResult<HomeCashSummary>> {
      const result = await request('/home/cash-summary', 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseHomeCashSummary(result.body, identity.branchId) } } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async floorPlan(signal?: AbortSignal): Promise<QueryResult<FloorPlan>> {
      const result = await request('/floor-plan', 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: parseFloorPlan(result.body) } } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async availableTables(signal?: AbortSignal) {
      const result = await request('/floor-plan', 'GET', undefined, signal)
      if (!('status' in result) || result.status !== 200 || !record(result.body) ||
          result.body.schemaVersion !== 1 || !Array.isArray(result.body.tables)) throw new Error('Floor plan unavailable.')
      const tables: { tableId: string; displayName: string }[] = []
      for (const table of result.body.tables as unknown[]) {
        if (!record(table) || !id(table.tableId) || typeof table.displayName !== 'string' ||
            typeof table.status !== 'string') throw new Error('Invalid floor plan.')
        if (table.status === 'Available' && table.tableSessionId === null) {
          tables.push({ tableId: table.tableId, displayName: table.displayName })
        }
      }
      return tables
    },
    async activeTables(signal?: AbortSignal): Promise<QueryResult<ActiveTables>> {
      const result = await request('/table-sessions', 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: tables(result.body) } } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async sessionMenu(tableSessionId: string, signal?: AbortSignal): Promise<QueryResult<SessionMenu>> {
      if (!id(tableSessionId)) throw new Error('Invalid table session identifier.')
      const result = await request(`/table-sessions/${encodeURIComponent(tableSessionId)}/menu`, 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status === 404) return { kind: 'notFound' }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: menu(result.body, tableSessionId) } } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
    async sessionDetail(tableSessionId: string, signal?: AbortSignal): Promise<QueryResult<SessionDetail>> {
      if (!id(tableSessionId)) throw new Error('Invalid table session identifier.')
      const result = await request(`/table-sessions/${encodeURIComponent(tableSessionId)}`, 'GET', undefined, signal)
      if ('reason' in result) return { kind: 'unavailable', reason: result.reason }
      if (result.status === 404) return { kind: 'notFound' }
      if (result.status !== 200) return { kind: 'unavailable', reason: 'http', httpStatus: result.status }
      try { return { kind: 'ok', value: detail(result.body, tableSessionId) } } catch { return { kind: 'unavailable', reason: 'protocol' } }
    },
  }
}

export interface CancellationQueueEntry {
  readonly cancellationRequestId: string
  readonly tableSessionId: string
  readonly status: 'CancellationRequested' | 'ProductionStatusChecking' | 'StatusRecorded'
  readonly reason?: string | null
  readonly canConfirm?: boolean
  readonly lines: readonly { orderLineId: string; displayName: string; requestedQuantity: number; checked?: ProductionCheck | null }[]
}

export interface ProductionCheck {
  readonly orderLineId: string
  readonly notStarted: number
  readonly inProgress: number
  readonly completed: number
  readonly notApplicable: number
}

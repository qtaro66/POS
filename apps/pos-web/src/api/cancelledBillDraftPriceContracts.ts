import type { CancelledBillDetail } from './cancelledBillHistoryContracts.ts'
import { isTransferNoticeIdentifier } from './transferNoticeContracts.ts'
import { isNoticeCopyCommandId } from './noticeReprintContracts.ts'
import { isUtcTimestamp } from './printAttentionContracts.ts'
export { validateCancelledBillTransferQuery as validateDraftPriceHistoryQuery } from './cancelledBillTransferContracts.ts'
import { validateCancelledBillTransferQuery } from './cancelledBillTransferContracts.ts'
export interface DraftPriceHistoryQuery { limit?: number; cursor?: string }
export interface CancelledDraftPriceItem { readonly actionRequestId: string; readonly previousActionRequestId: string | null; readonly draftLineId: string; readonly sellableItemId: string; readonly deviceId: string; readonly requesterEmployeeId: string; readonly approverEmployeeId: string; readonly tableVersion: number; readonly committedAt: string; readonly masterUnitPrice: number; readonly previousUnitPrice: number; readonly effectiveUnitPrice: number; readonly reason: string | null }
export interface CancelledDraftPricePage { readonly schemaVersion: 1; readonly branchId: string; readonly asOf: string; readonly commandRequestId: string; readonly tableSessionId: string; readonly items: readonly CancelledDraftPriceItem[]; readonly nextCursor: string | null }
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
function valid(v: unknown): asserts v { if (!v) throw new Error('Invalid cancelled draft price evidence.') }
const exact = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k))
const price = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= Number.MAX_SAFE_INTEGER
export function parseCancelledBillDraftPrices(value: unknown, subject: CancelledBillDetail, query: DraftPriceHistoryQuery = {}): CancelledDraftPricePage {
  validateCancelledBillTransferQuery(query)
  valid(object(value) && exact(value, ['schemaVersion', 'branchId', 'asOf', 'commandRequestId', 'tableSessionId', 'items', 'nextCursor']) && value.schemaVersion === 1 && value.branchId === subject.branchId && value.commandRequestId === subject.receipt.command.commandRequestId && value.tableSessionId === subject.receipt.command.tableSessionId && isUtcTimestamp(value.asOf) && Array.isArray(value.items) && value.items.length <= (query.limit ?? 10) && (value.nextCursor === null || typeof value.nextCursor === 'string' && /^[A-Za-z0-9_-]{1,4096}$/.test(value.nextCursor) && value.items.length === (query.limit ?? 10)))
  const ids = new Set<string>()
  const items = value.items.map(raw => {
    valid(object(raw) && exact(raw, ['actionRequestId', 'previousActionRequestId', 'draftLineId', 'sellableItemId', 'deviceId', 'requesterEmployeeId', 'approverEmployeeId', 'tableVersion', 'committedAt', 'masterUnitPrice', 'previousUnitPrice', 'effectiveUnitPrice', 'reason']) && isNoticeCopyCommandId(raw.actionRequestId) && !ids.has(raw.actionRequestId) && (raw.previousActionRequestId === null || isNoticeCopyCommandId(raw.previousActionRequestId) && raw.previousActionRequestId !== raw.actionRequestId) && isNoticeCopyCommandId(raw.draftLineId) && [raw.sellableItemId, raw.deviceId, raw.requesterEmployeeId, raw.approverEmployeeId].every(id => isTransferNoticeIdentifier(id)) && typeof raw.tableVersion === 'number' && Number.isSafeInteger(raw.tableVersion) && raw.tableVersion >= 2 && raw.tableVersion <= subject.receipt.command.expectedVersion && isUtcTimestamp(raw.committedAt) && price(raw.masterUnitPrice) && price(raw.previousUnitPrice) && price(raw.effectiveUnitPrice) && (raw.previousActionRequestId !== null || raw.previousUnitPrice === raw.masterUnitPrice) && (raw.reason === null || typeof raw.reason === 'string' && raw.reason.length <= 500 && raw.reason === raw.reason.trim() && !Array.from(raw.reason).some(c => { const n = c.charCodeAt(0); return n < 32 || n >= 127 && n <= 159 })))
    ids.add(raw.actionRequestId)
    return Object.freeze({ ...raw }) as unknown as CancelledDraftPriceItem
  })
  for (const item of items) {
    const parent = items.find(other => other.actionRequestId === item.previousActionRequestId)
    if (parent) valid(parent.draftLineId === item.draftLineId && parent.sellableItemId === item.sellableItemId && parent.deviceId === item.deviceId && parent.requesterEmployeeId === item.requesterEmployeeId && parent.masterUnitPrice === item.masterUnitPrice && parent.effectiveUnitPrice === item.previousUnitPrice && parent.tableVersion < item.tableVersion)
  }
  return Object.freeze({ schemaVersion: 1, branchId: subject.branchId, asOf: value.asOf, commandRequestId: subject.receipt.command.commandRequestId, tableSessionId: subject.receipt.command.tableSessionId, items: Object.freeze(items), nextCursor: value.nextCursor as string | null })
}

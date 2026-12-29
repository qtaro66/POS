import { parseDraftPriceReceipt, validateDraftPriceCommand, type DraftPriceReceipt } from './draftPriceContracts.ts'
import { isTransferNoticeIdentifier } from './transferNoticeContracts.ts'
import { isUtcTimestamp } from './printAttentionContracts.ts'
import type { NoticeCopyScope } from '../ordering/noticeReprintJournal.ts'

export interface DraftPriceHead { readonly schemaVersion: 1; readonly receipt: DraftPriceReceipt; readonly sessionStatus: string; readonly tableVersion: number; readonly consumption: { readonly orderRequestId: string; readonly orderLineId: string } | null; readonly observedAt: string }
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
function requireValue(value: unknown): asserts value { if (!value) throw new Error('Invalid draft price observation.') }
const exact = (value: Record<string, unknown>, names: string[]) => Object.keys(value).length === names.length && names.every(name => Object.hasOwn(value, name))
export function parseDraftPriceHead(value: unknown, owner: NoticeCopyScope, previous: DraftPriceReceipt): DraftPriceHead {
  const old = parseDraftPriceReceipt(previous, owner, validateDraftPriceCommand(previous.command))
  requireValue(object(value) && exact(value, ['schemaVersion', 'receipt', 'sessionStatus', 'tableVersion', 'consumption', 'observedAt']) && value.schemaVersion === 1 && object(value.receipt))
  const receipt = parseDraftPriceReceipt(value.receipt, owner, validateDraftPriceCommand(value.receipt.command))
  requireValue(receipt.command.tableSessionId === old.command.tableSessionId && receipt.command.draftLineId === old.command.draftLineId &&
    receipt.command.sellableItemId === old.command.sellableItemId && receipt.masterUnitPrice === old.masterUnitPrice)
  if (receipt.command.commandRequestId === old.command.commandRequestId) {
    // Observation time and session state can change, but an approval receipt is immutable.
    requireValue(JSON.stringify(receipt) === JSON.stringify(old))
  } else {
    const previous = receipt.command.previousAuthorizationId
    requireValue(receipt.tableVersion > old.tableVersion && previous !== null && previous !== receipt.command.commandRequestId)
    if (previous === old.command.commandRequestId) requireValue(receipt.previousUnitPrice === old.effectiveUnitPrice)
  }
  requireValue(typeof value.tableVersion === 'number' && Number.isSafeInteger(value.tableVersion) && value.tableVersion >= receipt.tableVersion && typeof value.sessionStatus === 'string' && ['Ordering', 'PaymentPending', 'PaymentInProgress', 'PartiallyPaid', 'Completed', 'Closed', 'Cancelled'].includes(value.sessionStatus) && isUtcTimestamp(value.observedAt))
  let consumption: DraftPriceHead['consumption'] = null
  if (value.consumption !== null) {
    requireValue(object(value.consumption) && exact(value.consumption, ['orderRequestId', 'orderLineId']) && isTransferNoticeIdentifier(value.consumption.orderRequestId) && isTransferNoticeIdentifier(value.consumption.orderLineId, 1024))
    consumption = Object.freeze({ orderRequestId: value.consumption.orderRequestId, orderLineId: value.consumption.orderLineId })
  }
  return Object.freeze({ schemaVersion: 1, receipt, sessionStatus: value.sessionStatus, tableVersion: value.tableVersion, consumption, observedAt: value.observedAt })
}

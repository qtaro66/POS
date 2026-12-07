import { isNoticeCopyCommandId } from './noticeReprintContracts.ts'
import { isTransferNoticeIdentifier } from './transferNoticeContracts.ts'
import { isUtcTimestamp } from './printAttentionContracts.ts'
import type { NoticeCopyScope } from '../ordering/noticeReprintJournal.ts'

export interface DraftPriceCommand { readonly schemaVersion: 1; readonly commandRequestId: string; readonly tableSessionId: string; readonly expectedVersion: number; readonly draftLineId: string; readonly sellableItemId: string; readonly previousAuthorizationId: string | null; readonly newUnitPrice: number; readonly reason: string | null }
export interface DraftPriceReceipt { readonly schemaVersion: 1; readonly branchId: string; readonly deviceId: string; readonly requesterEmployeeId: string; readonly initiatorEmployeeId: string; readonly approverEmployeeId: string; readonly command: DraftPriceCommand; readonly masterUnitPrice: number; readonly previousUnitPrice: number; readonly effectiveUnitPrice: number; readonly tableVersion: number; readonly committedAt: string }
export class DraftPriceRejected extends Error { readonly code: string; readonly definitive: boolean; constructor(code: string, definitive = false) { super('Draft price request rejected: ' + code); this.code = code; this.definitive = definitive } }
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
function requireValue(value: unknown): asserts value { if (!value) throw new Error('Invalid draft price data.') }
const exact = (value: Record<string, unknown>, keys: string[]) => Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
const amount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER
export function validateDraftPriceCommand(value: unknown): DraftPriceCommand {
  requireValue(object(value) && exact(value, ['schemaVersion', 'commandRequestId', 'tableSessionId', 'expectedVersion', 'draftLineId', 'sellableItemId', 'previousAuthorizationId', 'newUnitPrice', 'reason']))
  requireValue(value.schemaVersion === 1 && isNoticeCopyCommandId(value.commandRequestId) && isNoticeCopyCommandId(value.draftLineId) && isTransferNoticeIdentifier(value.tableSessionId) && isTransferNoticeIdentifier(value.sellableItemId) && (value.previousAuthorizationId === null || isNoticeCopyCommandId(value.previousAuthorizationId)) && typeof value.expectedVersion === 'number' && Number.isSafeInteger(value.expectedVersion) && value.expectedVersion >= 1 && value.expectedVersion < Number.MAX_SAFE_INTEGER && amount(value.newUnitPrice))
  requireValue(value.reason === null || typeof value.reason === 'string' && value.reason === value.reason.trim() && value.reason.length <= 500 && ![...value.reason].some(c => { const code = c.charCodeAt(0); return code < 32 || code >= 127 && code <= 159 }))
  return Object.freeze({ schemaVersion: 1, commandRequestId: value.commandRequestId, tableSessionId: value.tableSessionId, expectedVersion: value.expectedVersion, draftLineId: value.draftLineId, sellableItemId: value.sellableItemId, previousAuthorizationId: value.previousAuthorizationId as string | null, newUnitPrice: value.newUnitPrice, reason: value.reason as string | null })
}
export function parseDraftPriceReceipt(value: unknown, owner: NoticeCopyScope, command: DraftPriceCommand): DraftPriceReceipt {
  const bound = validateDraftPriceCommand(command)
  requireValue(object(value) && exact(value, ['schemaVersion', 'branchId', 'deviceId', 'requesterEmployeeId', 'initiatorEmployeeId', 'approverEmployeeId', 'command', 'masterUnitPrice', 'previousUnitPrice', 'effectiveUnitPrice', 'tableVersion', 'committedAt']))
  requireValue(value.schemaVersion === 1 && value.branchId === owner.branchId && value.deviceId === owner.deviceId && value.requesterEmployeeId === owner.employeeId && value.initiatorEmployeeId === owner.employeeId && isTransferNoticeIdentifier(value.approverEmployeeId) && value.tableVersion === bound.expectedVersion + 1 && isUtcTimestamp(value.committedAt) && JSON.stringify(validateDraftPriceCommand(value.command)) === JSON.stringify(bound) && amount(value.masterUnitPrice) && amount(value.previousUnitPrice) && value.effectiveUnitPrice === bound.newUnitPrice)
  if (bound.previousAuthorizationId === null) requireValue(value.previousUnitPrice === value.masterUnitPrice)
  return Object.freeze({ schemaVersion: 1, branchId: owner.branchId, deviceId: owner.deviceId, requesterEmployeeId: owner.employeeId, initiatorEmployeeId: owner.employeeId, approverEmployeeId: value.approverEmployeeId, command: bound, masterUnitPrice: value.masterUnitPrice, previousUnitPrice: value.previousUnitPrice, effectiveUnitPrice: bound.newUnitPrice, tableVersion: value.tableVersion as number, committedAt: value.committedAt })
}

import { isTransferNoticeIdentifier } from './transferNoticeContracts.ts'
import { isNoticeCopyCommandId } from './noticeReprintContracts.ts'
import { isUtcTimestamp } from './printAttentionContracts.ts'
import type { NoticeCopyScope } from '../ordering/noticeReprintJournal.ts'

export interface CancelBillCommand { readonly schemaVersion: 1; readonly commandRequestId: string; readonly tableSessionId: string; readonly expectedVersion: number; readonly reason: string | null }
export interface CancelBillReceipt { readonly schemaVersion: 1; readonly branchId: string; readonly deviceId: string; readonly requesterEmployeeId: string; readonly initiatorEmployeeId: string; readonly approverEmployeeId: string; readonly command: CancelBillCommand; readonly tableId: string; readonly previousStatus: 'Ordering'; readonly status: 'Cancelled'; readonly historicalLineCount: number; readonly previousAmountDue: 0; readonly tableVersion: number; readonly committedAt: string }
export class CancelBillRejected extends Error { readonly code: string; readonly definitive: boolean; constructor(code: string, definitive = false) { super('Bill cancellation rejected: ' + code); this.code = code; this.definitive = definitive } }
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
function requireValue(v: unknown): asserts v { if (!v) throw new Error('Invalid bill cancellation data.') }
const exact = (v: Record<string, unknown>, names: string[]) => Object.keys(v).length === names.length && names.every(name => Object.hasOwn(v, name))
export function validateCancelBillCommand(value: unknown): CancelBillCommand {
  requireValue(object(value) && exact(value, ['schemaVersion', 'commandRequestId', 'tableSessionId', 'expectedVersion', 'reason']))
  requireValue(value.schemaVersion === 1 && isNoticeCopyCommandId(value.commandRequestId) && isTransferNoticeIdentifier(value.tableSessionId) && typeof value.expectedVersion === 'number' && Number.isSafeInteger(value.expectedVersion) && value.expectedVersion >= 1 && value.expectedVersion < Number.MAX_SAFE_INTEGER)
  requireValue(value.reason === null || typeof value.reason === 'string' && value.reason === value.reason.trim() && value.reason.length <= 500 && ![...value.reason].some(c => { const n = c.charCodeAt(0); return n < 32 || n >= 127 && n <= 159 }))
  return Object.freeze({ schemaVersion: 1, commandRequestId: value.commandRequestId, tableSessionId: value.tableSessionId, expectedVersion: value.expectedVersion, reason: value.reason as string | null })
}
export function parseCancelBillReceipt(value: unknown, owner: NoticeCopyScope, command: CancelBillCommand): CancelBillReceipt {
  const bound = validateCancelBillCommand(command)
  requireValue(object(value) && exact(value, ['schemaVersion', 'branchId', 'deviceId', 'requesterEmployeeId', 'initiatorEmployeeId', 'approverEmployeeId', 'command', 'tableId', 'previousStatus', 'status', 'historicalLineCount', 'previousAmountDue', 'tableVersion', 'committedAt']))
  requireValue(value.schemaVersion === 1 && value.branchId === owner.branchId && value.deviceId === owner.deviceId && value.requesterEmployeeId === owner.employeeId && value.initiatorEmployeeId === owner.employeeId && isTransferNoticeIdentifier(value.approverEmployeeId) && isTransferNoticeIdentifier(value.tableId) && value.previousStatus === 'Ordering' && value.status === 'Cancelled' && typeof value.historicalLineCount === 'number' && Number.isSafeInteger(value.historicalLineCount) && value.historicalLineCount >= 0 && value.previousAmountDue === 0 && value.tableVersion === bound.expectedVersion + 1 && isUtcTimestamp(value.committedAt) && JSON.stringify(validateCancelBillCommand(value.command)) === JSON.stringify(bound))
  return Object.freeze({ schemaVersion: 1, branchId: owner.branchId, deviceId: owner.deviceId, requesterEmployeeId: owner.employeeId, initiatorEmployeeId: owner.employeeId, approverEmployeeId: value.approverEmployeeId, command: bound, tableId: value.tableId, previousStatus: 'Ordering', status: 'Cancelled', historicalLineCount: value.historicalLineCount, previousAmountDue: 0, tableVersion: value.tableVersion as number, committedAt: value.committedAt })
}

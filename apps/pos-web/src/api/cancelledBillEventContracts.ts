import { parseCashHistoryEventPage, validateCashHistoryEventQuery, type CashHistoryEvent, type CashHistoryEventPage, type CashHistoryEventQuery } from './cashHistoryEventContracts.ts'
import type { CancelledBillDetail } from './cancelledBillHistoryContracts.ts'

export type CancelledBillEventPage = Readonly<Omit<CashHistoryEventPage, 'cashRequestId' | 'events'>> & { readonly commandRequestId: string; readonly events: readonly CashHistoryEvent[] }
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
function requireValue(value: unknown): asserts value { if (!value) throw new Error('Invalid cancelled bill event evidence.') }
const exact = (value: Record<string, unknown>, fields: string[]) => Object.keys(value).length === fields.length && fields.every(key => Object.hasOwn(value, key))
export function validateCancelledBillEventQuery(query: CashHistoryEventQuery) {
  requireValue(object(query) && Object.keys(query).every(key => ['source', 'limit', 'cursor'].includes(key))); validateCashHistoryEventQuery(query)
}
function freeze<T>(value: T): T { if (value && typeof value === 'object') { for (const item of Object.values(value)) freeze(item); Object.freeze(value) }; return value }
export function parseCancelledBillEventPage(value: unknown, subject: CancelledBillDetail, query: CashHistoryEventQuery): CancelledBillEventPage {
  validateCancelledBillEventQuery(query)
  requireValue(object(value) && exact(value, ['schemaVersion', 'branchId', 'asOf', 'commandRequestId', 'tableSessionId', 'source', 'events', 'nextCursor']) && value.commandRequestId === subject.receipt.command.commandRequestId && Array.isArray(value.events))
  for (const event of value.events) {
    requireValue(object(event) && exact(event, ['eventId', 'source', 'requestId', 'occurredAt', 'employeeId', 'deviceId', 'session', 'cancellation']))
    if (event.session !== null) requireValue(object(event.session) && exact(event.session, ['action', 'previousStatus', 'currentStatus', 'previousTableId', 'currentTableId', 'tableVersion', 'reason']))
    if (event.cancellation !== null) {
      requireValue(object(event.cancellation) && exact(event.cancellation, ['outcome', 'lines']) && Array.isArray(event.cancellation.lines))
      for (const line of event.cancellation.lines) {
        requireValue(object(line) && exact(line, ['orderLineId', 'checked', 'cancelled', 'requestedQuantity', 'notCancelledQuantity']))
        for (const key of ['checked', 'cancelled']) requireValue(object(line[key]) && exact(line[key], ['notStarted', 'inProgress', 'completed', 'notApplicable']))
      }
    }
  }
  const { commandRequestId, ...raw } = value, page = parseCashHistoryEventPage({ ...raw, cashRequestId: commandRequestId }, subject.branchId, subject.receipt.command.commandRequestId, query, subject.receipt.command.tableSessionId)
  const lines = new Map(subject.lines.map(line => [line.orderLineId, line]))
  for (const event of page.events) {
    requireValue(!event.session || event.session.tableVersion <= subject.receipt.tableVersion)
    if (event.cancellation) for (const line of event.cancellation.lines) requireValue(lines.has(line.orderLineId) && line.requestedQuantity <= lines.get(line.orderLineId)!.originalQuantity)
  }
  const { cashRequestId, ...fields } = page
  return freeze({ ...fields, commandRequestId: cashRequestId })
}

import type { OrderingReadState } from '../ordering/readController.ts'
import { isTransferNoticeIdentifier } from '../api/transferNoticeContracts.ts'

export const paymentAttentionStatuses = ['PaymentPending', 'PaymentInProgress', 'PartiallyPaid'] as const
export type PaymentAttentionStatus = typeof paymentAttentionStatuses[number]
export interface HomePaymentTarget {
  readonly tableSessionId: string
  readonly tableId: string
  readonly status: PaymentAttentionStatus
  readonly tableVersion: number
}

/** Internal operational projection of the existing active-table read, without financial estimates. */
export function projectPaymentAttention(state: OrderingReadState): readonly HomePaymentTarget[] | null {
  if (state.tablesPhase !== 'ready' || !Array.isArray(state.tables)) return null
  const sessions = new Set<string>(), tables = new Set<string>(), result: HomePaymentTarget[] = []
  for (const row of state.tables) {
    if (!row || !isTransferNoticeIdentifier(row.tableSessionId) || !isTransferNoticeIdentifier(row.tableId) ||
        !Number.isSafeInteger(row.tableVersion) || row.tableVersion < 1 ||
        !['Ordering', ...paymentAttentionStatuses].includes(row.status) ||
        sessions.has(row.tableSessionId) || tables.has(row.tableId)) return null
    sessions.add(row.tableSessionId); tables.add(row.tableId)
    if (row.status !== 'Ordering') result.push(Object.freeze({ tableSessionId: row.tableSessionId,
      tableId: row.tableId, status: row.status as PaymentAttentionStatus, tableVersion: row.tableVersion }))
  }
  return Object.freeze(result)
}

/** A retained Home button cannot navigate using a replaced session/status/version. */
export function currentPaymentTarget(state: OrderingReadState, target: HomePaymentTarget): boolean {
  return projectPaymentAttention(state)?.some(row => row.tableSessionId === target.tableSessionId &&
    row.tableId === target.tableId && row.status === target.status && row.tableVersion === target.tableVersion) === true
}

import { isCashHistoryId } from './cashHistoryContracts.ts'
import { isUtcTimestamp } from './printAttentionContracts.ts'

export interface ManualDrawerAuditDelivery {
  schemaVersion: 1; branchId: string; asOf: string
  pendingCount: number; leasedCount: number; deliveredCount: number; lastDeliveredAt: string | null
}
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const count = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
export function parseManualDrawerAuditDelivery(value: unknown, branchId: string): ManualDrawerAuditDelivery {
  if (!isCashHistoryId(branchId) || !object(value) || value.schemaVersion !== 1 || value.branchId !== branchId ||
    !isUtcTimestamp(value.asOf) || !count(value.pendingCount) || !count(value.leasedCount) || !count(value.deliveredCount) ||
    value.leasedCount > value.pendingCount || !(value.lastDeliveredAt === null || isUtcTimestamp(value.lastDeliveredAt)) ||
    (value.deliveredCount === 0) !== (value.lastDeliveredAt === null)) throw new Error('Invalid drawer audit delivery.')
  return { schemaVersion: 1, branchId, asOf: value.asOf, pendingCount: value.pendingCount, leasedCount: value.leasedCount,
    deliveredCount: value.deliveredCount, lastDeliveredAt: value.lastDeliveredAt }
}

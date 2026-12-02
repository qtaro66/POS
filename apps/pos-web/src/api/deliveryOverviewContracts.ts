import { isUtcTimestamp } from './printAttentionContracts.ts'

export interface DeliveryChannel {
  totalCount: number; pendingCount: number; deliveredCount: number; inFlightCount: number
  delayedCount: number; expiredLeaseCount: number; unknownCount: number
  lastConfirmedAt: string | null; oldestPendingAt: string | null
}
interface DeliverySnapshot {
  branchId: string; asOf: string; state: 'NoHistory' | 'Pending' | 'Current'; lastConfirmedAt: string | null
  tableEvents: DeliveryChannel; closingReports: DeliveryChannel; lifecycleReports: DeliveryChannel
  replayPendingCount: number; replayCompletedCount: number
  replayLastConfirmedAt: string | null; replayOldestPendingAt: string | null
}
interface DeliveryConfiguration {
  tableDeliveryEnabled: boolean; reportDeliveryEnabled: boolean; lifecycleDeliveryEnabled: boolean
}
/** Version 2 covers only the original queues. Absence is not an empty drawer queue. */
export interface DeliveryOverviewV2 extends DeliveryConfiguration {
  schemaVersion: 2
  snapshot: DeliverySnapshot
}
export interface DeliveryOverviewV3 extends DeliveryConfiguration {
  schemaVersion: 3
  snapshot: DeliverySnapshot & { drawerAudits: DeliveryChannel }
  drawerAuditDeliveryEnabled: boolean
}
export type DeliveryOverview = DeliveryOverviewV2 | DeliveryOverviewV3
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
const count = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0
const nullableTime = (value: unknown): value is string | null => value === null || isUtcTimestamp(value)
function invalid(): never { throw new Error('Invalid delivery overview.') }
export function deliveryTimeOrder(value: string): string {
  const parts = /^(.*T\d{2}:\d{2}:\d{2})(?:\.(\d{1,7}))?(?:Z|\+00:00)$/.exec(value)!
  return parts[1] + '.' + (parts[2] ?? '').padEnd(7, '0')
}
function channel(value: unknown): DeliveryChannel {
  if (!object(value) || ![value.totalCount, value.pendingCount, value.deliveredCount, value.inFlightCount,
    value.delayedCount, value.expiredLeaseCount, value.unknownCount].every(count) ||
    !nullableTime(value.lastConfirmedAt) || !nullableTime(value.oldestPendingAt)) invalid()
  const total = value.totalCount as number, pending = value.pendingCount as number, delivered = value.deliveredCount as number
  const active = value.inFlightCount as number, delayed = value.delayedCount as number, expired = value.expiredLeaseCount as number
  if (!Number.isSafeInteger(pending + delivered) || total !== pending + delivered ||
    !Number.isSafeInteger(active + delayed + expired) || active + delayed + expired > pending ||
    (value.unknownCount as number) > pending || ((delivered === 0) !== (value.lastConfirmedAt === null)) ||
    ((pending === 0) !== (value.oldestPendingAt === null))) invalid()
  return { totalCount: total, pendingCount: pending, deliveredCount: delivered, inFlightCount: active,
    delayedCount: delayed, expiredLeaseCount: expired, unknownCount: value.unknownCount as number,
    lastConfirmedAt: value.lastConfirmedAt, oldestPendingAt: value.oldestPendingAt }
}
export function parseDeliveryOverview(value: unknown, branchId: string): DeliveryOverview {
  if (typeof branchId !== 'string' || !branchId || branchId !== branchId.trim() || Array.from(branchId).some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127) ||
    !object(value) || (value.schemaVersion !== 2 && value.schemaVersion !== 3) || typeof value.tableDeliveryEnabled !== 'boolean' ||
    typeof value.reportDeliveryEnabled !== 'boolean' || typeof value.lifecycleDeliveryEnabled !== 'boolean' || !object(value.snapshot)) invalid()
  const saved = value.snapshot
  if (saved.branchId !== branchId || !isUtcTimestamp(saved.asOf) || !count(saved.replayPendingCount) ||
    !count(saved.replayCompletedCount) || !nullableTime(saved.replayLastConfirmedAt) || !nullableTime(saved.replayOldestPendingAt) ||
    !nullableTime(saved.lastConfirmedAt) || ((saved.replayCompletedCount === 0) !== (saved.replayLastConfirmedAt === null)) ||
    ((saved.replayPendingCount === 0) !== (saved.replayOldestPendingAt === null))) invalid()
  const tableEvents = channel(saved.tableEvents), closingReports = channel(saved.closingReports), lifecycleReports = channel(saved.lifecycleReports)
  let drawerAudits: DeliveryChannel | undefined
  if (value.schemaVersion === 3) {
    if (typeof value.drawerAuditDeliveryEnabled !== 'boolean') invalid()
    drawerAudits = channel(saved.drawerAudits)
  }
  const channels = [tableEvents, closingReports, lifecycleReports, ...(drawerAudits ? [drawerAudits] : [])]
  const pending = channels.some(item => item.pendingCount > 0) || saved.replayPendingCount > 0
  const history = channels.some(item => item.deliveredCount > 0) || saved.replayCompletedCount > 0
  const state = pending ? 'Pending' : history ? 'Current' : 'NoHistory'
  const timestamps = [...channels.map(item => item.lastConfirmedAt), saved.replayLastConfirmedAt]
    .filter((stamp): stamp is string => stamp !== null)
  const latest = timestamps.reduce<string | null>((previous, stamp) => previous === null || deliveryTimeOrder(stamp) > deliveryTimeOrder(previous) ? stamp : previous, null)
  if (saved.state !== state || ((latest === null) !== (saved.lastConfirmedAt === null)) ||
    (latest !== null && deliveryTimeOrder(latest) !== deliveryTimeOrder(saved.lastConfirmedAt as string))) invalid()
  const snapshot: DeliverySnapshot = { branchId, asOf: saved.asOf, state, lastConfirmedAt: saved.lastConfirmedAt,
    tableEvents, closingReports, lifecycleReports, replayPendingCount: saved.replayPendingCount, replayCompletedCount: saved.replayCompletedCount,
    replayLastConfirmedAt: saved.replayLastConfirmedAt, replayOldestPendingAt: saved.replayOldestPendingAt }
  const configuration = { tableDeliveryEnabled: value.tableDeliveryEnabled, reportDeliveryEnabled: value.reportDeliveryEnabled,
    lifecycleDeliveryEnabled: value.lifecycleDeliveryEnabled }
  if (value.schemaVersion === 3) return { schemaVersion: 3, snapshot: { ...snapshot, drawerAudits: drawerAudits! },
    ...configuration, drawerAuditDeliveryEnabled: value.drawerAuditDeliveryEnabled as boolean }
  return { schemaVersion: 2, snapshot, ...configuration }
}

import { isUtcTimestamp } from './printAttentionContracts.ts'
import { isTransferNoticeIdentifier } from './transferNoticeContracts.ts'

export interface SoldOutAdjustment {
  readonly operationId: string
  readonly sellableItemId: string
  readonly expectedSoldOut: boolean
  readonly soldOut: boolean
}

export type SoldOutAdjustmentOutcome = 'Applied' | 'Replayed' | 'Conflict' | 'ItemNotFound' | 'Rejected' | 'Unknown'

export function soldOutAdjustmentOutcome(status: number, value: unknown): SoldOutAdjustmentOutcome {
  if ([400, 401, 403, 413, 415].includes(status)) return 'Rejected'
  if (!record(value) || value.schemaVersion !== 1) return 'Unknown'
  const outcome = value.outcome
  if (status === 200 && (outcome === 'Applied' || outcome === 'Replayed')) return outcome
  if (status === 409 && outcome === 'Conflict') return outcome
  if (status === 404 && outcome === 'ItemNotFound') return outcome
  return 'Unknown'
}

export interface SoldOutItem {
  readonly sellableItemId: string
  readonly displayName: string | null
  readonly stationId: string | null
  readonly changedByEmployeeId: string
  readonly changedAt: string
}

export interface SoldOutPage {
  readonly totalCount: number
  readonly nextOffset: number | null
  readonly items: readonly SoldOutItem[]
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function item(value: unknown): value is SoldOutItem {
  return record(value) && isTransferNoticeIdentifier(value.sellableItemId)
    && (value.displayName === null || typeof value.displayName === 'string')
    && (value.stationId === null || isTransferNoticeIdentifier(value.stationId))
    && isTransferNoticeIdentifier(value.changedByEmployeeId) && isUtcTimestamp(value.changedAt)
}

export function parseSoldOutPage(value: unknown, offset: number): SoldOutPage | null {
  if (!Number.isSafeInteger(offset) || offset < 0 || !record(value) || value.schemaVersion !== 1 || typeof value.totalCount !== 'number' || !Number.isSafeInteger(value.totalCount)
    || value.totalCount < 0 || !Array.isArray(value.items) || value.items.length > 25 || !value.items.every(item)) return null
  const next = offset + value.items.length
  const nextOffset = next < value.totalCount ? next : null
  if (value.items.length !== Math.min(25, Math.max(0, value.totalCount - offset))
    || value.nextOffset !== nextOffset
    || new Set(value.items.map(row => row.sellableItemId)).size !== value.items.length) return null
  return Object.freeze({ totalCount: value.totalCount, nextOffset, items: Object.freeze(value.items.map(row => Object.freeze({
    sellableItemId: row.sellableItemId, displayName: row.displayName, stationId: row.stationId,
    changedByEmployeeId: row.changedByEmployeeId, changedAt: row.changedAt,
  }))) })
}

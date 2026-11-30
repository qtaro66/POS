import { isCashHistoryId } from './cashHistoryContracts.ts'
import { isUtcTimestamp } from './printAttentionContracts.ts'

export type ManualDrawerBlocker = 'StoreNotOpen' | 'ShiftNotOpen' | 'CashierPrinterMissing' | 'PrinterUnsupported' | 'DrawerUnsupported' | 'PulseInvalid'
export interface ManualDrawerReadiness {
  schemaVersion: 1; branchId: string; asOf: string
  storeSessionId: string | null; shiftId: string | null; storeOpen: boolean; shiftOpen: boolean
  cashierPrinterId: string | null; drawerSupported: boolean; pulseConfigured: boolean; configurationReady: boolean
  blockers: ManualDrawerBlocker[]; commandAvailable: false; availabilityReason: 'CommandNotImplemented'; hardwareStatus: 'Unknown'
}
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const nullableId = (v: unknown): v is string | null => v === null || isCashHistoryId(v)
function invalid(): never { throw new Error('Invalid manual drawer readiness.') }
export function parseManualDrawerReadiness(value: unknown, branchId: string): ManualDrawerReadiness {
  if (!isCashHistoryId(branchId) || !object(value) || value.schemaVersion !== 1 || value.branchId !== branchId || !isUtcTimestamp(value.asOf) ||
    !nullableId(value.storeSessionId) || !nullableId(value.shiftId) || !nullableId(value.cashierPrinterId) ||
    !['storeOpen', 'shiftOpen', 'drawerSupported', 'pulseConfigured', 'configurationReady'].every(key => typeof value[key] === 'boolean') ||
    value.commandAvailable !== false || value.availabilityReason !== 'CommandNotImplemented' || value.hardwareStatus !== 'Unknown' ||
    !Array.isArray(value.blockers) || value.blockers.length > 6) invalid()
  if (value.storeOpen && value.storeSessionId === null || value.shiftOpen && (!value.storeOpen || value.shiftId === null) ||
    !value.shiftOpen && value.shiftId !== null || value.pulseConfigured && !value.drawerSupported) invalid()
  const expected: ManualDrawerBlocker[] = []
  if (!value.storeOpen) expected.push('StoreNotOpen')
  if (!value.shiftOpen) expected.push('ShiftNotOpen')
  if (value.cashierPrinterId === null) {
    if (value.drawerSupported || value.pulseConfigured) invalid()
    expected.push('CashierPrinterMissing')
  } else {
    if (value.blockers.includes('PrinterUnsupported')) expected.push('PrinterUnsupported')
    if (!value.drawerSupported) expected.push('DrawerUnsupported')
    else if (!value.pulseConfigured) expected.push('PulseInvalid')
  }
  if (JSON.stringify(value.blockers) !== JSON.stringify(expected) || value.configurationReady !== (expected.length === 0)) invalid()
  return { schemaVersion: 1, branchId, asOf: value.asOf, storeSessionId: value.storeSessionId, shiftId: value.shiftId,
    storeOpen: value.storeOpen as boolean, shiftOpen: value.shiftOpen as boolean, cashierPrinterId: value.cashierPrinterId,
    drawerSupported: value.drawerSupported as boolean, pulseConfigured: value.pulseConfigured as boolean, configurationReady: value.configurationReady as boolean,
    blockers: expected, commandAvailable: false, availabilityReason: 'CommandNotImplemented', hardwareStatus: 'Unknown' }
}

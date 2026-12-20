export type FloorPlanStatus = 'Available' | 'Ordering' | 'PaymentPending' | 'PaymentInProgress' | 'PartiallyPaid'
export interface FloorPlanTable { readonly tableId: string; readonly displayName: string; readonly zone: string | null; readonly status: FloorPlanStatus; readonly tableSessionId: string | null; readonly tableVersion: number | null }
export interface FloorPlan { readonly schemaVersion: 1; readonly masterDataVersion: string; readonly tables: readonly FloorPlanTable[] }
export const floorPlanLabels: Record<FloorPlanStatus, string> = { Available: 'โต๊ะว่าง', Ordering: 'กำลังสั่ง', PaymentPending: 'รอชำระ', PaymentInProgress: 'กำลังชำระ', PartiallyPaid: 'ชำระบางส่วน' }
export const floorPlanStatuses = Object.freeze(Object.keys(floorPlanLabels) as FloorPlanStatus[])
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const exact = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k))
const text = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 128 && v === v.trim() && !Array.from(v).some(c => { const n = c.charCodeAt(0); return n < 32 || n >= 127 && n <= 159 })
function requireValue(v: unknown): asserts v { if (!v) throw new Error('Invalid Branch floor plan.') }
export function parseFloorPlan(v: unknown): FloorPlan {
  requireValue(object(v) && exact(v, ['schemaVersion', 'masterDataVersion', 'tables']) && v.schemaVersion === 1 && text(v.masterDataVersion) && Array.isArray(v.tables))
  const ids = new Set<string>(), sessions = new Set<string>()
  const tables = v.tables.map(raw => {
    requireValue(object(raw) && exact(raw, ['tableId', 'displayName', 'zone', 'status', 'tableSessionId', 'tableVersion']) && text(raw.tableId) && text(raw.displayName) && (raw.zone === null || text(raw.zone)) && typeof raw.status === 'string' && floorPlanStatuses.includes(raw.status as FloorPlanStatus) && !ids.has(raw.tableId))
    if (raw.status === 'Available') requireValue(raw.tableSessionId === null && raw.tableVersion === null)
    else { requireValue(text(raw.tableSessionId) && !sessions.has(raw.tableSessionId) && typeof raw.tableVersion === 'number' && Number.isSafeInteger(raw.tableVersion) && raw.tableVersion >= 1); sessions.add(raw.tableSessionId) }
    ids.add(raw.tableId)
    return Object.freeze({ tableId: raw.tableId, displayName: raw.displayName, zone: raw.zone as string | null, status: raw.status as FloorPlanStatus, tableSessionId: raw.tableSessionId as string | null, tableVersion: raw.tableVersion as number | null })
  })
  return Object.freeze({ schemaVersion: 1, masterDataVersion: v.masterDataVersion, tables: Object.freeze(tables) })
}

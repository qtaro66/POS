import { createContext } from 'react'
import type { InspectOrderLine } from './useHistoryNavigation.ts'

export const billSources = {
  transfer: ['การย้าย', 'หลักฐานการย้าย'],
  order: ['ออร์เดอร์เดิม', 'ออร์เดอร์เดิม'],
  discount: ['ส่วนลด', 'หลักฐานส่วนลด'],
  price: ['การเปลี่ยนราคา', 'หลักฐานการเปลี่ยนราคา'],
  cancellation: ['การยกเลิก', 'หลักฐานการยกเลิก'],
} as const
export type BillSource = keyof typeof billSources
export type BillTarget = { lineId: string; source: BillSource; origin: HTMLButtonElement }
type Evidence = { id: string; button: HTMLButtonElement; source: BillSource; requestId?: string }

// The existing source buttons define which links are valid. Notify only
// their recorded line when a panel loads, pages, filters or unmounts.
export function createLineEvidence() {
  let snapshot: readonly Evidence[] = []
  const listeners = new Set<() => void>()
  function publish(next: Evidence[]) {
    snapshot = next
    listeners.forEach(notify => notify())
  }
  return {
    register(entry: Evidence) {
      publish([...snapshot, entry])
      return () => publish(snapshot.filter(value => value !== entry))
    },
    subscribe(notify: () => void) {
      listeners.add(notify)
      return () => { listeners.delete(notify) }
    },
    read: () => snapshot,
  }
}
export type LineEvidence = ReturnType<typeof createLineEvidence>

type Links = {
  captured?: ReadonlyMap<string, LineEvidence>
  target?: BillTarget
  select: (target?: BillTarget) => void
  inspectOrder?: InspectOrderLine
}

export const HistoryBillContext = createContext<Links | null>(null)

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
type Links = {
  captured?: ReadonlySet<string>
  target?: BillTarget
  select: (target?: BillTarget) => void
  inspectOrder?: InspectOrderLine
}

export const HistoryBillContext = createContext<Links | null>(null)

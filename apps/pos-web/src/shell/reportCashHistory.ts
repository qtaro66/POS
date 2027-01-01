import { createContext } from 'react'
import type { CashHistoryPage, CashHistoryQuery } from '../api/cashHistoryContracts.ts'

export type ReportCashTarget = Readonly<{
  branchId: string
  reportRequestId: string
  businessDate: string
  storeSessionId: string
  shiftId?: string
}>

// Both the report browser and the store timeline can display the same frozen report.
export const ReportCashNavigation = createContext<{
  branchId: string
  open: (target: ReportCashTarget) => void
} | undefined>(undefined)

export function reportCashQuery(target: ReportCashTarget): CashHistoryQuery {
  const { businessDate, storeSessionId, shiftId } = target
  return { limit: 20, businessDate, storeSessionId, ...(shiftId ? { shiftId } : {}) }
}

export function matchesReportPage(page: CashHistoryPage, target: ReportCashTarget) {
  const { branchId, businessDate, storeSessionId, shiftId } = target
  return page.branchId === branchId && page.businessDate === businessDate &&
    page.criteria?.businessDate === businessDate && page.criteria.storeSessionId === storeSessionId &&
    page.criteria.shiftId === shiftId && page.items.every(item => item.businessDate === businessDate &&
      item.storeSessionId === storeSessionId && (!shiftId || item.shiftId === shiftId))
}

import { createContext } from 'react'
import type { CashHistoryShiftEntry } from '../api/cashHistoryContextContracts.ts'
import type { ClosingReportDetail } from '../api/closingReportWorkspaceContracts.ts'
import type { OrderingReadClient } from '../ordering/readController.ts'
import type { CashHistoryPage, CashHistoryQuery } from '../api/cashHistoryContracts.ts'

export type ReportCashTarget = Readonly<{
  branchId: string
  reportRequestId: string
  original: Pick<ClosingReportDetail, 'snapshot' | 'lifecycle'>
  businessDate: string
  storeSessionId: string
  shiftId?: string
}>

export type HistoryReportSource = ReportCashTarget | Readonly<{
  branchId: string
  businessDate: string
  storeSessionId: string
  shiftId: string
  entry: CashHistoryShiftEntry
}>

export const HistoryReportReader = createContext<OrderingReadClient['closingReportDetail']>(undefined)

// Both contexts use validated UTC timestamps with up to seven fractional digits.
const instant = (value: string) => value.replace(/\+00:00$/, 'Z').replace(/(?:\.(\d{1,7}))?Z$/,
  (_, fraction: string | undefined) => '.' + (fraction ?? '').padEnd(7, '0') + 'Z')

export function matchesHistoryReport(detail: ClosingReportDetail, source: HistoryReportSource) {
  const { snapshot, report } = detail
  if (detail.branchId !== source.branchId || snapshot.branchId !== source.branchId ||
    snapshot.businessDate !== source.businessDate || snapshot.storeSessionId !== source.storeSessionId ||
    (['reportId', 'requestId', 'operation', 'businessDate', 'storeSessionId', 'shiftId'] as const)
      .some(key => report[key] !== snapshot[key])) return false
  if ('original' in source) {
    // Compare the canonical saved records only. Delivery metadata is live.
    return snapshot.requestId === source.reportRequestId &&
      JSON.stringify(snapshot) === JSON.stringify(source.original.snapshot) &&
      JSON.stringify(detail.lifecycle ?? null) === JSON.stringify(source.original.lifecycle ?? null)
  }
  const { entry } = source
  const { closing } = snapshot
  return !!entry.closing && entry.requestId === snapshot.requestId && entry.action === snapshot.operation &&
    source.shiftId === snapshot.shiftId && closing.closesStore === entry.closing.closesStore &&
    closing.expectedCashAmount === entry.closing.expectedCashAmount && closing.actualCashAmount === entry.closing.actualCashAmount &&
    closing.cashDifference === entry.closing.cashDifference && closing.context.employeeId === entry.employeeId &&
    closing.context.deviceId === entry.deviceId && closing.context.branchLocalDate === entry.branchLocalDate &&
    instant(closing.context.occurredAt) === instant(entry.occurredAt)
}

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

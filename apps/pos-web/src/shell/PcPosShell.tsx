import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { CancelBillReceipt } from '../api/cancelBillContracts.ts'
import type { CashHistoryTarget } from '../ordering/cashCompletion.ts'
import { strings as s } from '../ordering/strings.ts'
import type { ReportInvestigationRequest, ReportInvestigationTarget } from './reportInvestigation.ts'
import { ReportCashNavigation, type ReportCashTarget } from './reportCashHistory.ts'
import './PcPosShell.css'

const pages = [
  { id: 'home', label: 'หน้าหลัก', icon: '⌂' },
  { id: 'tables', label: 'โต๊ะ', icon: '▦' },
  { id: 'history', label: 'ประวัติธุรกรรม', icon: '▤' },
  { id: 'store', label: 'ร้านและกะ', icon: '◷' },
  { id: 'reports', label: 'รายงานปิด', icon: '▤' },
  { id: 'system', label: 'สถานะระบบ', icon: '⚙' },
] as const
type HistoryTarget = CashHistoryTarget | CancelBillReceipt | ReportCashTarget
type OpenReceipt = (target: HistoryTarget) => void
type PageId = typeof pages[number]['id']
export type SystemFocusTarget = 'print-attention-title' | 'cloud-outbox-title'

export function PcPosShell({ branchLabel, preview, onLock, children, sidebarStatus, systemPage, homePage, storePage, reportsPage, reportScopeKey, historyPage, historyBranchId, operator, leaveTables }: {
  branchLabel: string; preview: boolean; onLock: () => void; children: ReactNode | ((openReceipt: OpenReceipt) => ReactNode); sidebarStatus?: ReactNode; systemPage?: ReactNode | ((openReports: (target: ReportInvestigationTarget) => void, openReceipt: OpenReceipt) => ReactNode); storePage?: ReactNode
  homePage?: (openTables: () => void, openSystem: (target?: SystemFocusTarget) => void, openStore: () => void) => ReactNode
  reportsPage?: (request: ReportInvestigationRequest) => ReactNode
  historyPage?: ReactNode | ((target?: HistoryTarget) => ReactNode)
  reportScopeKey?: string
  historyBranchId?: string
  operator?: ReactNode
  leaveTables?: (destination: string, proceed: () => void) => void
}) {
  const [navigation, setNavigation] = useState<{ page: PageId; revision: number; target?: string; receipt?: HistoryTarget; owner?: string }>({ page: 'tables', revision: 0 })
  const page = navigation.page
  const [reportRequest, setReportRequest] = useState<ReportInvestigationRequest & { owner?: string }>({ target: 'all', revision: 0, owner: reportScopeKey })
  const activeReportRequest: ReportInvestigationRequest = reportRequest.owner === reportScopeKey
    ? { target: reportRequest.target, revision: reportRequest.revision } : { target: 'all', revision: 0 }
  const main = useRef<HTMLElement>(null)
  useEffect(() => {
    if (navigation.revision > 0) {
      const target = navigation.target && main.current?.querySelector<HTMLElement>('#' + navigation.target)
      if (target) target.focus()
      else main.current?.focus()
    }
  }, [navigation])
  const selected = pages.find(value => value.id === page)!
  function navigate(next: PageId, target?: SystemFocusTarget, receipt?: HistoryTarget) {
    if (next === 'reports') { openReports('all'); return }
    if (page === next) return
    setNavigation(previous => ({ page: next, revision: previous.revision + 1, target, receipt, owner: reportScopeKey }))
  }
  function openReceipt(receipt: HistoryTarget) {
    const proceed = () => navigate('history', undefined, receipt)
    if (page === 'tables' && leaveTables) leaveTables('ประวัติธุรกรรม', proceed)
    else proceed()
  }
  function openReports(target: ReportInvestigationTarget) {
    setReportRequest(previous => ({ target, revision: previous.revision + 1, owner: reportScopeKey }))
    setNavigation(previous => ({ page: 'reports', revision: previous.revision + 1, target: 'closing-report-workspace-title' }))
  }
  return <div className="pos-shell">
    <header className="pos-topbar"><div><span className="brand-mark" aria-hidden="true">▣</span><strong>{branchLabel}</strong><span className="topbar-divider" /><span>PC POS</span>{operator}</div>
      <button className="lock-button" onClick={onLock}>{s.lock}</button></header>
    {preview && <div className="preview-banner" role="note">{s.preview}</div>}
    <div className="pos-layout">
      <aside className="pos-sidebar"><h1>{s.appTitle}</h1><nav aria-label="เมนูหลัก">
        {pages.map(value => <button key={value.id} type="button" aria-current={page === value.id ? 'page' : undefined}
          onClick={() => {
            if (page === 'tables' && value.id !== page && leaveTables) leaveTables(value.label, () => navigate(value.id))
            else navigate(value.id)
          }}>
          <span aria-hidden="true">{value.icon}</span>{value.label}</button>)}
      </nav>{sidebarStatus ?? <p>ข้อมูลจากบริการสาขา<br />ตามเวลาที่อ่านล่าสุด</p>}</aside>
      <main className="ordering-main" ref={main} tabIndex={-1} aria-label={selected.label}>
        <ReportCashNavigation.Provider value={!preview && historyBranchId && typeof historyPage === 'function'
          ? { branchId: historyBranchId, open: openReceipt } : undefined}>
        {page === 'tables' ? (typeof children === 'function' ? children(openReceipt) : children)
          : page === 'history' && historyPage ? (typeof historyPage === 'function' ? historyPage(navigation.owner === reportScopeKey ? navigation.receipt : undefined) : historyPage)
          : page === 'home' && homePage ? homePage(() => navigate('tables'), target => navigate('system', target), () => navigate('store')) : page === 'system' && systemPage ? (typeof systemPage === 'function' ? systemPage(openReports, openReceipt) : systemPage) : page === 'store' && storePage ? storePage : page === 'reports' && reportsPage ? reportsPage(activeReportRequest) : <section className="shell-unavailable panel" aria-labelledby="shell-page-title">
          <p className="eyebrow">PC POS / {selected.label}</p><h2 id="shell-page-title">{selected.label}</h2>
          <p role="status">หน้านี้ยังไม่เชื่อมต่อข้อมูลและคำสั่ง จึงยังไม่พร้อมใช้งาน</p>
          <p>เลือกโต๊ะจากเมนูหลักเพื่อกลับไปยังงานเดิม</p>
        </section>}
        </ReportCashNavigation.Provider>
      </main>
    </div>
  </div>
}

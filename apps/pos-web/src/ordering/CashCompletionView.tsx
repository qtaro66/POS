import { useSyncExternalStore } from 'react'
import type { CashHistoryTarget, createCashCompletion } from './cashCompletion.ts'
import './CashCompletion.css'

const money = new Intl.NumberFormat('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const failure = { failed: 'พิมพ์ใบเสร็จไม่สำเร็จ', unknown: 'ยังยืนยันผลพิมพ์ใบเสร็จไม่ได้' }

export function CashCompletionView({ source, system = false, openReceipt }: {
  source: ReturnType<typeof createCashCompletion>; system?: boolean; openReceipt?: (target: CashHistoryTarget) => void
}) {
  const historyLink = (target: CashHistoryTarget) => openReceipt &&
    <button type="button" aria-label={'ดูประวัติใบเสร็จ ' + target.receipt} onClick={() => openReceipt(target)}>ดูประวัติใบเสร็จ</button>
  const { latest, issues, confirmedReceipt } = useSyncExternalStore(source.subscribe, source.getSnapshot)
  const sale = latest?.sale
  const visibleIssues = issues.filter(issue => system || (issue.status === 'unknown' && source.canCheckReceipt) || !latest?.showingChange || issue.receipt !== sale?.receiptNumber)
  const problem = latest?.print === 'failed' || latest?.print === 'unknown' ? failure[latest.print] : undefined
  return <>
    {!system && latest && sale && <>
      {latest.showingChange && <aside className="cash-change" role="status" aria-label="เงินทอนจากการรับเงินสด" aria-atomic="true">
        <span>{latest.tableId ? 'โต๊ะ ' + latest.tableId : 'กู้ผลรับเงินสด'} · เงินทอน</span>
        <strong>{money.format(sale.changeAmount)} บาท</strong>
        <span>ใบเสร็จ {sale.receiptNumber}</span>
        {problem && <b>{problem}</b>}
      </aside>}
      <section className="cash-completed" aria-label="ผลรับเงินสดล่าสุด">
        <div className="cash-receipt-summary">
          <strong>ใบเสร็จทดสอบ {sale.receiptNumber}</strong>
          <span>รับเงิน {money.format(sale.tenderedAmount)} บาท · ชำระ {money.format(sale.appliedAmount)} บาท</span>
        </div>
        {historyLink(latest.target)}
        {source.canSimulate && latest.print === 'ready' && <div className="cash-simulation-actions">
          <button type="button" onClick={() => { void source.simulate(sale.receiptNumber, false) }}>จำลองพิมพ์สำเร็จ</button>
          <button type="button" onClick={() => { void source.simulate(sale.receiptNumber, true) }}>จำลองพิมพ์ล้มเหลว</button>
        </div>}
        {latest.print === 'busy' && <span role="status">กำลังตรวจผลจำลองพิมพ์</span>}
        {latest.print === 'simulated' && <pre role="status">{latest.text}</pre>}
        {latest.print === 'failed' && <span>จำลองพิมพ์ล้มเหลว · บิลปิดแล้ว</span>}
      </section>
    </>}
    {confirmedReceipt && <p className="cash-read-confirmation" role="status">สาขาบันทึกผลจำลองสำเร็จ · ใบเสร็จ {confirmedReceipt}</p>}
    {visibleIssues.length > 0 && <section className="cash-print-issues" aria-label="ใบเสร็จที่ต้องตรวจสอบ">
      {visibleIssues.map(issue => <div className="cash-print-issue" key={issue.requestId}>
        <p role="alert"><strong>{failure[issue.status]}</strong> · ใบเสร็จ {issue.receipt} · บิลปิดแล้ว</p>
        {(system || issue.requestId !== latest?.target.requestId) && historyLink(issue)}
        {issue.status === 'unknown' && source.canCheckReceipt && <>
          <button type="button" disabled={issue.lookup === 'checking'} aria-label={'ตรวจผลจำลองใบเสร็จ ' + issue.receipt}
            onClick={() => { void source.checkReceipt(issue.requestId) }}>ตรวจผลจำลองใบเสร็จ</button>
          {issue.lookup && <span role="status">{issue.lookup === 'checking' ? 'กำลังตรวจผลจำลอง'
            : issue.lookup === 'missing' ? 'ยังไม่มีผลจำลองที่บันทึกไว้' : 'ยังอ่านผลจำลองที่ตรงกับใบเสร็จนี้ไม่ได้'}</span>}
        </>}
      </div>)}
    </section>}
  </>
}

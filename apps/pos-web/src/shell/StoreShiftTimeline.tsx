import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { QueryResult } from '../api/orderingClient.ts'
import { matchesShiftClosing, type TimelineReportSource } from './shiftClosingEvidence.ts'
import { systemRead } from './systemReadDeadline.ts'
import type { StoreCashSummary, StoreCashTotals, StoreLifecycleState, StoreShiftEntry, StoreWorkspace, StoreTableTotals } from '../api/storeLifecycleContracts.ts'
import type { OrderingReadClient } from '../ordering/readController.ts'

type Port = Pick<OrderingReadClient, 'storeLifecycleWorkspace' | 'storeShiftClosing'>
const dateTime = new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Bangkok' })
const money = (value: number) => value.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
function duration(start: string, end: string) {
  const minutes = Math.floor(Math.max(0, Date.parse(end) - Date.parse(start)) / 60000)
  return Math.floor(minutes / 60) + ' ชม. ' + minutes % 60 + ' นาที'
}
function Timestamp({ value }: { value: string }) { return <time dateTime={value}>{dateTime.format(new Date(value))}</time> }

function TableTotals({ value, frozen = false }: { value: StoreTableTotals; frozen?: boolean }) {
  return <section aria-label={frozen ? 'โต๊ะ ณ เวลาปิด' : 'สถานะโต๊ะล่าสุด'}>
    <h3>{frozen ? 'โต๊ะที่ยังเปิด ณ เวลาปิด' : 'สถานะโต๊ะของสาขา'}</h3>
    <dl className="store-attribution">
      <div><dt>โต๊ะที่ยังไม่ปิด</dt><dd>{value.openTableCount} โต๊ะ</dd></div>
      <div><dt>โต๊ะรอชำระ รวมชำระบางส่วน</dt><dd>{value.awaitingPaymentTableCount} โต๊ะ</dd></div>
      <div><dt>โต๊ะชำระบางส่วน</dt><dd>{value.partiallyPaidTableCount} โต๊ะ</dd></div>
    </dl>
  </section>
}

function CashTotals({ totals, label }: { totals: StoreCashTotals; label: string }) {
  const financials = totals.financials
  return <section aria-label={label}><h4>{label}</h4><dl className="store-attribution">
    <div><dt>ใบเสร็จขายเงินสด</dt><dd>{totals.receiptCount} ใบ</dd></div>
    <div><dt>เงินสดรับจากการขาย</dt><dd>{money(totals.appliedCashAmount)} บาท</dd></div>
  </dl>{financials ? <details><summary>รายละเอียดบิลเงินสด</summary><dl className="store-attribution">
    <div><dt>ยอดสินค้าก่อนส่วนลด</dt><dd>{money(financials.itemGrossAmount)} บาท</dd></div>
    <div><dt>ส่วนลดรายการ</dt><dd>{money(financials.lineDiscountAmount)} บาท</dd></div>
    <div><dt>ส่วนลดท้ายบิล</dt><dd>{money(financials.billDiscountAmount)} บาท</dd></div>
    <div><dt>ค่าบริการ</dt><dd>{money(financials.serviceChargeAmount)} บาท</dd></div>
    <div><dt>ยอดก่อนปัดเศษ</dt><dd>{money(financials.totalBeforeRounding)} บาท</dd></div>
    <div><dt>ผลต่างปัดเศษ</dt><dd>{money(financials.roundingAdjustment)} บาท</dd></div>
    <div><dt>ยอดชำระ</dt><dd>{money(financials.amountDue)} บาท</dd></div>
    <div><dt>VAT รวมในราคา</dt><dd>{money(financials.vatInclusiveAmount)} บาท</dd></div>
    <div><dt>ยอดก่อน VAT</dt><dd>{money(financials.amountBeforeVat)} บาท</dd></div>
  </dl></details> : totals.receiptCount > 0 && <p>ยังไม่มีรายละเอียดภาษีและส่วนลดที่บันทึกไว้ครบ</p>}</section>
}
function CashSummary({ value, frozen = false, contextLabel }: { value: StoreCashSummary; frozen?: boolean; contextLabel?: string }) {
  return <section aria-label={frozen ? 'สรุปเงินสดที่บันทึก ณ เวลาปิด' : 'สรุปเงินสดที่บันทึกล่าสุด'}>
    <h3>{frozen ? 'ยอดขายเงินสด ณ เวลาปิด' : 'ยอดขายเงินสดที่บันทึก'}</h3>
    {contextLabel && <p>{contextLabel}</p>}
    {value.shift && <CashTotals totals={value.shift} label={frozen ? 'เงินสดของกะที่ปิด' : 'เงินสดของกะปัจจุบัน'} />}
    <CashTotals totals={value.store} label={frozen ? 'เงินสดสะสมรอบร้าน ณ เวลาปิด' : 'เงินสดสะสมรอบร้าน'} />
  </section>
}

type TimelineProps = {
  port: Port
  sourceState: StoreLifecycleState | null
  onOpenReport?: (source: TimelineReportSource, trigger: HTMLButtonElement) => void
  onLock?: () => void
}

function useTimelineRead<T>(read: ((signal: AbortSignal) => Promise<QueryResult<T>>) | undefined, source?: StoreLifecycleState | null) {
  const [revision, setRevision] = useState(0)
  const request = useMemo(() => ({ read, source, revision }), [read, source, revision])
  const [snapshot, setSnapshot] = useState<{ request: typeof request; value: T | null } | null>(null)
  useEffect(() => {
    const load = request.read
    if (!load) return
    const abort = new AbortController()
    let active = true
    void systemRead(abort, () => load(abort.signal)).then(result => {
      if (active) setSnapshot({ request, value: result.kind === 'ok' ? result.value : null })
    }).catch(() => { if (active) setSnapshot({ request, value: null }) })
    return () => { active = false; abort.abort() }
  }, [request])

  return {
    value: snapshot?.request === request ? snapshot.value : undefined,
    refresh: () => setRevision(previous => previous + 1),
  }
}

export function StoreShiftTimeline({ port, sourceState, onOpenReport, onLock }: TimelineProps) {
  const { value: workspace, refresh } = useTimelineRead(port.storeLifecycleWorkspace, sourceState)
  if (!port.storeLifecycleWorkspace) return null
  const loading = workspace === undefined
  return <section className="panel store-timeline" aria-labelledby="store-timeline-title" aria-busy={loading}>
    <header><h3 id="store-timeline-title" tabIndex={-1}>กะในวันธุรกิจ</h3><button className="refresh-button" onClick={refresh} disabled={loading}>อ่านประวัติกะอีกครั้ง</button></header>
    {loading && <p role="status">กำลังอ่านประวัติกะ</p>}
    {workspace === null && <p role="alert">ยังอ่านประวัติกะไม่ได้</p>}
    {workspace && <TimelineEntries key={port.storeShiftClosing ? 'inspect' : 'list'} workspace={workspace} readClosing={port.storeShiftClosing} onOpenReport={onOpenReport} onLock={onLock} />}
  </section>
}

function TimelineEntries({ workspace, readClosing, onOpenReport, onLock }: Pick<TimelineProps, 'onLock' | 'onOpenReport'> & {
  workspace: StoreWorkspace
  readClosing: Port['storeShiftClosing']
}) {
  const [viewing, setViewing] = useState<{ shift: StoreShiftEntry; origin: HTMLButtonElement } | null>(null)
  const currentStore = workspace.stores.find(store => store.storeSessionId === workspace.current?.storeSessionId)
  const currentShift = currentStore?.shifts.find(shift => shift.shiftId === workspace.current?.activeShiftId)
  const count = workspace.stores.reduce((sum, store) => sum + store.shifts.length, 0)
  return <>
    <p>Business Date {workspace.businessDate} · จำนวนกะ {count} กะ</p>
    <p>ข้อมูล ณ <Timestamp value={workspace.asOf} /></p>
    {workspace.tables && <TableTotals value={workspace.tables} />}
    {currentStore && <dl className="store-attribution"><div><dt>ผู้เปิดร้าน</dt><dd>{currentStore.opened.employeeId}</dd></div>
      <div><dt>เวลาเปิดร้าน</dt><dd><Timestamp value={currentStore.opened.occurredAt} /></dd></div></dl>}
    {currentShift && <dl className="store-attribution"><div><dt>ผู้เปิดกะปัจจุบัน</dt><dd>{currentShift.opened.employeeId}</dd></div>
      <div><dt>เวลาเปิดกะปัจจุบัน</dt><dd><Timestamp value={currentShift.opened.occurredAt} /></dd></div>
      <div><dt>ระยะเวลากะ ณ เวลาที่อ่าน</dt><dd>{duration(currentShift.opened.occurredAt, workspace.asOf)}</dd></div></dl>}
    {workspace.current && !workspace.current.isClosed && (workspace.cashSummary ?
      <CashSummary value={workspace.cashSummary} contextLabel={'รอบร้าน ' + workspace.current.storeSessionId + ' · Business Date ' + workspace.current.businessDate} /> : <p>ยังไม่มีสรุปเงินสดสำหรับรอบร้านนี้</p>)}
    {count === 0 && <p>ยังไม่มีกะในวันธุรกิจนี้</p>}
    <ol className="store-shift-list">{workspace.stores.flatMap(store => store.shifts.map(shift =>
      <li key={store.storeSessionId + ':' + shift.shiftId}>
        <h4>กะ {shift.shiftId}</h4>
        <p>{shift.closing ? 'ปิดกะแล้ว' : 'กะเปิดอยู่'} · ผู้เปิด {shift.opened.employeeId}</p>
        <p>เปิด <Timestamp value={shift.opened.occurredAt} /> · ระยะเวลา {duration(shift.opened.occurredAt, shift.closing?.context.occurredAt ?? workspace.asOf)}</p>
        {shift.closing && <><p>ผู้ปิด {shift.closing.context.employeeId} · ปิด <Timestamp value={shift.closing.context.occurredAt} /></p>
          {readClosing && <button className="refresh-button" onClick={event => setViewing({ shift, origin: event.currentTarget })}>ดูผลปิดกะ</button>}
          {onOpenReport && <button className="refresh-button" onClick={event => onOpenReport({ branchId: workspace.branchId, store, shift }, event.currentTarget)}>ดูการส่งรายงานของกะนี้</button>}</>}
      </li>
    ))}</ol>
    {viewing && readClosing && <ClosingDialog shift={viewing.shift} readClosing={readClosing} onLock={onLock}
      onDismiss={() => { setViewing(null); viewing.origin.focus() }} />}
  </>
}

function ClosingDialog({ shift, readClosing, onLock, onDismiss }: Pick<TimelineProps, 'onLock'> & {
  shift: StoreShiftEntry
  readClosing: NonNullable<Port['storeShiftClosing']>
  onDismiss: () => void
}) {
  const closingDialog = useRef<HTMLDialogElement>(null)
  const read = useCallback((signal: AbortSignal) => readClosing(shift.storeSessionId, shift.shiftId, signal), [readClosing, shift])
  const { value: selectedClosing, refresh } = useTimelineRead(read)
  useEffect(() => {
    if (closingDialog.current && !closingDialog.current.open) closingDialog.current.showModal()
  }, [])
  function close() {
    closingDialog.current?.close()
    onDismiss()
  }
  const loading = selectedClosing === undefined
  const conflict = !!selectedClosing && !matchesShiftClosing(shift, selectedClosing)
  const recorded = conflict ? null : selectedClosing?.closing
  return <dialog ref={closingDialog} className="store-dialog" aria-labelledby="recorded-closing-title" aria-busy={loading} onCancel={event => { event.preventDefault(); close() }}>
    <h2 id="recorded-closing-title">ผลปิดกะที่บันทึกไว้</h2>
    <button type="button" onClick={refresh}>อ่านผลปิดกะอีกครั้ง</button>
    {onLock && <button type="button" className="refresh-button" aria-label="ล็อกหน้าจอจากหน้าต่างผลปิดกะ" onClick={onLock}>ล็อกหน้าจอ</button>}
    {loading && <p role="status">กำลังอ่านผลปิดกะ</p>}
    {selectedClosing === null && <p role="alert">ยังอ่านผลปิดกะนี้ไม่ได้</p>}
    {conflict && <p role="alert">ผลปิดกะไม่ตรงกับประวัติกะ กรุณาอ่านผลปิดกะอีกครั้ง</p>}
    {recorded && <>
      {selectedClosing?.cashSummary?.tables ? <TableTotals value={selectedClosing.cashSummary.tables} frozen /> :
        <p>ยังไม่มีจำนวนโต๊ะที่บันทึก ณ เวลาปิด</p>}
      {selectedClosing?.cashSummary ? <CashSummary value={selectedClosing.cashSummary} frozen /> :
        <p>ผลปิดกะนี้ไม่มีสรุปยอดขายเงินสดที่บันทึกไว้</p>}
      <p>กะ {recorded.shiftId} · {recorded.closesStore ? 'ปิดร้าน' : 'ปิดกะระหว่างวัน'}</p>
      <dl className="store-attribution"><div><dt>ยอดที่ควรมี</dt><dd>{money(recorded.expectedCashAmount)} บาท</dd></div>
        <div><dt>ยอดนับจริง</dt><dd>{recorded.actualCashAmount === null ? 'ไม่ได้กระทบยอด (NotReconciled)' : money(recorded.actualCashAmount) + ' บาท'}</dd></div>
        <div><dt>ผลต่าง</dt><dd>{recorded.cashDifference === null ? 'ไม่ได้กระทบยอด' : money(recorded.cashDifference) + ' บาท'}</dd></div>
        <div><dt>ผู้ยืนยัน</dt><dd>{recorded.context.employeeId}</dd></div>
        <div><dt>เวลายืนยัน</dt><dd><Timestamp value={recorded.context.occurredAt} /></dd></div></dl>
    </>}
    <div className="store-dialog-actions"><button onClick={close}>ปิดผลปิดกะ</button></div>
  </dialog>
}

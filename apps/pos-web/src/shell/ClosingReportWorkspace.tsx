import { useContext, useEffect, useRef, useState, type FormEvent, type Ref } from 'react'
import { systemRead } from './systemReadDeadline.ts'
import type { OrderingReadClient } from '../ordering/readController.ts'
import type { ClosingLifecycleFilter, ClosingReportDelivery, ClosingReportDetail, ClosingReportFailure, ClosingReportFilter, ClosingReportItem, ClosingReportPage, ClosingReportQuery, ClosingReportState } from '../api/closingReportWorkspaceContracts.ts'
import type { StoreCashTotals } from '../api/storeLifecycleContracts.ts'
import { matchesTimelinePage, matchesTimelineReport, type TimelineReportSource } from './shiftClosingEvidence.ts'
import { appendHistoryRows } from './historyContinuation.ts'
import { useHistoryNavigation } from './useHistoryNavigation.ts'
import { isClosingReportId, validateClosingReportQuery } from '../api/closingReportWorkspaceContracts.ts'
import { HistoryReportReader, matchesHistoryReport, ReportCashNavigation, type HistoryReportSource } from './reportCashHistory.ts'
import './ClosingReportWorkspace.css'
import { ClosingReportLifecycleView } from './ClosingReportLifecycleView.tsx'
import { reportInvestigationQuery, type ReportInvestigationRequest } from './reportInvestigation.ts'

type Port = Pick<OrderingReadClient, 'closingReports' | 'closingReportDetail' | 'closingReportDelivery'>
export interface ClosingReportFocus {
  storeSessionId: string
  shiftId: string
  revision: number
  timeline?: TimelineReportSource
  returnToShift?: () => void
}
const states: Record<ClosingReportState, string> = { Queued: 'รอส่ง', InFlight: 'อยู่ระหว่างดำเนินการส่ง', RetryScheduled: 'รอลองส่งอีกครั้ง', LeaseExpired: 'รอกู้คืนการส่ง', Delivered: 'ส่วนกลางยืนยันแล้ว' }
const failures: Record<ClosingReportFailure, string> = { TransportUnavailable: 'ติดต่อส่วนกลางหรือรับคำตอบไม่สำเร็จ', CentralRejected: 'ส่วนกลางยังไม่ยืนยันรับรายงาน', AcknowledgmentUnavailable: 'ยังไม่ได้รับคำยืนยันที่ตรงกับรายงาน' }
const money = (amount: number) => amount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const date = new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Bangkok' })
function Time({ value }: { value: string }) { return <time dateTime={value}>{date.format(new Date(value))}</time> }
export function ClosingReportDeliveryStatus({ read }: { read: Port['closingReportDelivery'] }) {
  const [revision, setRevision] = useState(0)
  const [snapshot, setSnapshot] = useState<{ reader: typeof read; revision: number; value: ClosingReportDelivery | null } | null>(null)
  useEffect(() => {
    let active = true
    const abort = new AbortController()
    if (read) void systemRead(abort, () => read(abort.signal)).then(result => {
      if (active) setSnapshot({ reader: read, revision, value: result.kind === 'ok' ? result.value : null })
    }).catch(() => { if (active) setSnapshot({ reader: read, revision, value: null }) })
    return () => { active = false; abort.abort() }
  }, [read, revision])
  const current = snapshot && snapshot.reader === read && snapshot.revision === revision ? snapshot : null
  const value = current?.value
  return <aside className="closing-report-delivery" aria-label="การส่งรายงานอัตโนมัติ" aria-busy={!!read && !current}>
    <button type="button" disabled={!read} onClick={() => setRevision(value => value + 1)}>อ่านการตั้งค่าตัวส่งอีกครั้ง</button>
    {!!read && !current ? <p role="status">กำลังอ่านการตั้งค่าตัวส่ง</p> : value ? <><p>{value.deliveryEnabled ? 'ตั้งค่าเปิดส่งรายงานอัตโนมัติสำหรับสาขานี้' : 'ยังไม่ได้เปิดส่งรายงานอัตโนมัติสำหรับสาขานี้'}</p>
      <p>ตรวจสอบการตั้งค่าเมื่อ <Time value={value.asOf} /> · การเปิดตัวส่งไม่ได้ยืนยันว่าส่วนกลางพร้อมใช้งาน</p></> : <p>ยังตรวจสอบการตั้งค่าตัวส่งไม่ได้ ไม่สามารถยืนยันการส่งอัตโนมัติ</p>}
  </aside>
}
function DeliveryDetails({ item }: { item: ClosingReportItem }) {
  return <dl className="store-attribution">
    <div><dt>สถานะการส่งรายงานหลัก</dt><dd>{states[item.deliveryState]}</dd></div><div><dt>จำนวนครั้งที่เริ่มส่งรายงานหลัก</dt><dd>{item.attemptCount} ครั้ง</dd></div>
    {item.lastFailure && <div><dt>ผลจากการลองส่งรายงานหลักครั้งก่อน</dt><dd>{failures[item.lastFailure]}</dd></div>}
    {item.deliveryState === 'RetryScheduled' && <div><dt>เริ่มลองใหม่ได้หลัง</dt><dd><Time value={item.availableAt} /></dd></div>}
    {item.deliveryState === 'LeaseExpired' && <div><dt>การดำเนินการ</dt><dd>รอตัวส่งกู้คืนด้วยรายงานเดิม ผลรับที่ส่วนกลางยังไม่ยืนยัน</dd></div>}
    {item.deliveredAt && <div><dt>รายงานหลักยืนยันรับเมื่อ</dt><dd><Time value={item.deliveredAt} /></dd></div>}
  </dl>
}
function LifecycleDeliveryDetails({ detail }: { detail: ClosingReportDetail }) {
  const delivery = detail.lifecycleDelivery
  return <section aria-label="สถานะส่งข้อมูลเปิดร้านและกะ"><h5>การส่งข้อมูลเปิดร้านและกะ</h5>
    <p>การยืนยันรับรายงานหลักไม่ได้ยืนยันรับข้อมูลเปิดร้านและกะส่วนนี้</p>
    {!delivery ? <p>ยังไม่ทราบสถานะส่งข้อมูลเปิดร้านและกะ</p> : <>
      <p role="status">{delivery.deliveryState === 'Delivered' ? 'ส่วนกลางยืนยันข้อมูลเปิดร้านและกะแล้ว' : 'ข้อมูลเปิดร้านและกะยังรอยืนยันจากส่วนกลาง'}</p>
      <dl className="store-attribution"><div><dt>สถานะข้อมูลเปิดร้านและกะ</dt><dd>{states[delivery.deliveryState]}</dd></div>
        <div><dt>จำนวนครั้งที่เริ่มส่งข้อมูลส่วนนี้</dt><dd>{delivery.attemptCount} ครั้ง</dd></div>
        {delivery.lastFailure && <div><dt>ผลส่งข้อมูลส่วนนี้ครั้งก่อน</dt><dd>{delivery.lastFailure === 'ParentUnavailable' ? 'รอระบบกู้คืนรายงานหลักที่ส่วนกลาง ด้วยข้อมูลเดิม ไม่ต้องปิดร้านซ้ำ' : failures[delivery.lastFailure]}</dd></div>}
        {delivery.deliveryState === 'RetryScheduled' && <div><dt>ส่งข้อมูลส่วนนี้ใหม่ได้หลัง</dt><dd><Time value={delivery.availableAt} /></dd></div>}
        {delivery.deliveredAt && <div><dt>ข้อมูลส่วนนี้ยืนยันรับเมื่อ</dt><dd><Time value={delivery.deliveredAt} /></dd></div>}
      </dl>
      {detail.report.deliveryState !== 'Delivered' && <p>ข้อมูลส่วนนี้รอการยืนยันรายงานหลักก่อนส่ง</p>}
    </>}
  </section>
}
function LifecycleListDelivery({ item }: { item: ClosingReportItem }) {
  const delivery = item.lifecycleDelivery
  return <section aria-label="สถานะข้อมูลเปิดร้านและกะของรายการ"><h5>ข้อมูลเปิดร้านและกะของรายงานนี้</h5>
    {delivery === undefined ? <p>รายการนี้ยังไม่ระบุสถานะส่งข้อมูลเปิดร้านและกะ</p>
      : delivery === null ? <p>รายงานนี้ไม่มีข้อมูลเปิดร้านและกะที่บันทึกไว้ ไม่ถือว่าได้รับการยืนยันหรือเป็นงานค้างส่ง</p>
        : <><dl className="store-attribution">
          <div><dt>สถานะส่งข้อมูลเปิดร้านและกะของรายการ</dt><dd>{states[delivery.deliveryState]}</dd></div>
          <div><dt>จำนวนครั้งที่เริ่มส่งข้อมูลส่วนนี้ของรายการ</dt><dd>{delivery.attemptCount} ครั้ง</dd></div>
          {delivery.lastFailure && <div><dt>ผลส่งข้อมูลส่วนนี้ครั้งก่อนของรายการ</dt><dd>{delivery.lastFailure === 'ParentUnavailable' ? 'รอระบบกู้คืนรายงานหลักที่ส่วนกลาง ด้วยข้อมูลเดิม ไม่ต้องปิดร้านซ้ำ' : failures[delivery.lastFailure]}</dd></div>}
          {delivery.deliveryState === 'RetryScheduled' && <div><dt>ลองส่งข้อมูลส่วนนี้ใหม่ได้หลัง</dt><dd><Time value={delivery.availableAt} /></dd></div>}
          {delivery.deliveryState === 'LeaseExpired' && <div><dt>การกู้คืนข้อมูลส่วนนี้</dt><dd>รอตัวส่งกู้คืนข้อมูลเดิม ยังไม่ยืนยันผลรับที่ส่วนกลาง</dd></div>}
          {delivery.deliveredAt && <div><dt>ข้อมูลส่วนนี้ของรายการยืนยันรับเมื่อ</dt><dd><Time value={delivery.deliveredAt} /></dd></div>}
        </dl>{item.deliveryState !== 'Delivered' && <p>ข้อมูลส่วนนี้รอการยืนยันรายงานหลักก่อนส่ง</p>}</>}
  </section>
}
const financialLabels = { itemGrossAmount: 'ยอดสินค้าก่อนส่วนลด', lineDiscountAmount: 'ส่วนลดรายการ', billDiscountAmount: 'ส่วนลดท้ายบิล', serviceChargeAmount: 'ค่าบริการ', totalBeforeRounding: 'ยอดก่อนปัดเศษ', roundingAdjustment: 'ผลต่างปัดเศษ', amountDue: 'ยอดชำระ', vatInclusiveAmount: 'VAT รวมในราคา', amountBeforeVat: 'ยอดก่อน VAT' }
function Totals({ value, title }: { value: StoreCashTotals; title: string }) {
  return <section aria-label={title}><h5>{title}</h5><dl className="store-attribution">
    <div><dt>ใบเสร็จเงินสด</dt><dd>{value.receiptCount} ใบ</dd></div><div><dt>เงินสดรับจากการขาย</dt><dd>{money(value.appliedCashAmount)} บาท</dd></div>
    {value.financials && (Object.keys(financialLabels) as (keyof typeof financialLabels)[]).map(key => <div key={key}><dt>{financialLabels[key]}</dt><dd>{money(value.financials![key])} บาท</dd></div>)}
  </dl>{!value.financials && <p>ยังไม่มีรายละเอียดภาษีและส่วนลดที่บันทึกไว้ครบ</p>}</section>
}
function matchesListItem(detail: ClosingReportDetail, item: ClosingReportItem, branchId: string) {
  return detail.branchId === branchId && detail.snapshot.branchId === branchId &&
    (['reportId', 'requestId', 'operation', 'businessDate', 'storeSessionId', 'shiftId'] as const)
      .every(key => item[key] === detail.snapshot[key] && item[key] === detail.report[key])
}

function ReportCashLinks({ detail, branchId }: { detail: ClosingReportDetail; branchId: string }) {
  const navigation = useContext(ReportCashNavigation)
  const saved = detail.snapshot
  const [shiftId, setShiftId] = useState('')
  if (!navigation || navigation.branchId !== branchId) return null

  const wholeStore = saved.operation === 'CloseStore'
  const shifts = wholeStore ? detail.lifecycle?.shifts : undefined
  const selected = wholeStore ? shiftId : saved.shiftId
  const target = { branchId, reportRequestId: saved.requestId, businessDate: saved.businessDate, storeSessionId: saved.storeSessionId,
    original: { snapshot: saved, lifecycle: detail.lifecycle } }
  return <section aria-label="ตรวจสอบบิลเงินสดของรายงาน">
    <p>เปิดประวัติเงินสดตามวันธุรกิจและรอบร้านที่บันทึกไว้ ยอดในรายงานจะไม่เปลี่ยนแปลง</p>
    <div className="closing-report-filters">
      {shifts && shifts.length > 0 && <label>ขอบเขตบิลเงินสด<select value={shiftId} onChange={event => setShiftId(event.target.value)}>
        <option value="">ทุกกะในรอบร้าน</option>
        {shifts.map((shift, index) => <option key={shift.shiftId} value={shift.shiftId}>กะ {index + 1} · {shift.shiftId}</option>)}
      </select></label>}
      <button type="button" className="refresh-button" onClick={() => navigation.open(selected ? { ...target, shiftId: selected } : target)}>
        {selected ? 'ดูบิลเงินสดของกะ' : 'ดูบิลเงินสดทั้งรอบร้าน'}
      </button>
    </div>
  </section>
}

export function HistoryReportLink({ source }: { source: HistoryReportSource }) {
  const read = useContext(HistoryReportReader)
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const requestId = 'entry' in source ? source.entry.requestId : source.reportRequestId
  if (!read || !isClosingReportId(requestId)) return null
  const label = 'entry' in source ? 'ดูรายงานปิดจากหลักฐานกะ' : 'ดูรายงานปิดต้นทาง'
  return <div className="history-closing-report">
    <button ref={trigger} type="button" className="refresh-button" aria-expanded={open} onClick={() => setOpen(value => !value)}>{label}</button>
    {open && <Detail key={requestId} source={source} branchId={source.branchId} read={read}
      close={() => { setOpen(false); trigger.current?.focus() }} />}
  </div>
}

function Detail({ source, branchId, read, close, heading, timeline }: {
  timeline?: TimelineReportSource
  source: ClosingReportItem | HistoryReportSource; branchId: string; read: Port['closingReportDetail']
  close: () => void; heading?: Ref<HTMLHeadingElement>
}) {
  const requestId = 'requestId' in source ? source.requestId : 'entry' in source ? source.entry.requestId : source.reportRequestId
  const [preview, setPreview] = useState(false)
  const [revision, setRevision] = useState(0)
  const [snapshot, setSnapshot] = useState<{ reader: typeof read; revision: number; value: ClosingReportDetail | null; missing: boolean } | null>(null)
  useEffect(() => {
    let active = true
    const abort = new AbortController()
    if (read) void systemRead(abort, () => read(requestId, abort.signal)).then(result => {
      if (active) setSnapshot({ reader: read, revision, value: result.kind === 'ok' ? result.value : null, missing: result.kind === 'notFound' })
    }).catch(() => { if (active) setSnapshot({ reader: read, revision, value: null, missing: false }) })
    return () => { active = false; abort.abort() }
  }, [read, requestId, revision])
  const current = snapshot && snapshot.reader === read && snapshot.revision === revision ? snapshot : null
  const conflict = current?.value && ('requestId' in source
    ? !matchesListItem(current.value, source, branchId) || (timeline && !matchesTimelineReport(current.value, timeline))
    : !matchesHistoryReport(current.value, source))
  const saved = conflict ? undefined : current?.value?.snapshot
  return <section className="closing-report-detail" aria-label="รายงานปิดที่บันทึกไว้" aria-busy={!!read && !current}>
    <header className="page-header"><h4 ref={heading} tabIndex={-1}>รายงานปิดที่บันทึกไว้</h4><button type="button" autoFocus={!('requestId' in source)} onClick={close}>ปิดรายละเอียดรายงาน</button></header>
    <button type="button" disabled={!read} onClick={() => setRevision(value => value + 1)}>อ่านรายงานนี้อีกครั้ง</button>
    {!current && read ? <p role="status">กำลังอ่านรายงานที่บันทึกไว้</p> : !saved ? <p role="alert">{conflict ? 'ข้อมูลรายงานไม่ตรงกับหลักฐานเดิม กรุณาอ่านรายงานนี้อีกครั้ง' : current?.missing ? 'ไม่พบรายงานนี้ในสาขา' : 'ยังอ่านรายงานนี้ไม่ได้ กรุณาตรวจสอบรายการอีกครั้ง'}</p> : <>
      <button type="button" aria-pressed={preview} onClick={() => setPreview(value => !value)}>{preview ? 'กลับมุมมองรายละเอียดรายงาน' : 'เปิดตัวอย่างเอกสารรายงาน'}</button>
      {!preview && 'requestId' in source && <ReportCashLinks detail={current!.value!} branchId={branchId} />}
      <article className={preview ? 'closing-report-document' : undefined} aria-label={preview ? 'ตัวอย่างเอกสารรายงานปิด' : 'รายละเอียดที่บันทึก ณ เวลาปิด'}>
      {preview && <h4>{saved.operation === 'CloseStore' ? 'รายงานปิดร้าน' : 'รายงานปิดกะ'} · {saved.businessDate}</h4>}
      <p>ข้อมูล ณ เวลาปิดที่บันทึกไว้ ไม่คำนวณใหม่จากยอดปัจจุบัน</p>
      <dl className="store-attribution"><div><dt>ประเภทรายงาน</dt><dd>{saved.operation === 'CloseStore' ? 'ปิดร้าน' : 'ปิดกะระหว่างวัน'}</dd></div>
        <div><dt>วันธุรกิจ</dt><dd>{saved.businessDate}</dd></div><div><dt>รอบร้าน</dt><dd>{saved.storeSessionId}</dd></div><div><dt>กะ</dt><dd>{saved.shiftId}</dd></div>
        <div><dt>ผู้ยืนยัน</dt><dd>{saved.closing.context.employeeId}</dd></div><div><dt>เวลาปิด</dt><dd><Time value={saved.closing.context.occurredAt} /></dd></div>
        <div><dt>ยอดที่ควรมี</dt><dd>{money(saved.closing.expectedCashAmount)} บาท</dd></div>
        <div><dt>ยอดนับจริง</dt><dd>{saved.closing.actualCashAmount === null ? 'ไม่ได้กระทบยอด (NotReconciled)' : money(saved.closing.actualCashAmount) + ' บาท'}</dd></div>
        <div><dt>ผลต่าง</dt><dd>{saved.closing.cashDifference === null ? 'ไม่ได้กระทบยอด' : money(saved.closing.cashDifference) + ' บาท'}</dd></div></dl>
      <ClosingReportLifecycleView value={current!.value!.lifecycle ?? null} />
      {saved.cashSummary ? <>
        {saved.cashSummary.shift && <Totals value={saved.cashSummary.shift} title="เงินสดของกะ ณ เวลาปิด" />}
        <Totals value={saved.cashSummary.store} title="เงินสดสะสมรอบร้าน ณ เวลาปิด" />
        {saved.cashSummary.tables ? <section aria-label="โต๊ะ ณ เวลาปิด"><h5>โต๊ะ ณ เวลาปิด</h5><dl className="store-attribution">
          <div><dt>โต๊ะที่ยังไม่ปิด</dt><dd>{saved.cashSummary.tables.openTableCount} โต๊ะ</dd></div><div><dt>โต๊ะรอชำระ รวมชำระบางส่วน</dt><dd>{saved.cashSummary.tables.awaitingPaymentTableCount} โต๊ะ</dd></div>
          <div><dt>โต๊ะชำระบางส่วน</dt><dd>{saved.cashSummary.tables.partiallyPaidTableCount} โต๊ะ</dd></div></dl></section> : <p>ยังไม่มีจำนวนโต๊ะที่บันทึก ณ เวลาปิด</p>}
      </> : <p>รายงานเดิมไม่มีสรุปยอดขายเงินสดและจำนวนโต๊ะที่บันทึกไว้</p>}
      </article>
      {preview && <p>ตัวอย่างเอกสารสำหรับอ่านเท่านั้น ยังไม่สั่งพิมพ์หรือส่งออกไฟล์</p>}
      <section aria-label="สถานะส่งล่าสุดของรายงาน"><DeliveryDetails item={current!.value!.report} /></section>
      <LifecycleDeliveryDetails detail={current!.value!} />
    </>}
  </section>
}
function ReportList({ port, query, timeline }: { port: Port; query: ClosingReportQuery; timeline?: TimelineReportSource }) {
  const read = port.closingReports
  const { heading, open, returnToRow } = useHistoryNavigation()
  const [snapshot, setSnapshot] = useState<{
    reader: typeof read; page: ClosingReportPage | null; consumed: ReadonlySet<string>
  } | null>(null)
  const [selection, setSelection] = useState<{ reader: typeof read; requestId: string } | null>(null)
  const selected = selection?.reader === read ? selection?.requestId : null
  const [moreState, setMoreState] = useState<{ reader: typeof read; loading: boolean; error: string } | null>(null)
  const loadingMore = moreState?.reader === read && moreState?.loading === true
  const moreError = moreState?.reader === read ? moreState?.error : ''
  const more = useRef<AbortController | null>(null)
  useEffect(() => {
    let active = true
    const abort = new AbortController()
    more.current = null
    if (read) void systemRead(abort, () => read(query, abort.signal)).then(result => {
      if (active) setSnapshot({ reader: read, page: result.kind === 'ok' ? result.value : null, consumed: new Set() })
    }).catch(() => { if (active) setSnapshot({ reader: read, page: null, consumed: new Set() }) })
    return () => { active = false; abort.abort(); more.current?.abort(); more.current = null }
  }, [query, read])
  const current = snapshot?.reader === read ? snapshot : null
  const page = current?.page && (!timeline || matchesTimelinePage(current.page, timeline)) ? current.page : null
  const selectedItem = page?.items.find(item => item.requestId === selected)
  async function loadMore() {
    if (!read || !current || !page?.nextCursor || loadingMore || more.current) return
    const cursor = page.nextCursor
    const abort = new AbortController()
    more.current = abort
    setMoreState({ reader: read, loading: true, error: '' })
    try {
      const result = await systemRead(abort, () => read({ ...query, cursor }, abort.signal))
      if (more.current !== abort) return
      if (result.kind !== 'ok' || result.value.branchId !== page.branchId || (timeline && !matchesTimelinePage(result.value, timeline))) {
        setMoreState({ reader: read, loading: false, error: 'ยังอ่านหน้าถัดไปไม่ได้ กรุณาตรวจสอบรายการใหม่' }); return
      }
      const next = result.value
      // Live delivery filters may leave no further matches. Only a terminal page may be empty.
      let items: ClosingReportItem[]
      try {
        items = !next.items.length && next.nextCursor === null ? page.items
          : appendHistoryRows(page, next, current.consumed, item => item.requestId, item => item.reportId)
      } catch {
        setMoreState({ reader: read, loading: false, error: 'หน้ารายงานไม่ต่อเนื่อง กรุณาตรวจสอบรายการรายงานใหม่' }); return
      }
      setSnapshot({ reader: read, consumed: new Set(current.consumed).add(cursor),
        page: { ...page, items, nextCursor: next.nextCursor } })
    } catch { if (more.current === abort) setMoreState({ reader: read, loading: false, error: 'ยังอ่านหน้าถัดไปไม่ได้ กรุณาลองใหม่' }) }
    finally { if (more.current === abort) { more.current = null; setMoreState(previous => previous?.reader === read ? { ...previous, loading: false } : previous) } }
  }
  return <>
    {!current && read ? <p role="status">กำลังอ่านรายการรายงาน</p> : !page ? <p role={read ? 'alert' : undefined}>ยังอ่านรายการรายงานไม่ได้ กรุณาตรวจสอบรายการอีกครั้ง</p> : <>
      <p>เริ่มอ่านรายการเมื่อ <Time value={page.asOf} /> · สถานะการส่งอาจเปลี่ยนระหว่างอ่านแต่ละหน้า กดตรวจสอบใหม่เพื่ออ่านล่าสุด</p>
      {page.items.length === 0 ? <p>ไม่พบรายงานตามตัวกรองนี้</p> : <ol className="closing-report-list">{page.items.map(item => <li key={item.requestId}>
        <h4>{item.operation === 'CloseStore' ? 'ปิดร้าน' : 'ปิดกะ'} · {item.businessDate}</h4><p>กะ {item.shiftId} · รอบร้าน {item.storeSessionId}</p><p>บันทึก <Time value={item.createdAt} /></p>
        <DeliveryDetails item={item} /><LifecycleListDelivery item={item} /><button className="refresh-button" onClick={event => { open(event.currentTarget); setSelection({ reader: read, requestId: item.requestId }) }} aria-pressed={selected === item.requestId}>ดูรายงานที่บันทึกไว้</button>
      </li>)}</ol>}
      {page.nextCursor && <button onClick={() => { void loadMore() }} disabled={loadingMore}>{loadingMore ? 'กำลังอ่านหน้าถัดไป' : 'อ่านรายงานเพิ่มเติม'}</button>}
      {moreError && <p role="alert">{moreError}</p>}
    </>}
    {selectedItem && page && <Detail key={selected} timeline={timeline} source={selectedItem} branchId={page.branchId} read={port.closingReportDetail} heading={heading} close={() => { setSelection(null); returnToRow() }} />}
  </>
}
const deliveryLabels = { All: 'ทั้งหมด', Pending: 'ยังไม่ยืนยัน', Delivered: 'ยืนยันแล้ว', NotRecorded: 'ไม่มีข้อมูลที่บันทึกไว้' }
function AppliedFilters({ query }: { query: ClosingReportQuery }) {
  return <section className="closing-report-applied" aria-label="ตัวกรองที่ใช้ค้นหารายงาน">
    <strong>ตัวกรองที่ใช้ค้นหารายงาน</strong>
    <p>รายงานหลัก {deliveryLabels[query.status ?? 'All']} · ข้อมูลเปิดร้านและกะ {deliveryLabels[query.lifecycleStatus ?? 'All']}</p>
    <p>วันธุรกิจ {query.businessDate ?? 'ทุกวัน'} · รอบร้าน {query.storeSessionId ?? 'ทั้งหมด'} · กะ {query.shiftId ?? 'ทั้งหมด'}</p>
  </section>
}

function Workspace({ port, focus, investigation }: { port: Port; focus?: ClosingReportFocus | null; investigation?: ReportInvestigationRequest }) {
  const initialQuery = reportInvestigationQuery(investigation?.target ?? 'all')
  const [status, setStatus] = useState<ClosingReportFilter>(initialQuery.status ?? 'All')
  const [lifecycleStatus, setLifecycleStatus] = useState<ClosingLifecycleFilter>(initialQuery.lifecycleStatus ?? 'All')
  const [showInvestigation, setShowInvestigation] = useState(investigation?.target !== undefined && investigation.target !== 'all')
  const [store, setStore] = useState(focus?.storeSessionId ?? '')
  const [shift, setShift] = useState(focus?.shiftId ?? '')
  const [day, setDay] = useState(focus?.timeline?.store.businessDate ?? '')
  const [query, setQuery] = useState<ClosingReportQuery>(() => ({
    ...initialQuery, ...(focus ? { storeSessionId: focus.storeSessionId, shiftId: focus.shiftId } : {}),
    ...(day ? { businessDate: day } : {}),
  }))
  const timeline = focus?.timeline && query.storeSessionId === focus.timeline.store.storeSessionId &&
    query.shiftId === focus.timeline.shift.shiftId && query.businessDate === focus.timeline.store.businessDate
    ? focus.timeline : undefined
  const [revision, setRevision] = useState(0)
  const firstFilter = useRef<HTMLSelectElement>(null)
  const [invalid, setInvalid] = useState(false)
  const draft: ClosingReportQuery = {
    status, limit: 20,
    ...(lifecycleStatus === 'All' ? {} : { lifecycleStatus }),
    ...(store.trim() ? { storeSessionId: store.trim() } : {}),
    ...(shift.trim() ? { shiftId: shift.trim() } : {}),
    ...(day ? { businessDate: day } : {}),
  }
  const dirty = draft.status !== query.status || draft.lifecycleStatus !== query.lifecycleStatus ||
    draft.businessDate !== query.businessDate || draft.storeSessionId !== query.storeSessionId || draft.shiftId !== query.shiftId

  function fill(value: ClosingReportQuery) {
    setStatus(value.status ?? 'All')
    setLifecycleStatus(value.lifecycleStatus ?? 'All')
    setStore(value.storeSessionId ?? '')
    setShift(value.shiftId ?? '')
    setDay(value.businessDate ?? '')
    setInvalid(false)
  }
  function search(value: ClosingReportQuery) {
    fill(value)
    setShowInvestigation(false)
    setQuery(value)
    setRevision(previous => previous + 1)
  }
  function apply(event: FormEvent) {
    event.preventDefault()
    try { validateClosingReportQuery(draft) }
    catch { setInvalid(true); return }
    search(draft)
  }
  return <section className="panel closing-report-workspace" aria-label="ตรวจสอบรายงานปิดกะและปิดร้าน">
    <header className="page-header"><h3 id="closing-report-workspace-title" tabIndex={-1}>ตรวจสอบรายงานปิดกะและปิดร้าน</h3><button className="refresh-button" onClick={() => setRevision(value => value + 1)}>ตรวจสอบรายการรายงานใหม่</button></header>
    {showInvestigation && <p role="status">{investigation?.target === 'base-pending' ? 'กำลังตรวจสอบรายงานหลักที่ยังรอยืนยัน' : 'กำลังตรวจสอบข้อมูลเปิดร้านและกะที่ยังรอยืนยัน'} · อ่านรายการล่าสุดจากสาขา จำนวนอาจเปลี่ยนจากหน้าสถานะระบบ</p>}
    <form className="closing-report-filters" onSubmit={apply} onChange={() => setInvalid(false)}>
      <label>สถานะรายงานหลัก<select ref={firstFilter} value={status} onChange={event => setStatus(event.target.value as ClosingReportFilter)}><option value="All">ทั้งหมด</option><option value="Pending">ยังไม่ยืนยัน</option><option value="Delivered">ส่วนกลางยืนยันแล้ว</option></select></label>
      <label>สถานะข้อมูลเปิดร้านและกะ<select value={lifecycleStatus} onChange={event => setLifecycleStatus(event.target.value as ClosingLifecycleFilter)}><option value="All">ทั้งหมด</option><option value="Pending">ยังไม่ยืนยัน</option><option value="Delivered">ส่วนกลางยืนยันแล้ว</option><option value="NotRecorded">ไม่มีข้อมูลที่บันทึกไว้</option></select></label>
      <label>วันธุรกิจของรายงาน<input type="date" value={day} onChange={event => setDay(event.target.value)} /></label>
      <label>รอบร้านที่ต้องการค้น<input value={store} onChange={event => setStore(event.target.value)} /></label><label>กะที่ต้องการค้น<input value={shift} onChange={event => setShift(event.target.value)} /></label>
      <button type="submit">ใช้ตัวกรองรายงาน</button>
      <button type="button" onClick={() => search({ status: 'All', limit: 20 })}>ล้างตัวกรองรายงาน</button>
      {dirty && <button type="button" onClick={() => { fill(query); firstFilter.current?.focus() }}>คืนค่าตัวกรองรายงานที่ใช้ค้นหา</button>}
    </form>
    {invalid && <p role="alert">ตรวจวันธุรกิจและรหัสรอบร้านหรือกะ รหัสต้องเป็น GUID แบบมีขีดคั่น ผลค้นหายังใช้เงื่อนไขเดิม</p>}
    {dirty && <p role="status">ยังไม่ได้ใช้ตัวกรองรายงานที่แก้ไข การตรวจสอบใหม่และอ่านหน้าถัดไปยังใช้เงื่อนไขเดิม</p>}
    <AppliedFilters query={query} />
    {timeline && <div className="closing-report-filters">
      <span>ตรวจสอบรายงานจากประวัติกะที่เลือก</span>
      {focus?.returnToShift && <button type="button" onClick={focus.returnToShift}>กลับไปยังกะที่เลือก</button>}
    </div>}
    <p>รายงานหลักและข้อมูลเปิดร้านและกะมีการยืนยันแยกกัน การยืนยันรายงานหลักไม่ได้หมายความว่าข้อมูลเปิดร้านและกะได้รับการยืนยันแล้ว</p>
    {query.lifecycleStatus === 'NotRecorded' && <p>กำลังค้นหารายงานที่ไม่มีข้อมูลเปิดร้านและกะบันทึกไว้ ไม่ถือว่าได้รับการยืนยันหรือเป็นงานค้างส่ง</p>}
    <ReportList key={JSON.stringify(query) + ':' + revision} port={port} query={query} timeline={timeline} />
  </section>
}
export function ClosingReportWorkspace({ port, scopeKey, refreshKey, focus, investigation }: { port: Port; scopeKey: string; refreshKey: number; focus?: ClosingReportFocus | null; investigation?: ReportInvestigationRequest }) {
  return <Workspace key={JSON.stringify([scopeKey, refreshKey, focus?.storeSessionId, focus?.shiftId, focus?.revision, investigation?.target, investigation?.revision])} port={port} focus={focus} investigation={investigation} />
}

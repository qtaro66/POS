import { HistoryFilterInput } from './HistoryFilterInput.tsx'
import { useHistoryFilterErrors } from './useHistoryFilterErrors.ts'
import { HistoryBillItems } from './HistoryBillItems.tsx'
import { HistoryBillScope } from './HistoryBillLinks.tsx'
import { isCashHistoryId } from '../api/cashHistoryContracts.ts'
import { HistoryPaging } from './HistoryPaging.tsx'
import { appendHistoryRows } from './historyContinuation.ts'
import { HistoryBillNavigation } from './HistoryBillNavigation.tsx'
import { HistorySections } from './HistorySections.tsx'
import { useHistoryNavigation, useOrderLineLink } from './useHistoryNavigation.ts'
import { historyRead } from './historyRead.ts'
import { TableChangeHistory } from './TableChangeHistory.tsx'
import { CancelledBillDraftPrices } from './CancelledBillDraftPrices.tsx'
import { CancelledBillAdjustments } from './CancelledBillAdjustments.tsx'
import { CancelledBillTransfers } from './CancelledBillTransfers.tsx'
import { CancelledBillOrders } from './CancelledBillOrders.tsx'
import { CancelledBillEvents } from './CancelledBillEvents.tsx'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import type { createOrderingClient } from '../api/orderingClient.ts'
import { cancelledBillBusinessDate, CancelledHistoryReadInterrupted, normalizeCancelledBillCriteria, type CancelledBillCriteria, type CancelledBillDetail, type CancelledBillPage } from '../api/cancelledBillHistoryContracts.ts'
import type { CancelBillReceipt } from '../api/cancelBillContracts.ts'

export type CancelledBillHistoryPort = Pick<ReturnType<typeof createOrderingClient>, 'cancelledBills' | 'cancelledBillDetail'> & Partial<Pick<ReturnType<typeof createOrderingClient>, 'cancelledTransferPrint' | 'cancelledTransferPrintAttempts' | 'cancelledTransferCopies' | 'cancelledTransferCopyAttempts' | 'cancelledBillPrintEvidence' | 'cancelledBillPrintAttempts' | 'cancelledBillOrders' | 'cancelledBillOrderDetail' | 'tableChangeCopies' | 'tableChangeCopyAttempts' | 'tableChangePrint' | 'tableChangePrintAttempts' | 'tableChangeHistory' | 'cancelledBillTransfers' | 'cancelledBillDraftPrices' | 'cancelledBillAdjustments' | 'cancelledBillEvents'>>
const date = new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Bangkok' })
function Time({ value }: { value: string }) { return <time dateTime={value}>{date.format(new Date(value))}</time> }
const money = (value: number) => value.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 20 })
type HistoryProps = { port: CancelledBillHistoryPort; target?: CancelBillReceipt }

export function CancelledBillHistory({ port, scopeKey, target }: HistoryProps & { scopeKey: string }) {
  const [transport, setTransport] = useState({ list: port.cancelledBills, detail: port.cancelledBillDetail, revision: 0 })
  if (transport.list !== port.cancelledBills || transport.detail !== port.cancelledBillDetail) setTransport({ list: port.cancelledBills, detail: port.cancelledBillDetail, revision: transport.revision + 1 })
  return <Filters key={scopeKey + ':' + transport.revision} port={port} target={target} />
}
function Filters({ port, target }: HistoryProps) {
  const [linked, setLinked] = useState(target)
  const [criteria, setCriteria] = useState(() => normalizeCancelledBillCriteria(target ? {
    businessDate: cancelledBillBusinessDate(target.committedAt), tableId: target.tableId,
    tableSessionId: target.command.tableSessionId, commandRequestId: target.command.commandRequestId,
  } : { businessDate: 'Today' }))
  const dateFilter = useRef<HTMLSelectElement>(null)
  const [requester, setRequester] = useState(''), [approver, setApprover] = useState(''), [reason, setReason] = useState('')
  const auditCriteria = { ...(requester.trim() ? { requesterEmployeeId: requester.trim() } : {}), ...(approver.trim() ? { approverEmployeeId: approver.trim() } : {}), ...(reason.trim() ? { reasonContains: reason.trim() } : {}) }
  const [dateMode, setDateMode] = useState<'Today' | 'Date' | 'All'>(target ? 'Date' : 'Today')
  const [day, setDay] = useState(target ? criteria.businessDate ?? '' : '')
  const queryDay = dateMode === 'All' ? undefined : dateMode === 'Today' ? 'Today' : day
  const [table, setTable] = useState(criteria.tableId ?? ''), [session, setSession] = useState(criteria.tableSessionId ?? '')
  const [request, setRequest] = useState(criteria.commandRequestId ?? ''), [limit, setLimit] = useState(criteria.limit)
  const [revision, setRevision] = useState(0)
  const { form, invalid, reject, clearErrors } = useHistoryFilterErrors()
  const dirty = auditCriteria.requesterEmployeeId !== criteria.requesterEmployeeId || auditCriteria.approverEmployeeId !== criteria.approverEmployeeId || auditCriteria.reasonContains !== criteria.reasonContains || queryDay !== criteria.businessDate || (table.trim() || null) !== criteria.tableId || (session.trim() || null) !== criteria.tableSessionId || (request.trim() || null) !== criteria.commandRequestId || limit !== criteria.limit
  function fillFilters(value: CancelledBillCriteria) {
    setDateMode(value.businessDate === undefined ? 'All' : value.businessDate === 'Today' ? 'Today' : 'Date')
    setDay(value.businessDate && value.businessDate !== 'Today' ? value.businessDate : '')
    setTable(value.tableId ?? '')
    setSession(value.tableSessionId ?? '')
    setRequest(value.commandRequestId ?? '')
    setRequester(value.requesterEmployeeId ?? '')
    setApprover(value.approverEmployeeId ?? '')
    setReason(value.reasonContains ?? '')
    setLimit(value.limit)
    clearErrors()
  }
  function resetFilters() {
    const defaults = normalizeCancelledBillCriteria({ businessDate: 'Today' })
    fillFilters(defaults)
    setLinked(undefined)
    setCriteria(defaults)
    setRevision(v => v + 1)
  }
  function apply(event: FormEvent) {
    event.preventDefault()
    try { const value = normalizeCancelledBillCriteria({ tableId: table.trim() || null, tableSessionId: session.trim() || null, commandRequestId: request.trim() || null, limit, ...auditCriteria, ...(queryDay === undefined ? {} : { businessDate: queryDay }) }); setLinked(undefined); setCriteria(value); setRevision(v => v + 1); clearErrors() }
    catch { reject() }
  }
  return <section className="cancelled-history-workspace" aria-label="ประวัติบิลยกเลิกก่อนชำระ"><h2>ประวัติบิลยกเลิกก่อนชำระ</h2><p>อ่านข้อมูลที่บันทึกไว้ของสาขานี้ ไม่ต้องใช้ PIN เพิ่ม และไม่มีคำสั่งยกเลิก แก้ไข คืนเงิน หรือพิมพ์จากหน้านี้</p>
    {linked && <p>เปิดจากผลยกเลิกบิล · โต๊ะ {linked.tableId} · คำขอ {linked.command.commandRequestId}</p>}
    <form noValidate ref={form} className="cash-history-filters" aria-label="ค้นหาบิลยกเลิก" onSubmit={apply} onChange={clearErrors}>
      <label>ช่วงวันของบิลยกเลิก<select ref={dateFilter} value={dateMode} onChange={event => setDateMode(event.target.value as typeof dateMode)}><option value="Today">วันนี้ของสาขา</option><option value="Date">วันที่ระบุ</option><option value="All">ทุกวัน</option></select></label>
      <HistoryFilterInput label="วันธุรกิจบิลยกเลิก" kind="date" value={day} disabled={dateMode !== 'Date'}
        required={dateMode === 'Date'} onChange={setDay} invalid={invalid} />
      <HistoryFilterInput label="รหัสโต๊ะตอนยกเลิก" kind="cancelled" value={table} onChange={setTable} invalid={invalid} />
      <HistoryFilterInput label="รอบโต๊ะที่ยกเลิก" kind="cancelled" value={session} onChange={setSession} invalid={invalid} />
      <HistoryFilterInput label="รหัสคำขอยกเลิกบิล" kind="request" value={request} onChange={setRequest} invalid={invalid} />
      <HistoryFilterInput label="รหัสผู้ทำรายการบิลยกเลิก" kind="cancelled" value={requester} onChange={setRequester} invalid={invalid} />
      <HistoryFilterInput label="รหัสผู้อนุมัติบิลยกเลิก" kind="cancelled" value={approver} onChange={setApprover} invalid={invalid} />
      <HistoryFilterInput label="ค้นในเหตุผลเดิม (ตรงตัว)" kind="reason" value={reason} onChange={setReason} invalid={invalid} />
      <label>จำนวนบิลยกเลิกต่อหน้า<select value={limit} onChange={event => setLimit(Number(event.target.value))}>{[10, 20, 50].map(value => <option key={value} value={value}>{value}</option>)}</select></label>
      <button type="submit">ค้นหาบิลยกเลิก</button>
      <button type="button" onClick={resetFilters}>ล้างตัวกรองบิลยกเลิก</button>
      <button type="button" onClick={() => setRevision(v => v + 1)}>อ่านประวัติบิลยกเลิกใหม่</button>
      {dirty && <button type="button" onClick={() => { fillFilters(criteria); dateFilter.current?.focus() }}>คืนค่าตัวกรองบิลยกเลิกที่ใช้ค้นหา</button>}
    </form>
    {dirty && <p role="status">ตัวกรองบิลยกเลิกยังไม่ถูกใช้ ผลลัพธ์ยังเป็นเงื่อนไขเดิม</p>}{invalid && <p role="alert">ตรวจวันธุรกิจ รหัสค้นหา และข้อความเหตุผลก่อนค้นหา</p>}
    <Results key={JSON.stringify(criteria) + ':' + revision} port={port} criteria={criteria} target={linked} />
  </section>
}
// Owner disposal is checked separately, before displaying any recovery action.
function interrupted(error: unknown) {
  return error instanceof CancelledHistoryReadInterrupted ||
    (error instanceof DOMException && error.name === 'AbortError')
}

function Results({ port, criteria, target }: HistoryProps & { criteria: CancelledBillCriteria }) {
  const [page, setPage] = useState<CancelledBillPage | null>(null), [busy, setBusy] = useState(true)
  const [failure, setFailure] = useState<'initial' | 'mismatch' | 'interrupted' | 'invalid' | null>(null)
  const [selected, setSelected] = useState<CancelBillReceipt | null>(null), [detail, setDetail] = useState<CancelledBillDetail | null>(null), [detailBusy, setDetailBusy] = useState(false), [detailError, setDetailError] = useState<'interrupted' | 'invalid' | null>(null)
  const alive = useRef(true), lock = useRef(false), listAbort = useRef<AbortController | null>(null), detailAbort = useRef<AbortController | null>(null), sequence = useRef(0), cursors = useRef(new Set<string>())
  const list = useRef<HTMLOListElement>(null)
  const { origin, heading, open: openDetail, moveToBill, returnToRow } = useHistoryNavigation(!!target && !!selected)
  const { focus, inspectLine, clearLine } = useOrderLineLink()
  const onInspectOrderLine = port.cancelledBillOrders && port.cancelledBillOrderDetail ? inspectLine : undefined
  const read = port.cancelledBills, readDetail = port.cancelledBillDetail
  const inspect = useCallback(async (item: CancelBillReceipt) => {
    detailAbort.current?.abort(); const abort = new AbortController(); detailAbort.current = abort; const current = ++sequence.current
    clearLine(); setSelected(item); setDetail(null); setDetailBusy(true); setDetailError(null)
    try {
      const value = await historyRead(abort.signal, signal => readDetail(item.command.commandRequestId, signal))
      if (!alive.current || current !== sequence.current || abort.signal.aborted) return
      if (value.branchId !== item.branchId || JSON.stringify(value.receipt) !== JSON.stringify(item)) throw new Error('Changed historical cancellation.')
      setDetail(value)
    } catch (error) {
      if (alive.current && current === sequence.current && !abort.signal.aborted) {
        setDetailError(interrupted(error) ? 'interrupted' : 'invalid')
      }
    } finally { if (alive.current && current === sequence.current && !abort.signal.aborted) setDetailBusy(false) }
  }, [readDetail, clearLine])

  useEffect(() => {
    alive.current = true; const abort = new AbortController(); listAbort.current = abort
    void historyRead(abort.signal, signal => read(criteria, undefined, signal)).then(value => {
      if (!alive.current || abort.signal.aborted) return
      setBusy(false)
      // Both receipts are canonical, immutable snapshots from parseCancelBillReceipt.
      if (target && (value.branchId !== target.branchId || value.nextCursor !== null || value.items.length !== 1 ||
        JSON.stringify(value.criteria) !== JSON.stringify(criteria) || JSON.stringify(value.items[0]) !== JSON.stringify(target))) {
        setFailure('mismatch')
        return
      }
      setPage(value)
      if (target) void inspect(value.items[0])
    }).catch(() => { if (alive.current && !abort.signal.aborted) { setFailure('initial'); setBusy(false) } })
    return () => { alive.current = false; abort.abort(); listAbort.current?.abort(); detailAbort.current?.abort() }
  }, [read, criteria, target, inspect])
  async function more() {
    const cursor = page?.nextCursor; if (!page || !cursor || lock.current || busy || failure === 'invalid') return
    lock.current = true; setBusy(true); setFailure(null); const abort = new AbortController(); listAbort.current = abort
    try {
      const value = await historyRead(abort.signal, signal => read(page.criteria, cursor, signal))
      if (!alive.current || abort.signal.aborted) return
      if (value.branchId !== page.branchId || JSON.stringify(value.criteria) !== JSON.stringify(page.criteria)) {
        throw new Error('Changed cancelled history search.')
      }
      const items = appendHistoryRows(page, value, cursors.current, item => item.command.commandRequestId)
      cursors.current.add(cursor)
      setPage({ ...page, nextCursor: value.nextCursor, items })
    } catch (error) {
      if (alive.current && !abort.signal.aborted) setFailure(interrupted(error) ? 'interrupted' : 'invalid')
    } finally { lock.current = false; if (alive.current && !abort.signal.aborted) setBusy(false) }
  }

  function closeDetail() {
    clearLine()
    sequence.current++
    detailAbort.current?.abort()
    setSelected(null)
    setDetail(null)
    setDetailError(null)
    setDetailBusy(false)
    returnToRow()
  }

  return <div className="cash-history-split">
    <section className="history-results" aria-label="รายการบิลยกเลิก" aria-busy={busy}>
    <p>วันธุรกิจที่ใช้: {(page?.criteria ?? criteria).businessDate === 'Today' ? (busy ? 'วันนี้ของสาขา (กำลังอ่าน)' : 'วันนี้ของสาขา (ยังยืนยันไม่ได้)') : (page?.criteria ?? criteria).businessDate ?? 'ทุกวัน'} · เวลาสาขา Asia/Bangkok</p><p>เงื่อนไขที่ใช้: โต๊ะ {criteria.tableId ?? 'ทั้งหมด'} · รอบโต๊ะ {criteria.tableSessionId ?? 'ทั้งหมด'} · คำขอ {criteria.commandRequestId ?? 'ทั้งหมด'} · ครั้งละ {criteria.limit}</p><p>ผู้ทำรายการเดิม: {criteria.requesterEmployeeId ?? 'ทั้งหมด'} · ผู้อนุมัติเดิม: {criteria.approverEmployeeId ?? 'ทั้งหมด'} · เหตุผลมีข้อความ: {criteria.reasonContains ?? 'ทั้งหมด'}</p>
    {busy && <p role="status">กำลังอ่านประวัติบิลยกเลิก</p>}
    {failure === 'mismatch' && <p role="alert">ยังยืนยันบิลที่ยกเลิกไม่ได้ กรุณาอ่านประวัติบิลยกเลิกใหม่</p>}
    {failure === 'initial' && <p role="alert">อ่านประวัติบิลยกเลิกไม่ได้ กรุณาอ่านใหม่</p>}
    {page && <><p>เริ่มอ่านประวัติบิลยกเลิกเมื่อ <Time value={page.observedAt} /></p>{page.items.length === 0 ? <p>ไม่พบบิลยกเลิกตามเงื่อนไข</p> : <ol ref={list} className="cancelled-history-list">{page.items.map(item => <li key={item.command.commandRequestId}><p>โต๊ะ {item.tableId} · รอบ {item.command.tableSessionId} · <Time value={item.committedAt} /></p><p>ผู้ทำรายการ {item.requesterEmployeeId} · ผู้อนุมัติ {item.approverEmployeeId} · รายการประวัติ {item.historicalLineCount}</p>{item.command.reason && <p>เหตุผล: {item.command.reason}</p>}<button ref={selected === item ? origin : undefined} type="button" aria-pressed={selected?.command.commandRequestId === item.command.commandRequestId} onClick={event => { openDetail(event.currentTarget); void inspect(item) }}>ดูบิลยกเลิก {item.command.commandRequestId}</button></li>)}</ol>}
      <HistoryPaging list={list} count={page.items.length} hasMore={!!page.nextCursor} loading={busy}
        label="อ่านบิลยกเลิกหน้าถัดไป" blocked={failure === 'invalid'} onMore={more}
        error={failure === 'invalid' ? 'อ่านหน้าถัดไปไม่ได้ คงผลเดิมไว้ กรุณาอ่านประวัติใหม่'
          : failure === 'interrupted' ? 'อ่านหน้าถัดไปไม่สำเร็จ คงผลเดิมไว้ กดอ่านบิลยกเลิกหน้าถัดไปเพื่อลองอีกครั้ง' : undefined} />
    </>}
    </section>
    {selected ? <section key={selected.command.commandRequestId} aria-label="รายละเอียดบิลยกเลิก" className="cash-history-detail">
      <header className="history-detail-header">
        <h3 ref={heading} tabIndex={-1}>หลักฐานตอนยกเลิกบิล</h3>
        <button type="button" onClick={closeDetail}>ปิดรายละเอียดบิลยกเลิก</button>
      </header>
      {page && <HistoryBillNavigation items={page.items} selected={selected} onSelect={item => { moveToBill(); void inspect(item) }} />}
      <p>คำขอ {selected.command.commandRequestId}</p>
      {detailBusy && <p role="status">กำลังอ่านหลักฐานบิลยกเลิก</p>}
      {detailError === 'invalid' && <p role="alert">อ่านหลักฐานบิลยกเลิกไม่ได้ กรุณาค้นหาใหม่</p>}
      {detailError === 'interrupted' && <>
        <p role="alert">ยังอ่านหลักฐานบิลยกเลิกนี้ไม่ได้ ลองอ่านบิลเดิมอีกครั้ง</p>
        <button type="button" onClick={() => { heading.current?.focus(); void inspect(selected) }}>อ่านหลักฐานบิลยกเลิกนี้ใหม่</button>
      </>}
      {detail && <><p>โต๊ะ {detail.receipt.tableId} · รอบ {detail.receipt.command.tableSessionId} · ยกเลิกเมื่อ <Time value={detail.receipt.committedAt} /></p><p>สถานะก่อนยกเลิก {detail.receipt.previousStatus} → {detail.receipt.status} · ยอดก่อนยกเลิก {money(detail.receipt.previousAmountDue)} บาท</p><p>ผู้ทำรายการ {detail.receipt.requesterEmployeeId} · ผู้อนุมัติ {detail.receipt.approverEmployeeId} · เครื่อง {detail.receipt.deviceId}</p>{detail.receipt.command.reason && <p>เหตุผลที่บันทึก: {detail.receipt.command.reason}</p>}
      <HistoryBillScope key={detail.receipt.command.commandRequestId} lines={detail.lines} inspectOrder={onInspectOrderLine}>
      <HistorySections label="หัวข้อบิลยกเลิก" sections={[
        { label: 'รายการสินค้า', content: <>{detail.lines.length === 0 ? <p>บิลนี้ไม่มีรายการที่เคยส่ง</p> : <HistoryBillItems cancelled items={detail.lines}>{line => <><strong>{line.displayName}</strong>
          {onInspectOrderLine && (isCashHistoryId(line.orderLineId)
            ? <button type="button" onClick={event => onInspectOrderLine(line.orderLineId, event.currentTarget)}>ดูข้อมูลตอนส่งรายการนี้</button>
            : <p>รหัสรายการนี้ใช้ค้นหาออร์เดอร์เดิมไม่ได้</p>)}
          <p>รหัส {line.orderLineId} · จำนวนเดิม {line.originalQuantity} · จำนวนมีผลตอนยกเลิก {line.activeQuantity} · สถานะที่บันทึก {line.status}</p><p>ราคาสินค้าที่บันทึก {money(line.unitPrice)} · Master {money(line.masterUnitPrice)} บาท · {line.fulfillmentType === 'DineIn' ? 'ทานที่ร้าน' : 'กลับบ้าน'}</p>{line.comment && <p>หมายเหตุ: {line.comment}</p>}</>}</HistoryBillItems>}<p>แสดงเฉพาะหลักฐานรายการที่บันทึกตอนยกเลิก ไม่เติมตัวเลือกหรือราคาเมนูปัจจุบัน</p></> },
        { label: 'ออร์เดอร์เดิม', content: port.cancelledBillOrders && port.cancelledBillOrderDetail && <CancelledBillOrders focus={focus} key={detail.receipt.command.commandRequestId} port={port as Required<Pick<CancelledBillHistoryPort, 'cancelledBillOrders' | 'cancelledBillOrderDetail'>> & Pick<CancelledBillHistoryPort, 'cancelledBillPrintEvidence' | 'cancelledBillPrintAttempts'>} subject={detail} /> },
        { label: 'เปลี่ยนโต๊ะ', content: port.tableChangeHistory && <TableChangeHistory kind="CancelledBill" detail={detail} read={port.tableChangeHistory} print={port.tableChangePrint} attempts={port.tableChangePrintAttempts} copies={port.tableChangeCopies} copyAttempts={port.tableChangeCopyAttempts} /> },
        { label: 'ย้ายรายการ', content: port.cancelledBillTransfers && <CancelledBillTransfers read={port.cancelledBillTransfers} subject={detail} print={port.cancelledTransferPrint} attempts={port.cancelledTransferPrintAttempts} copies={port.cancelledTransferCopies} copyAttempts={port.cancelledTransferCopyAttempts} /> },
        { label: 'ราคาก่อนส่ง', content: port.cancelledBillDraftPrices && <CancelledBillDraftPrices read={port.cancelledBillDraftPrices} subject={detail} /> },
        { label: 'ส่วนลดและราคา', content: port.cancelledBillAdjustments && <CancelledBillAdjustments onInspectOrderLine={onInspectOrderLine} read={port.cancelledBillAdjustments} subject={detail} /> },
        { label: 'เหตุการณ์', content: port.cancelledBillEvents && <CancelledBillEvents onInspectOrderLine={onInspectOrderLine} key={detail.receipt.command.commandRequestId} read={port.cancelledBillEvents} subject={detail} /> },
      ]} />
      </HistoryBillScope>
      </>}</section> : <p className="history-placeholder">เลือกบิลยกเลิกเพื่อดูหลักฐานที่บันทึกไว้</p>}
  </div>
}

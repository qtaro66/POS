import { HistoryFilterInput } from './HistoryFilterInput.tsx'
import { useHistoryFilterErrors } from './useHistoryFilterErrors.ts'
import { HistoryBillItems } from './HistoryBillItems.tsx'
import { HistoryBillScope } from './HistoryBillLinks.tsx'
import { HistoryPaging } from './HistoryPaging.tsx'
import { HistoryBillNavigation } from './HistoryBillNavigation.tsx'
import { HistorySections } from './HistorySections.tsx'
import { useHistoryNavigation, useOrderLineLink } from './useHistoryNavigation.ts'
import { historyRead } from './historyRead.ts'
import { TableChangeHistory } from './TableChangeHistory.tsx'
import { CashTransfers } from './CashTransfers.tsx'
import { CashPriceHistory } from './CashPriceHistory.tsx'
import { CancelledBillHistory, type CancelledBillHistoryPort } from './CancelledBillHistory.tsx'
import { KitchenReprintWorkspace, type KitchenReprintPort } from './KitchenReprintWorkspace.tsx'
import { CashHistoryContextPanels } from './CashHistoryContextPanels.tsx'
import { CashHistoryProductionOrders } from './CashHistoryProductionOrders.tsx'
import { CashHistoryEvents } from './CashHistoryEvents.tsx'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { CancelBillReceipt } from '../api/cancelBillContracts.ts'
import type { CashHistoryTarget } from '../ordering/cashCompletion.ts'
import type { OrderingReadClient } from '../ordering/readController.ts'
import { validateCashHistoryQuery } from '../api/cashHistoryContracts.ts'
import type { CashHistoryBill, CashHistoryDetail, CashHistoryDiscount, CashHistoryItem, CashHistoryPage, CashHistoryQuery, ReceiptOutcome } from '../api/cashHistoryContracts.ts'
import { HistoryReportLink } from './ClosingReportWorkspace.tsx'
import { HistoryReportReader, matchesReportPage, reportCashQuery, type ReportCashTarget } from './reportCashHistory.ts'
import './CashHistoryWorkspace.css'

type Port = Pick<OrderingReadClient, 'closingReports' | 'closingReportDetail' | 'cancelledTransferPrint' | 'cancelledTransferPrintAttempts' | 'cancelledTransferCopies' | 'cancelledTransferCopyAttempts' | 'cancelledBillPrintEvidence' | 'cancelledBillPrintAttempts' | 'cancelledBillOrders' | 'cancelledBillOrderDetail' | 'tableChangeCopies' | 'tableChangeCopyAttempts' | 'tableChangePrint' | 'tableChangePrintAttempts' | 'tableChangeHistory' | 'cancelledBillTransfers' | 'cancelledBillDraftPrices' | 'cancelledBillAdjustments' | 'cancelledBillEvents' | 'cancelledBills' | 'cancelledBillDetail' | 'kitchenReprintScope' | 'kitchenReprint' | 'kitchenReprintStatus' | 'cashHistory' | 'cashHistoryDetail' | 'cashTransferCopies' | 'cashTransferCopyAttempts' | 'cashTransferPrint' | 'cashTransferPrintAttempts' | 'cashTransfers' | 'cashPriceHistory' | 'cashHistoryEvents' | 'cashHistoryProductionOrders' | 'cashHistoryProductionOrderDetail' | 'cashHistoryShiftContext' | 'cashHistoryReceiptEvidence' | 'cashHistoryReceiptPreview' | 'cashHistoryPrintEvidence' | 'cashHistoryPrintAttempts' | 'cashHistoryKitchenReprints' | 'cashHistoryKitchenReprintAttempts'>
const money = (value: number) => value.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 20 })
const date = new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Bangkok' })
function Time({ value }: { value: string }) { return <time dateTime={value}>{date.format(new Date(value))}</time> }
const same = (left: CashHistoryItem, right: CashHistoryItem) => Object.keys(left).every(key => {
  if (key === 'orderBatchIds' && Array.isArray(left.orderBatchIds)) return Array.isArray(right.orderBatchIds) && left.orderBatchIds.length === right.orderBatchIds.length && left.orderBatchIds.every(id => right.orderBatchIds!.includes(id))
  return left[key as keyof CashHistoryItem] === right[key as keyof CashHistoryItem]
})
function Discount({ value }: { value: CashHistoryDiscount | null }) {
  return value ? <span>{value.kind === 'Percentage' ? `${value.requestedValue}%` : `${money(value.requestedValue)} บาท`} · ส่วนลดที่บันทึก {money(value.appliedAmount)} บาท</span> : <span>ไม่มีส่วนลดที่บันทึกไว้</span>
}
function Bill({ value, onInspectOrderLine }: { value: CashHistoryBill; onInspectOrderLine?: (lineId: string, origin: HTMLButtonElement) => void }) {
  return <section aria-label="รายการสินค้าจากใบคิดเงินเดิม" className="cash-history-bill">
    <h4>รายการสินค้าที่บันทึกไว้</h4>
    <p>รหัสโต๊ะ ณ คิดเงิน {value.tableId} · คำขอคิดเงินเดิม {value.paymentRequestId}</p>
    <p>คิดเงินเมื่อ <Time value={value.capturedAt} /> · ข้อมูลเมนูรุ่น {value.masterDataVersion} · นโยบายคำนวณรุ่น {value.calculationPolicyVersion}</p>
    <p>VAT ที่บันทึก {value.vatRate}% · ค่าบริการที่บันทึก {value.serviceChargeRate}%</p>
    {value.items.length === 0 ? <p>ใบคิดเงินเดิมบันทึกรายการสินค้าเป็นรายการว่าง</p> : <HistoryBillItems items={value.items}>{line => <>
      <h5 className="cash-history-recorded-text">{line.displayName}</h5>{onInspectOrderLine && <button type="button" onClick={event => onInspectOrderLine(line.orderLineId, event.currentTarget)}>ดูข้อมูลตอนส่งรายการนี้</button>}<p>ชุดออเดอร์ {line.orderBatchId} · รหัสรายการ {line.orderLineId}</p>
      <p>{line.fulfillmentType === 'DineIn' ? 'ทานที่ร้าน' : 'กลับบ้าน'} · จำนวนที่คิดเงิน {line.quantity} · ราคาต่อหน่วยที่บันทึก {money(line.unitPrice)} บาท</p>
      {line.options.length > 0 && <ul aria-label={'ตัวเลือกของ ' + line.orderLineId}>{line.options.map((option, index) => <li key={index} className="cash-history-recorded-text">{option.displayName} ×{option.quantityPerItem} ต่อหน่วย · {money(option.unitPrice)} บาท</li>)}</ul>}
      {line.comment !== null && <p className="cash-history-recorded-text">หมายเหตุ: {line.comment}</p>}
      <p>ยอดก่อนส่วนลดที่บันทึก {money(line.grossAmount)} บาท · <Discount value={line.discount} /> · ยอดหลังส่วนลดที่บันทึก {money(line.netAmount)} บาท</p>
    </>}</HistoryBillItems>}
    <p>ส่วนลดท้ายบิลเดิม: <Discount value={value.billDiscount} /></p>
    <p>ราคาและยอดเป็นข้อมูลที่บันทึกเดิม ไม่คำนวณใหม่ด้วยเมนูหรือนโยบายปัจจุบัน</p>
  </section>
}
function Detail({ item, branchId, read, tableChangeCopiesRead, tableChangeCopyAttemptsRead, tableChangesPrint, tableChangesAttempts, tableChangesRead, copiesRead, copyAttemptsRead, transferPrintRead, transferAttemptsRead, transferRead, priceRead, eventsRead, productionRead, productionDetailRead, shiftRead, receiptRead, previewRead, printRead, printAttemptsRead, reprintsRead, reprintAttemptsRead }: { tableChangeCopiesRead: Port['tableChangeCopies']; tableChangeCopyAttemptsRead: Port['tableChangeCopyAttempts']; tableChangesPrint: Port['tableChangePrint']; tableChangesAttempts: Port['tableChangePrintAttempts']; tableChangesRead: Port['tableChangeHistory']; copiesRead: Port['cashTransferCopies']; copyAttemptsRead: Port['cashTransferCopyAttempts']; transferPrintRead: Port['cashTransferPrint']; transferAttemptsRead: Port['cashTransferPrintAttempts']; transferRead: Port['cashTransfers']; priceRead: Port['cashPriceHistory']; reprintsRead: Port['cashHistoryKitchenReprints']; reprintAttemptsRead: Port['cashHistoryKitchenReprintAttempts']; printRead: Port['cashHistoryPrintEvidence']; printAttemptsRead: Port['cashHistoryPrintAttempts']; shiftRead: Port['cashHistoryShiftContext']; receiptRead: Port['cashHistoryReceiptEvidence']; previewRead: Port['cashHistoryReceiptPreview']; productionRead: Port['cashHistoryProductionOrders']; productionDetailRead: Port['cashHistoryProductionOrderDetail']; item: CashHistoryItem; branchId: string; read: Port['cashHistoryDetail']; eventsRead: Port['cashHistoryEvents'] }) {
  const [attempt, setAttempt] = useState(0)
  const { focus, inspectLine } = useOrderLineLink()
  const onInspectOrderLine = productionRead && productionDetailRead ? inspectLine : undefined
  const [snapshot, setSnapshot] = useState<{ owner: typeof read; value: CashHistoryDetail | null } | null>(null)
  useEffect(() => {
    const abort = new AbortController()
    if (read) void historyRead(abort.signal, signal => read(item.requestId, signal)).then(result => {
      if (!abort.signal.aborted) setSnapshot({ owner: read, value: result.kind === 'ok' && result.value.branchId === branchId && same(item, result.value.transaction) ? result.value : null })
    }).catch(() => { if (!abort.signal.aborted) setSnapshot({ owner: read, value: null }) })
    return () => abort.abort()
  }, [item, branchId, read, attempt])
  const current = snapshot?.owner === read ? snapshot : null
  const detail = current?.value, value = detail?.transaction
  return <>
    {!read ? <p>ยังไม่เชื่อมต่อรายละเอียดธุรกรรม</p> : !current ? <p role="status">กำลังอ่านรายละเอียดธุรกรรม</p> : !value || !detail ? <>
      <p role="alert">ยังอ่านรายละเอียดนี้ไม่ได้ กรุณาค้นหาใหม่</p>
      <button type="button" onClick={() => { setSnapshot(null); setAttempt(n => n + 1) }}>อ่านรายละเอียดธุรกรรมนี้ใหม่</button>
    </> : <>
      <h4>{value.receiptNumber}</h4><p>ชำระเงินสดสำเร็จ · วันธุรกิจ {value.businessDate}</p>
      <HistoryBillScope key={value.requestId} lines={detail.bill?.items} inspectOrder={onInspectOrderLine}>
      <HistorySections label="หัวข้อบิลเงินสด" sections={[
        { label: 'ยอดชำระ', content: <>
          <dl className="store-attribution"><div><dt>บันทึกเมื่อ</dt><dd><Time value={value.capturedAt} /></dd></div>
            <div><dt>รับเงินสด</dt><dd>{money(value.tenderedAmount)} บาท</dd></div><div><dt>ยอดชำระที่มีผล</dt><dd>{money(value.appliedAmount)} บาท</dd></div>
            <div><dt>เงินทอน</dt><dd>{money(value.changeAmount)} บาท</dd></div><div><dt>พนักงาน</dt><dd>{value.employeeId}</dd></div>
            <div><dt>อุปกรณ์ที่บันทึก</dt><dd>{value.deviceId}</dd></div><div><dt>รหัสรอบโต๊ะ</dt><dd>{value.tableSessionId}</dd></div>
            <div><dt>รอบร้าน / กะ</dt><dd>{value.storeSessionId} / {value.shiftId}</dd></div></dl>
          <p>สถานะใบเสร็จ ณ บันทึก: รอจำลองใบเสร็จ ไม่ใช่หลักฐานว่าสั่งพิมพ์แล้ว</p>
          {detail.financials ? <section aria-label="ยอดจาก snapshot เดิม"><h4>ยอดจากข้อมูลเดิม</h4><dl className="store-attribution">{([
            ['ยอดสินค้าก่อนส่วนลด', 'itemGrossAmount'], ['ส่วนลดสินค้า', 'lineDiscountAmount'], ['ส่วนลดท้ายบิล', 'billDiscountAmount'],
            ['ค่าบริการ', 'serviceChargeAmount'], ['ยอดก่อนปัดเศษ', 'totalBeforeRounding'], ['ปัดเศษ', 'roundingAdjustment'],
            ['ยอดสุทธิ', 'amountDue'], ['VAT รวมในราคา', 'vatInclusiveAmount'], ['ยอดก่อน VAT', 'amountBeforeVat'],
          ] as const).map(([label, key]) => <div key={key}><dt>{label}</dt><dd>{money(detail.financials![key])} บาท</dd></div>)}</dl></section> : <p>รายการเดิมไม่มีรายละเอียดส่วนลด ภาษี และยอดแยกที่บันทึกไว้</p>}
        </> },
        { label: 'รายการสินค้า', content: detail.bill ? <Bill value={detail.bill} onInspectOrderLine={onInspectOrderLine} /> : <p>{detail.bill === null ? 'รายการเดิมไม่ได้บันทึกรายละเอียดสินค้าที่อ่านได้' : 'ยังไม่ทราบรายละเอียดสินค้าเดิมจากบริการสาขารุ่นนี้'} ไม่คำนวณย้อนหลังจากข้อมูลปัจจุบัน</p> },
        { label: 'เปลี่ยนโต๊ะ', content: tableChangesRead && detail.bill && <TableChangeHistory kind="CashSale" detail={detail} read={tableChangesRead} print={tableChangesPrint} attempts={tableChangesAttempts} copies={tableChangeCopiesRead} copyAttempts={tableChangeCopyAttemptsRead} /> },
        { label: 'ย้ายรายการ', content: transferRead && detail.bill && <CashTransfers read={transferRead} subject={detail} printRead={transferPrintRead} attemptsRead={transferAttemptsRead} copiesRead={copiesRead} copyAttemptsRead={copyAttemptsRead} /> },
        { label: 'ส่วนลดและราคา', content: priceRead && detail.bill && <CashPriceHistory onInspectOrderLine={onInspectOrderLine} read={priceRead} subject={detail} /> },
        { label: 'กะและใบเสร็จ', content: <CashHistoryContextPanels shiftRead={shiftRead} receiptRead={receiptRead} previewRead={previewRead} branchId={detail.branchId} item={value} /> },
        { label: 'เหตุการณ์', content: <CashHistoryEvents onInspectOrderLine={onInspectOrderLine} read={eventsRead} branchId={detail.branchId} requestId={value.requestId} tableSessionId={value.tableSessionId} /> },
        { label: 'งานผลิต', content: <CashHistoryProductionOrders reprintsRead={reprintsRead} reprintAttemptsRead={reprintAttemptsRead} printRead={printRead} attemptsRead={printAttemptsRead} read={productionRead} detailRead={productionDetailRead} branchId={detail.branchId} requestId={value.requestId} tableSessionId={value.tableSessionId} focus={focus} /> },
      ]} />
      </HistoryBillScope>
      <p>หลักฐานนี้ไม่ครอบคลุมเหตุการณ์ปรับราคาหรือมูลค่าการยกเลิกที่ไม่ได้บันทึกไว้</p>
    </>}
  </>
}
const outcomes: Record<ReceiptOutcome, string> = {
  Simulated: 'จำลองสำเร็จ', Failed: 'จำลองไม่สำเร็จ', Unrecorded: 'ยังไม่มีผลจำลอง',
}

function matchesReceipt(page: CashHistoryPage, target: CashHistoryTarget) {
  const [item] = page.items
  return page.branchId === target.branchId && page.businessDate === target.businessDate &&
    page.nextCursor === null && page.items.length === 1 && item.businessDate === target.businessDate &&
    item.requestId === target.requestId && item.receiptNumber === target.receipt && item.tableSessionId === target.tableSessionId
}

function Results({ port, query, target, report }: { port: Port; query: CashHistoryQuery; target?: CashHistoryTarget; report?: ReportCashTarget }) {
  const read = port.cashHistory
  const [snapshot, setSnapshot] = useState<{
    owner: typeof read; page: CashHistoryPage | null; consumed: ReadonlySet<string>
  } | null>(null)
  const [selected, setSelected] = useState<CashHistoryItem | null>(null)
  const list = useRef<HTMLOListElement>(null)
  const { origin, heading, open: openDetail, moveToBill, returnToRow } = useHistoryNavigation(!!target && !!selected)
  const [moreState, setMoreState] = useState({ loading: false, error: '' })
  const continuation = useRef<AbortController | null>(null)
  useEffect(() => {
    const abort = new AbortController()
    if (read) void historyRead(abort.signal, signal => read(query, signal)).then(result => {
      if (abort.signal.aborted) return
      const page = result.kind === 'ok' ? result.value : null
      const accepted = page && ((target && !matchesReceipt(page, target)) || (report && !matchesReportPage(page, report))) ? null : page
      setSnapshot({ owner: read, page: accepted, consumed: new Set() })
      if (target && accepted) setSelected(accepted.items[0])
    }).catch(() => { if (!abort.signal.aborted) setSnapshot({ owner: read, page: null, consumed: new Set() }) })
    return () => { abort.abort(); continuation.current?.abort() }
  }, [query, read, target, report])
  const current = snapshot?.owner === read ? snapshot : null, page = current?.page
  async function more() {
    if (!read || !current || !page?.nextCursor || moreState.loading) return
    const cursor = page.nextCursor
    const abort = new AbortController(); continuation.current = abort; setMoreState({ loading: true, error: '' })
    try {
      const result = await historyRead(abort.signal, signal => read({ ...query, cursor }, signal))
      if (abort.signal.aborted) return
      // Only consume the cursor after accepting the whole page. A rejected read can be retried.
      const consumed = new Set(current.consumed).add(cursor)
      const requests = new Set(page.items.map(item => item.requestId))
      const receipts = new Set(page.items.map(item => item.receiptNumber))
      if (result.kind !== 'ok' || result.value.branchId !== page.branchId || result.value.businessDate !== page.businessDate ||
        (report && !matchesReportPage(result.value, report)) ||
        Boolean(result.value.criteria) !== Boolean(page.criteria) || result.value.items.length === 0 ||
        (result.value.nextCursor !== null && consumed.has(result.value.nextCursor)) ||
        result.value.items.some(item => requests.has(item.requestId) || receipts.has(item.receiptNumber))) {
        setMoreState({ loading: false, error: 'ยังอ่านหน้าถัดไปไม่ได้ กรุณาค้นหาใหม่' }); return
      }
      setSnapshot({ owner: read, consumed, page: { ...page, nextCursor: result.value.nextCursor, items: [...page.items, ...result.value.items] } })
    } catch { if (!abort.signal.aborted) setMoreState({ loading: false, error: 'ยังอ่านหน้าถัดไปไม่ได้ กรุณาค้นหาใหม่' }) }
    finally { if (!abort.signal.aborted) setMoreState(previous => ({ ...previous, loading: false })) }
  }
  return <div className="cash-history-split"><section className="history-results" aria-label="รายการธุรกรรมเงินสด">
    <h3>รายการล่าสุดก่อน</h3>
    {!read ? <p>ยังไม่เชื่อมต่อประวัติธุรกรรม</p> : !current ? <p role="status">กำลังอ่านประวัติธุรกรรม</p> : !page ? <p role="alert">{report ? 'ยังยืนยันรายการเงินสดตามรายงานปิดไม่ได้ กรุณาอ่านประวัติใหม่' : target ? 'ยังยืนยันใบเสร็จที่เลือกไม่ได้ กรุณาอ่านประวัติใหม่' : 'ยังอ่านประวัติธุรกรรมไม่ได้ กรุณาค้นหาใหม่'}</p> : <>
      <section aria-label="เงื่อนไขผลการค้นหาที่แสดง" data-testid="cash-history-applied-search">
        <h4>เงื่อนไขผลการค้นหาที่แสดง</h4>
        <p>{page.criteria ? 'สาขายืนยันเงื่อนไขการค้นหานี้แล้ว' : 'ยังไม่มีข้อมูลยืนยันเงื่อนไขการค้นหาจากสาขา'}</p>
        {query.receiptOutcome && <p>ผลจำลองใบเสร็จเมื่อเริ่มค้นหา · {outcomes[query.receiptOutcome]} · เปิดรายละเอียดเพื่อดูผลล่าสุด การจำลองไม่ยืนยันการพิมพ์จริง</p>}
        {query.allDates && <p>ขอบเขตวันธุรกิจ: ทุกวันที่บันทึกในสาขา</p>}
        <p>{query.allDates ? 'วันอ้างอิงเริ่มอ่านจากสาขา' : 'วันธุรกิจ'} {page.businessDate} · {query.businessDate === undefined ? 'วันเริ่มค้นหาจากสาขา' : 'วันที่ระบุในการค้นหา'} · เริ่มอ่านเมื่อ <Time value={page.asOf} /></p>
        <p>{query.allDates ? 'หน้าถัดไปยังค้นทุกวันด้วยเงื่อนไขเดิม' : 'หน้าถัดไปใช้วันธุรกิจและเงื่อนไขเดิม'} แต่แต่ละหน้าอาจอ่านคนละเวลา</p>
        <dl className="store-attribution">{([
          ['เลขใบเสร็จ', query.receiptNumber ?? 'ไม่จำกัด'], ['รหัสรอบโต๊ะ', query.tableSessionId ?? 'ไม่จำกัด'],
          ['รหัสโต๊ะ ณ คิดเงิน', query.tableId ?? 'ไม่จำกัด'], ['รหัสชุดออเดอร์เดิม', query.orderBatchId ?? 'ไม่จำกัด'],
          ['รหัสพนักงานที่รับเงินเดิม', query.employeeId ?? 'ไม่จำกัด'], ['รหัสรอบร้านเดิม', query.storeSessionId ?? 'ไม่จำกัด'], ['รหัสกะเดิม', query.shiftId ?? 'ไม่จำกัด'],
          ['ช่องทางชำระ', query.paymentMethod === 'Cash' ? 'เงินสด' : 'ทั้งหมดที่รองรับ'],
          ['สถานะธุรกรรม', query.status === 'Completed' ? 'ชำระสำเร็จ' : 'ทั้งหมดที่รองรับ'],
        ] as const).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      </section>
      {page.items.length === 0 ? <p>ไม่พบธุรกรรมตามตัวกรองนี้</p> : <ol ref={list} className="cash-history-list">{page.items.map(item => <li key={item.requestId}>
        <button ref={selected === item ? origin : undefined} type="button" aria-pressed={selected?.requestId === item.requestId} onClick={event => { openDetail(event.currentTarget); setSelected(item) }}>
          <strong>{item.receiptNumber}</strong><span>เงินสด · ชำระสำเร็จ · {money(item.appliedAmount)} บาท</span>
          <span>{item.tableId ? `รหัสโต๊ะเดิม ${item.tableId}` : item.tableId === null ? 'ไม่มีรหัสโต๊ะเดิมที่บันทึกไว้' : 'ยังไม่ทราบรหัสโต๊ะเดิม'}</span>
          {item.orderBatchIds && <span>ชุดออเดอร์เดิม {item.orderBatchIds.join(', ') || 'ไม่มีรายการชุดออเดอร์'}</span>}
          <Time value={item.capturedAt} /></button>
      </li>)}</ol>}
      <HistoryPaging list={list} count={page.items.length} hasMore={!!page.nextCursor} loading={moreState.loading}
        label={moreState.loading ? 'กำลังอ่านหน้าถัดไป' : 'อ่านธุรกรรมเพิ่มเติม'} error={moreState.error} onMore={more} />
    </>}
  </section>{selected && page ? <section key={selected.requestId} aria-label="รายละเอียดธุรกรรมเงินสด" className="cash-history-detail">
    <header className="history-detail-header">
      <h3 tabIndex={-1} ref={heading}>รายละเอียดที่บันทึกไว้</h3>
      <button type="button" onClick={() => { setSelected(null); returnToRow() }}>กลับไปรายการเงินสด</button>
    </header>
    <HistoryBillNavigation items={page.items} selected={selected} onSelect={item => { moveToBill(); setSelected(item) }} />
    <Detail item={selected} branchId={page.branchId} read={port.cashHistoryDetail} tableChangesRead={port.tableChangeHistory} tableChangesPrint={port.tableChangePrint} tableChangeCopiesRead={port.tableChangeCopies} tableChangeCopyAttemptsRead={port.tableChangeCopyAttempts} tableChangesAttempts={port.tableChangePrintAttempts} copiesRead={port.cashTransferCopies} copyAttemptsRead={port.cashTransferCopyAttempts} transferPrintRead={port.cashTransferPrint} transferAttemptsRead={port.cashTransferPrintAttempts} transferRead={port.cashTransfers} priceRead={port.cashPriceHistory} eventsRead={port.cashHistoryEvents} productionRead={port.cashHistoryProductionOrders} productionDetailRead={port.cashHistoryProductionOrderDetail} shiftRead={port.cashHistoryShiftContext} receiptRead={port.cashHistoryReceiptEvidence} previewRead={port.cashHistoryReceiptPreview} printRead={port.cashHistoryPrintEvidence} printAttemptsRead={port.cashHistoryPrintAttempts} reprintsRead={port.cashHistoryKitchenReprints} reprintAttemptsRead={port.cashHistoryKitchenReprintAttempts} />
  </section> : <p className="history-placeholder">เลือกรายการเพื่อดูรายละเอียดที่บันทึกไว้</p>}</div>
}
function Workspace({ port, target }: { port: Port; target?: CashHistoryTarget | ReportCashTarget }) {
  const [linked, setLinked] = useState(target)
  const report = linked && 'reportRequestId' in linked ? linked : undefined
  const [query, setQuery] = useState<CashHistoryQuery>(() => {
    if (!target) return { limit: 20 }
    if ('reportRequestId' in target) return reportCashQuery(target)
    return { limit: 20, businessDate: target.businessDate, receiptNumber: target.receipt, tableSessionId: target.tableSessionId }
  })
  const [source, setSource] = useState({ list: port.cashHistory, detail: port.cashHistoryDetail, revision: 0 })
  if (source.list !== port.cashHistory || source.detail !== port.cashHistoryDetail) {
    setSource({ list: port.cashHistory, detail: port.cashHistoryDetail, revision: source.revision + 1 })
  }
  const dateFilter = useRef<HTMLSelectElement>(null)
  const { form, invalid, reject, clearErrors } = useHistoryFilterErrors()
  const [dateMode, setDateMode] = useState<'Today' | 'Date' | 'All'>(target ? 'Date' : 'Today')
  const [day, setDay] = useState(target?.businessDate ?? '')
  const [receipt, setReceipt] = useState(query.receiptNumber ?? '')
  const [table, setTable] = useState(query.tableSessionId ?? '')
  const [employee, setEmployee] = useState(''), [store, setStore] = useState(query.storeSessionId ?? ''), [shift, setShift] = useState(query.shiftId ?? '')
  const [recordedTable, setRecordedTable] = useState(''), [batch, setBatch] = useState('')
  const [outcome, setOutcome] = useState<ReceiptOutcome | 'All'>('All')
  const [method, setMethod] = useState<'All' | 'Cash'>('All'), [status, setStatus] = useState<'All' | 'Completed'>('All')
  const [revision, setRevision] = useState(0)
  const draft: CashHistoryQuery = { limit: 20, paymentMethod: method, status,
    ...(outcome === 'All' ? {} : { receiptOutcome: outcome }),
    ...(dateMode === 'All' ? { allDates: true } : dateMode === 'Date' ? { businessDate: day } : {}), ...(receipt.trim() ? { receiptNumber: receipt.trim() } : {}), ...(table.trim() ? { tableSessionId: table.trim() } : {}),
    ...(employee.trim() ? { employeeId: employee.trim() } : {}), ...(store.trim() ? { storeSessionId: store.trim() } : {}), ...(shift.trim() ? { shiftId: shift.trim() } : {}),
    ...(recordedTable.trim() ? { tableId: recordedTable.trim() } : {}), ...(batch.trim() ? { orderBatchId: batch.trim() } : {}) }
  const dirty = (dateMode === 'Date' && !day) || (['allDates', 'businessDate', 'receiptNumber', 'tableSessionId', 'tableId', 'orderBatchId', 'employeeId', 'storeSessionId', 'shiftId', 'paymentMethod', 'status', 'receiptOutcome'] as const)
    .some(key => (draft[key] ?? (key === 'paymentMethod' || key === 'status' ? 'All' : '')) !==
      (query[key] ?? (key === 'paymentMethod' || key === 'status' ? 'All' : '')))
  function fillFilters(value: CashHistoryQuery) {
    setDateMode(value.allDates ? 'All' : value.businessDate ? 'Date' : 'Today')
    setDay(value.businessDate ?? '')
    setReceipt(value.receiptNumber ?? '')
    setTable(value.tableSessionId ?? '')
    setRecordedTable(value.tableId ?? '')
    setBatch(value.orderBatchId ?? '')
    setEmployee(value.employeeId ?? '')
    setStore(value.storeSessionId ?? '')
    setShift(value.shiftId ?? '')
    setMethod(value.paymentMethod ?? 'All')
    setStatus(value.status ?? 'All')
    setOutcome(value.receiptOutcome ?? 'All')
    clearErrors()
  }
  function apply(event: FormEvent) {
    event.preventDefault()
    try { validateCashHistoryQuery(draft) }
    catch { reject(); return }
    clearErrors()
    setLinked(undefined)
    setQuery(draft)
    setRevision(value => value + 1)
  }
  function resetFilters() {
    const defaults = { limit: 20 }
    fillFilters(defaults)
    setLinked(undefined)
    setQuery(defaults)
    setRevision(value => value + 1)
  }
  return <section className="panel cash-history-workspace" aria-label="ประวัติรายการชำระเงินสด">
    <header className="page-header"><h2>ประวัติธุรกรรม</h2><button type="button" onClick={() => setRevision(value => value + 1)}>อ่านประวัติใหม่</button></header>
    <p>อ่านอย่างเดียว · มุมมองนี้แสดงรายการชำระเงินสดที่บันทึกไว้ในสาขานี้ ใบเสร็จเป็นข้อมูลจากขั้นตอนจำลองในระบบปัจจุบัน</p>
    {report ? <section aria-label="เงื่อนไขจากรายงานปิด">
      <p>เปิดจากรายงานปิด · วันธุรกิจ {report.businessDate} · รอบร้าน {report.storeSessionId} · {report.shiftId ? 'กะ ' + report.shiftId : 'ทุกกะในรอบร้าน'}</p>
      <p>คำขอปิด {report.reportRequestId} · แสดงบิลเงินสดที่สาขาอ่านได้ในขณะนี้ ยอดในรายงานยังเป็นยอดที่บันทึกไว้เมื่อปิด</p>
      <HistoryReportLink source={report} />
    </section> : <p>{linked && 'receipt' in linked ? 'เปิดจากใบเสร็จ ' + linked.receipt + ' · วันธุรกิจ ' + linked.businessDate : 'มุมมองเงินสดนี้เริ่มต้นด้วยวันธุรกิจปัจจุบันจากสาขา'}</p>}
    <form ref={form} className="cash-history-filters" onSubmit={apply} onChange={clearErrors}>
      <label>ช่วงวันธุรกรรมเงินสด<select ref={dateFilter} value={dateMode} onChange={event => { const value = event.target.value as typeof dateMode; setDateMode(value); if (value !== 'Date') setDay('') }}><option value="Today">วันนี้ของสาขา</option><option value="Date">วันที่ระบุ</option><option value="All">ทุกวัน</option></select></label>
      <HistoryFilterInput label="วันธุรกิจ" kind="date" value={day} disabled={dateMode === 'All'} required={dateMode === 'Date'}
        onChange={value => { setDay(value); setDateMode(value ? 'Date' : 'Today') }} invalid={invalid} />
      <HistoryFilterInput label="เลขใบเสร็จ" kind="receipt" value={receipt} onChange={setReceipt} invalid={invalid} />
      <HistoryFilterInput label="รหัสรอบโต๊ะ" kind="identifier" value={table} onChange={setTable} invalid={invalid} />
      <HistoryFilterInput label="รหัสโต๊ะ ณ คิดเงิน" kind="identifier" value={recordedTable} onChange={setRecordedTable} invalid={invalid} />
      <HistoryFilterInput label="รหัสชุดออเดอร์เดิม" kind="identifier" value={batch} onChange={setBatch} invalid={invalid} />
      <HistoryFilterInput label="รหัสพนักงานที่รับเงินเดิม" kind="identifier" value={employee} onChange={setEmployee} invalid={invalid} />
      <HistoryFilterInput label="รหัสรอบร้านเดิม" kind="identifier" value={store} onChange={setStore} invalid={invalid} />
      <HistoryFilterInput label="รหัสกะเดิม" kind="identifier" value={shift} onChange={setShift} invalid={invalid} />
      <label>ช่องทางชำระ<select value={method} onChange={event => setMethod(event.target.value as 'All' | 'Cash')}><option value="All">ทั้งหมดที่รองรับ</option><option value="Cash">เงินสด</option></select></label>
      <label>สถานะธุรกรรม<select value={status} onChange={event => setStatus(event.target.value as 'All' | 'Completed')}><option value="All">ทั้งหมดที่รองรับ</option><option value="Completed">ชำระสำเร็จ</option></select></label>
      <label>ผลจำลองใบเสร็จ<select value={outcome} onChange={event => setOutcome(event.target.value as ReceiptOutcome | 'All')}>
        <option value="All">ทั้งหมด</option>
        {Object.entries(outcomes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <button type="submit">ค้นหาธุรกรรม</button>
      <button type="button" onClick={resetFilters}>ล้างตัวกรองธุรกรรม</button>
      {dirty && <button type="button" onClick={() => { fillFilters(query); dateFilter.current?.focus() }}>คืนค่าตัวกรองเงินสดที่ใช้ค้นหา</button>}
    </form>
    {invalid && <p role="alert">ตรวจวันธุรกิจ เลขใบเสร็จ และรหัสค้นหาเงินสด ผลลัพธ์ยังเป็นเงื่อนไขเดิม</p>}
    {dirty && <p role="status">ยังไม่ได้ใช้ตัวกรองที่แก้ไข กดค้นหาธุรกรรมเพื่อเปลี่ยนผลลัพธ์ การอ่านประวัติใหม่ยังใช้เงื่อนไขเดิม</p>}
    <Results key={JSON.stringify([source.revision, query, revision])} port={port} query={query} report={report} target={linked && 'receipt' in linked ? linked : undefined} />
  </section>
}
export function CashHistoryWorkspace({ port, scopeKey, target }: { port: Port; scopeKey: string; target?: CashHistoryTarget | CancelBillReceipt | ReportCashTarget }) {
  const cancellation = target && 'command' in target ? target : undefined
  const cancelledHistory = port.cancelledBills && port.cancelledBillDetail &&
    <CancelledBillHistory port={port as CancelledBillHistoryPort} scopeKey={scopeKey} target={cancellation} />
  return <KitchenReprintWorkspace key={scopeKey} port={port.kitchenReprintScope && port.kitchenReprint && port.kitchenReprintStatus ? port as KitchenReprintPort : undefined}>
    {cancellation && cancelledHistory}
    <HistoryReportReader.Provider value={port.closingReports && port.closingReportDetail}>
      <Workspace port={port} target={target && 'command' in target ? undefined : target} />
    </HistoryReportReader.Provider>
    {!cancellation && cancelledHistory}
  </KitchenReprintWorkspace>
}

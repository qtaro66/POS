import { useEffect, useRef, useState } from 'react'
import { useTransferCommand, useTransferOwnerKey } from './useTransferCommand.ts'
import type { OrderingEntryPort } from './OrderEntryWorkspace.tsx'
import { strings } from './strings.ts'
import type { AcceptedLine, SessionDetail } from '../api/orderingContracts.ts'
import { TransferItemsRejected, validateTransferItemsRequest, type TransferItemsPreview, type TransferItemsReceipt, type TransferItemsRequest, type TransferItemsTotals } from '../api/transferItemsContracts.ts'
import { useTableChoices } from './useTableChoices.ts'
import { createTransferItemsJournal } from './transferItemsJournal.ts'
import { TransferNoticeStatus } from './TransferNoticeStatus.tsx'
import { isTransferNoticeIdentifier } from '../api/transferNoticeContracts.ts'

type Props = { port: OrderingEntryPort; detail: SessionDetail | null; refresh: () => void }
type Outcome = { kind: 'accepted'; receipt: TransferItemsReceipt } | { kind: 'rejected' }

export function TransferItems(props: Props) {
  const owner = useTransferOwnerKey(props.port.client, props.port.factory)
  return <TransferItemsScope key={JSON.stringify([owner, props.port.client.noticeReprintScope])} {...props} />
}

function TransferItemsScope({ port, detail, refresh }: Props) {
  const { client } = port
  const [journal] = useState(() => createTransferItemsJournal(client.noticeReprintScope, port.factory))
  const selection = JSON.stringify([detail?.session.tableSessionId, detail?.session.tableVersion, detail?.session.status, detail?.hasOpenCancellationRequest])
  // A revised source must also retire a pending preview, without resetting command recovery.
  const lines = detail?.batches.flatMap(batch => batch.lines).filter(line => line.status === 'Active' && line.activeQuantity > 0) ?? []
  const formKey = JSON.stringify([selection, detail?.session.tableId, lines])
  const scopeKey = 'pos-last-transfer-items:' + JSON.stringify(port.client.noticeReprintScope)
  const [last, setLast] = useState<{ requestId: string; tableSessionId: string } | null>(() => {
    try { const value = JSON.parse(sessionStorage.getItem(scopeKey) ?? 'null'); return value && Object.keys(value).length === 2 && isTransferNoticeIdentifier(value.requestId) && isTransferNoticeIdentifier(value.tableSessionId) ? value : null } catch { return null }
  })
  const [warning, setWarning] = useState(false)
  function accepted(receipt: TransferItemsReceipt) {
    const reference = { requestId: receipt.preview.commandRequestId, tableSessionId: receipt.preview.sourceSessionId }
    setLast(reference); try { sessionStorage.setItem(scopeKey, JSON.stringify(reference)); setWarning(false) } catch { setWarning(true) }
  }
  const [refreshFailed, setRefreshFailed] = useState(false)
  const { view, busy, ready, submit, read, replay, reread } = useTransferCommand<TransferItemsRequest, Outcome>(journal, {
    async post(intent, signal) {
      try { return { kind: 'accepted', receipt: await client.commitTransferItems(intent, signal) } }
      catch (failure) {
        if (failure instanceof TransferItemsRejected) return { kind: 'rejected' }
        throw failure
      }
    },
    async lookup(intent, signal) {
      const result = await client.readTransferItems(intent, signal)
      return result.kind === 'ok' ? { kind: 'accepted', receipt: result.value } : null
    },
    resolved(result) {
      if (result.kind === 'accepted') accepted(result.receipt)
      try { refresh(); setRefreshFailed(false) } catch { setRefreshFailed(true) }
    },
  }, selection)
  return <section className="change-table-panel transfer-items" aria-label="ย้ายรายการข้ามโต๊ะ">
    <h3>ย้ายรายการข้ามโต๊ะ</h3>
    {view.kind === 'blocked' && <p role="alert">{view.reason === 'storage' ? 'บันทึกกู้คำสั่งไม่พร้อม ยังย้ายรายการไม่ได้' :
      view.reason === 'save' ? 'บันทึกคำขอย้ายรายการไม่ได้ ยังไม่ได้ส่งคำสั่ง กรุณาอ่านคำขอในเครื่องอีกครั้ง' :
        'ตรวจสอบคำขอย้ายรายการเดิมในเครื่องไม่ได้ จึงไม่ได้ส่งคำสั่ง กรุณาตรวจคำขอในแท็บอื่นแล้วอ่านอีกครั้ง'}</p>}
    {view.kind === 'saving' && <p role="status">กำลังบันทึกและตรวจสอบคำขอย้ายรายการ</p>}
    {view.kind === 'resolved' && <>
      {view.result.kind === 'accepted'
        ? <p role="status">ย้ายรายการแล้ว · {view.result.receipt.preview.sourceTableId} → {view.result.receipt.preview.destinationTableId}</p>
        : <p role="alert">Branch ปฏิเสธการย้าย กรุณาตรวจข้อมูลและแสดงยอดใหม่ก่อนยืนยัน</p>}
      {view.cleanup && !busy && <p role="alert">ทราบผลจากสาขาแล้ว แต่ยังล้างคำขอในเครื่องไม่ได้ อ่านคำขออีกครั้งโดยไม่ส่งคำสั่งย้ายซ้ำ</p>}
    </>}
    {(view.kind === 'blocked' || (view.kind === 'resolved' && view.cleanup)) &&
      <button disabled={busy} onClick={reread}>อ่านคำขอย้ายรายการอีกครั้ง</button>}
    {view.kind === 'pending' && <div>
      <p>คำสั่งย้ายรายการเดิมรอยืนยันผล</p>
      <p>คำขอ {view.intent.commandRequestId} · เหตุผล {view.intent.reason}</p>
      {view.issue && <p role="alert">{view.issue === 'notFound' ? 'ยังไม่พบคำสั่งเดิม ยืนยันส่งคำสั่งเดิมซ้ำได้ ห้ามสร้างคำสั่งใหม่แทน' : 'ยังยืนยันผลย้ายรายการไม่ได้ กรุณาตรวจคำสั่งเดิมก่อนทำรายการใหม่'}</p>}
      <button disabled={busy} onClick={read}>ตรวจผลย้ายรายการเดิม</button>
      <button disabled={busy} onClick={replay}>ยืนยันส่งคำสั่งย้ายรายการเดิมซ้ำ</button>
    </div>}
    {(ready || view.kind === 'loading') && <TransferItemsForm key={formKey} lines={lines} client={client} detail={detail} loaded={ready && !busy} submit={submit} />}
    {refreshFailed && <p role="alert">อ่านข้อมูลโต๊ะล่าสุดไม่ได้ กรุณารีเฟรชข้อมูล</p>}
    {warning && <p role="status">ย้ายรายการแล้ว แต่บันทึกลิงก์ใบแจ้งในเครื่องไม่ได้</p>}
    {last && <TransferNoticeStatus client={client} reference={last} />}
  </section>
}
function Totals({ label, before, after }: { label: string; before: TransferItemsTotals; after: TransferItemsTotals }) {
  const money = (value: number) => value.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return <div><h4>{label}</h4><p>ยอดก่อนย้าย {money(before.amountDue)} → หลังย้าย {money(after.amountDue)} บาท</p>
    <p>ส่วนลดรายการ {money(after.lineDiscountAmount)} · ส่วนลดท้ายบิล {money(after.billDiscountAmount)} · Service Charge {money(after.serviceChargeAmount)} · VAT ในยอด {money(after.vatInclusiveAmount)} · ปรับเศษ {money(after.roundingAdjustment)}</p></div>
}

function LineDetails({ line }: { line: AcceptedLine }) {
  return <>
    <p>{line.fulfillmentType === 'DineIn' ? strings.dineIn : strings.takeaway}</p>
    {line.options.map((option, index) => <p key={index}>+ {option.displayName} ×{option.quantityPerItem} ต่อหน่วย</p>)}
    {line.comment && <p>หมายเหตุ: {line.comment}</p>}
  </>
}

type ReviewedLine = { line: AcceptedLine; number: number; notifyQuantity: number }

function TransferItemsForm({ client, detail, lines, loaded, submit }: {
  lines: readonly AcceptedLine[]
  client: OrderingEntryPort['client']; detail: SessionDetail | null; loaded: boolean; submit: (intent: TransferItemsRequest) => void
}) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [reason, setReason] = useState('')
  const [quantities, setQuantities] = useState<Record<string, string>>({}), [notifications, setNotifications] = useState<Record<string, string>>({})
  const [view, setView] = useState<{ key: string; request: TransferItemsRequest; preview: TransferItemsPreview; rows: ReviewedLine[] }>()
  const previewRequest = useRef<AbortController | null>(null)
  useEffect(() => () => { previewRequest.current?.abort() }, [])
  const source = detail?.session.status === 'Ordering' ? detail.session.tableSessionId : null
  const destinations = useTableChoices(client.activeTables, loaded ? source : null)
  const { value: result, destination } = destinations
  const tables = result?.kind === 'ok' ? result.value.sessions.filter(table =>
    table.status === 'Ordering' && table.tableSessionId !== source) : []
  const target = tables.find(table => table.tableSessionId === destination)
  const selected = lines.filter(line => Number(quantities[line.orderLineId] ?? '0') > 0).map(line => ({ orderLineId: line.orderLineId, quantity: Number(quantities[line.orderLineId]), notifyQuantity: line.productionStationId == null ? 0 : Number(notifications[line.orderLineId] ?? quantities[line.orderLineId]) }))
  const key = JSON.stringify([detail?.session, destination, target?.tableVersion, reason.trim(), quantities, notifications])
  const confirmed = view?.key === key ? view : undefined
  const valid = loaded && !busy && detail?.session.status === 'Ordering' && !detail.hasOpenCancellationRequest && target && reason.trim() && selected.length > 0 && lines.every(line => line.productionStationId !== undefined) &&
    lines.every(line => /^\d+$/.test(quantities[line.orderLineId] ?? '0') && Number(quantities[line.orderLineId] ?? 0) <= line.activeQuantity) && selected.every(item => /^\d+$/.test(notifications[item.orderLineId] ?? quantities[item.orderLineId] ?? '0') && Number.isSafeInteger(item.quantity) && Number.isSafeInteger(item.notifyQuantity) && item.notifyQuantity >= 0 && item.notifyQuantity <= item.quantity)
  function discardPreview() {
    setView(undefined)
    setError('')
  }
  async function showPreview() {
    if (!valid || !detail || !target || previewRequest.current) return
    const owner = new AbortController()
    previewRequest.current = owner
    setBusy(true); setView(undefined); setError('')
    try {
      const request = validateTransferItemsRequest({ schemaVersion: 1, commandRequestId: crypto.randomUUID(), sourceSessionId: detail.session.tableSessionId, sourceVersion: detail.session.tableVersion,
        destinationSessionId: target.tableSessionId, destinationVersion: target.tableVersion, reason: reason.trim(), items: selected, previewToken: null })
      const preview = await client.previewTransferItems(request, owner.signal)
      if (owner.signal.aborted) return
      // The parser binds IDs, versions and moved quantities. Check the remaining display facts
      // against this visit before joining the frozen options and notes by source line ID.
      const byId = new Map(lines.map((line, index) => [line.orderLineId, { line, number: index + 1 }]))
      const rows: ReviewedLine[] = []
      for (const [index, allocation] of preview.lines.entries()) {
        const row = byId.get(allocation.sourceOrderLineId), item = request.items[index]
        if (!row || item?.orderLineId !== allocation.sourceOrderLineId ||
          row.line.activeQuantity !== allocation.availableQuantity || row.line.displayName !== allocation.displayName) break
        rows.push({ ...row, notifyQuantity: item.notifyQuantity })
      }
      if (preview.sourceTableId !== detail.session.tableId || preview.destinationTableId !== target.tableId ||
        rows.length !== request.items.length || rows.length !== preview.lines.length) {
        setError('ข้อมูลโต๊ะหรือรายการไม่ตรงกับยอดจากสาขา กรุณารีเฟรชข้อมูลแล้วเลือกใหม่')
        return
      }
      setView({ key, request: validateTransferItemsRequest({ ...request, previewToken: preview.previewToken }), preview, rows })
    } catch {
      if (!owner.signal.aborted) setError('แสดงยอดไม่ได้ กรุณาตรวจข้อมูลและแสดงยอดใหม่อีกครั้ง')
    } finally {
      previewRequest.current = null
      if (!owner.signal.aborted) setBusy(false)
    }
  }
  return <>
    {error && <p role="alert">{error}</p>}
    {!detail || detail.session.status !== 'Ordering' ? <p>เลือกโต๊ะที่กำลังสั่งเพื่อย้ายรายการ</p> : <>
      {result !== undefined && result?.kind !== 'ok' && <><p role="alert">อ่านโต๊ะปลายทางไม่ได้ กรุณาโหลดใหม่</p>
        <button onClick={destinations.refresh}>อ่านโต๊ะรับรายการอีกครั้ง</button></>}
      <div onChange={discardPreview}>
        <label>โต๊ะรับรายการ<select disabled={busy || result?.kind !== 'ok'} value={destination} onChange={event => destinations.select(event.target.value)}><option value="">เลือกโต๊ะที่เปิดอยู่</option>{tables.map(table => <option key={table.tableSessionId} value={table.tableSessionId}>{table.tableId}</option>)}</select></label>
        <label>เหตุผลย้ายรายการ<input maxLength={500} disabled={busy} value={reason} onChange={event => setReason(event.target.value)} /></label>
        {lines.map((line, index) => <fieldset key={line.orderLineId} disabled={busy}><legend>รายการ {index + 1}: {line.displayName} · คงเหลือ {line.activeQuantity}</legend>
          <LineDetails line={line} />
          {line.productionStationId === undefined ? <p role="status">ข้อมูลสถานีไม่ครบ กรุณารีเฟรชข้อมูล</p>
            : <p>{line.productionStationId === null ? 'ไม่มีสถานี' : 'สถานี ' + line.productionStationId}</p>}
          <label>จำนวนย้ายรายการ {index + 1}<input type="number" min={0} max={line.activeQuantity} step={1} value={quantities[line.orderLineId] ?? '0'} onChange={event => { setQuantities(values => ({ ...values, [line.orderLineId]: event.target.value })); setNotifications(values => { const next = { ...values }; delete next[line.orderLineId]; return next }) }} /></label>
          {line.productionStationId != null && <label>จำนวนแจ้งสถานีรายการ {index + 1}<input type="number" min={0} max={Number(quantities[line.orderLineId] ?? 0)} step={1} value={notifications[line.orderLineId] ?? quantities[line.orderLineId] ?? '0'} onChange={event => setNotifications(values => ({ ...values, [line.orderLineId]: event.target.value }))} /></label>}
        </fieldset>)}
      </div>
      <button disabled={!valid} onClick={() => { void showPreview() }}>แสดงยอดทั้งสองโต๊ะก่อนย้าย</button>
      {confirmed && <section className="transfer-review" aria-label="ยืนยันยอดย้ายรายการ"><Totals label={'ต้นทาง ' + confirmed.preview.sourceTableId} before={confirmed.preview.sourceBefore} after={confirmed.preview.sourceAfter} /><Totals label={'ปลายทาง ' + confirmed.preview.destinationTableId} before={confirmed.preview.destinationBefore} after={confirmed.preview.destinationAfter} />
        <p>เหตุผล: {confirmed.request.reason}</p>
        {confirmed.rows.map(({ line, number, notifyQuantity }, index) => {
          const allocation = confirmed.preview.lines[index]
          return <div key={line.orderLineId} className="transfer-review-line">
            <strong>รายการ {number}: {line.displayName}</strong>
            <p>ย้าย {allocation.movedQuantity} จาก {allocation.availableQuantity} · เหลือ {allocation.remainingQuantity}</p>
            <LineDetails line={line} />
            <p>{line.productionStationId === null ? 'ไม่มีสถานี' : notifyQuantity === 0
              ? 'ไม่แจ้ง ' + line.productionStationId : 'แจ้ง ' + line.productionStationId + ' ' + notifyQuantity}</p>
          </div>
        })}
        <p>ส่วนลดท้ายบิลอยู่กับโต๊ะเดิม ย้ายหมดไม่ปิดโต๊ะต้นทางอัตโนมัติ</p><button disabled={!valid} onClick={() => { if (valid && !previewRequest.current) submit(confirmed.request) }}>ยืนยันย้ายรายการตามยอดนี้</button>
      </section>}
    </>}
  </>
}

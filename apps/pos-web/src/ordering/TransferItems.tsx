import { useEffect, useMemo, useRef, useState } from 'react'
import { boundedRead } from '../shell/systemReadDeadline.ts'
import type { OrderingEntryPort } from './OrderEntryWorkspace.tsx'
import type { SessionDetail } from '../api/orderingContracts.ts'
import { TransferItemsRejected, validateTransferItemsRequest, type TransferItemsPreview, type TransferItemsReceipt, type TransferItemsRequest, type TransferItemsTotals } from '../api/transferItemsContracts.ts'
import { useTableChoices } from './useTableChoices.ts'
import { createTransferItemsJournal } from './transferItemsJournal.ts'
import { TransferNoticeStatus } from './TransferNoticeStatus.tsx'
import { isTransferNoticeIdentifier } from '../api/transferNoticeContracts.ts'

export function TransferItems({ port, detail, refresh }: { port: OrderingEntryPort; detail: SessionDetail | null; refresh: () => void }) {
  return <TransferItemsScope key={JSON.stringify(port.client.noticeReprintScope)} port={port} detail={detail} refresh={refresh} />
}
function TransferItemsScope({ port, detail, refresh }: { port: OrderingEntryPort; detail: SessionDetail | null; refresh: () => void }) {
  const scopeKey = 'pos-last-transfer-items:' + JSON.stringify(port.client.noticeReprintScope)
  const [last, setLast] = useState<{ requestId: string; tableSessionId: string } | null>(() => {
    try { const value = JSON.parse(sessionStorage.getItem(scopeKey) ?? 'null'); return value && Object.keys(value).length === 2 && isTransferNoticeIdentifier(value.requestId) && isTransferNoticeIdentifier(value.tableSessionId) ? value : null } catch { return null }
  })
  const [warning, setWarning] = useState(false)
  function accepted(receipt: TransferItemsReceipt) {
    const reference = { requestId: receipt.preview.commandRequestId, tableSessionId: receipt.preview.sourceSessionId }
    setLast(reference); try { sessionStorage.setItem(scopeKey, JSON.stringify(reference)); setWarning(false) } catch { setWarning(true) }
    refresh()
  }
  return <section aria-label="ย้ายรายการข้ามโต๊ะ">
    <h3>ย้ายรายการข้ามโต๊ะ</h3>
    <TransferItemsForm key={JSON.stringify([scopeKey, detail?.session.tableSessionId, detail?.session.tableVersion, detail?.session.status])} port={port} detail={detail} accepted={accepted} refresh={refresh} />
    {warning && <p role="status">ย้ายรายการแล้ว แต่บันทึกลิงก์ใบแจ้งในเครื่องไม่ได้</p>}
    {last && <TransferNoticeStatus client={port.client} reference={last} />}
  </section>
}
function Totals({ label, before, after }: { label: string; before: TransferItemsTotals; after: TransferItemsTotals }) {
  const money = (value: number) => value.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return <div><h4>{label}</h4><p>ยอดก่อนย้าย {money(before.amountDue)} → หลังย้าย {money(after.amountDue)} บาท</p>
    <p>ส่วนลดรายการ {money(after.lineDiscountAmount)} · ส่วนลดท้ายบิล {money(after.billDiscountAmount)} · Service Charge {money(after.serviceChargeAmount)} · VAT ในยอด {money(after.vatInclusiveAmount)} · ปรับเศษ {money(after.roundingAdjustment)}</p></div>
}
function TransferItemsForm({ port, detail, accepted, refresh }: { port: OrderingEntryPort; detail: SessionDetail | null; accepted: (receipt: TransferItemsReceipt) => void; refresh: () => void }) {
  const { client } = port, journal = useMemo(() => createTransferItemsJournal(client.noticeReprintScope, port.factory), [client, port.factory])
  const [pending, setPending] = useState<TransferItemsRequest | null>(null), [loaded, setLoaded] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [journalFailed, setJournalFailed] = useState(false), [reload, setReload] = useState(0)
  const [reason, setReason] = useState('')
  const [quantities, setQuantities] = useState<Record<string, string>>({}), [notifications, setNotifications] = useState<Record<string, string>>({})
  const [view, setView] = useState<{ key: string; request: TransferItemsRequest; preview: TransferItemsPreview }>()
  const generation = useRef(0), abort = useRef<AbortController | null>(null), lock = useRef(false)
  useEffect(() => () => { generation.current++; abort.current?.abort() }, [client, journal, detail?.session.tableSessionId, detail?.session.status])
  useEffect(() => {
    const owner = new AbortController()
    void boundedRead(owner.signal, journal.load).then(value => {
      if (!owner.signal.aborted) { setPending(value); setLoaded(true) }
    }).catch(() => { if (!owner.signal.aborted) setJournalFailed(true) })
    return () => owner.abort()
  }, [journal, reload])
  const source = detail?.session.status === 'Ordering' ? detail.session.tableSessionId : null
  const destinations = useTableChoices(client.activeTables, loaded && !pending ? source : null)
  const { value: result, destination } = destinations
  const tables = result?.kind === 'ok' ? result.value.sessions.filter(table =>
    table.status === 'Ordering' && table.tableSessionId !== source) : []
  const lines = detail?.batches.flatMap(batch => batch.lines).filter(line => line.status === 'Active' && line.activeQuantity > 0) ?? []
  const target = tables.find(table => table.tableSessionId === destination)
  const selected = lines.filter(line => Number(quantities[line.orderLineId] ?? '0') > 0).map(line => ({ orderLineId: line.orderLineId, quantity: Number(quantities[line.orderLineId]), notifyQuantity: line.productionStationId == null ? 0 : Number(notifications[line.orderLineId] ?? quantities[line.orderLineId]) }))
  const key = JSON.stringify([detail?.session, destination, target?.tableVersion, reason.trim(), quantities, notifications])
  const confirmed = view?.key === key ? view : undefined
  const valid = loaded && !busy && !pending && detail?.session.status === 'Ordering' && !detail.hasOpenCancellationRequest && target && reason.trim() && selected.length > 0 && lines.every(line => line.productionStationId !== undefined) &&
    lines.every(line => /^\d+$/.test(quantities[line.orderLineId] ?? '0') && Number(quantities[line.orderLineId] ?? 0) <= line.activeQuantity) && selected.every(item => /^\d+$/.test(notifications[item.orderLineId] ?? quantities[item.orderLineId] ?? '0') && Number.isSafeInteger(item.quantity) && Number.isSafeInteger(item.notifyQuantity) && item.notifyQuantity >= 0 && item.notifyQuantity <= item.quantity)
  async function run(mode: 'preview' | 'commit' | 'read' | 'replay') {
    if (lock.current || !loaded) return
    lock.current = true; setBusy(true); setError(''); const epoch = ++generation.current, cancel = new AbortController(); abort.current = cancel
    const active = () => epoch === generation.current && !cancel.signal.aborted
    let intent = pending
    try {
      if (mode === 'preview') {
        if (!valid || !detail || !target) return
        const request = validateTransferItemsRequest({ schemaVersion: 1, commandRequestId: crypto.randomUUID(), sourceSessionId: detail.session.tableSessionId, sourceVersion: detail.session.tableVersion,
          destinationSessionId: target.tableSessionId, destinationVersion: target.tableVersion, reason: reason.trim(), items: selected, previewToken: null })
        const preview = await client.previewTransferItems(request, cancel.signal)
        if (active()) setView({ key, request: { ...request, previewToken: preview.previewToken }, preview }); return
      }
      if (mode === 'commit') { if (!confirmed || !valid) return; await journal.add(confirmed.request); intent = confirmed.request; if (!active()) return; setPending(intent) }
      if (!intent) return
      let receipt: TransferItemsReceipt
      if (mode === 'read') {
        const original = intent
        const result = await boundedRead(cancel.signal, signal => client.readTransferItems(original, signal))
        if (!active()) return
        if (result.kind === 'notFound') { setError('ยังไม่พบคำสั่งเดิม ยืนยันส่งคำสั่งเดิมซ้ำได้ ห้ามสร้างคำสั่งใหม่แทน'); return }
        receipt = result.value
      } else receipt = await client.commitTransferItems(intent, cancel.signal)
      if (!active()) return
      await journal.clear(intent.commandRequestId); if (active()) { setPending(null); setView(undefined); accepted(receipt) }
    } catch (failure) {
      if (active()) {
        if (failure instanceof TransferItemsRejected && intent) {
          try { await journal.clear(intent.commandRequestId); if (active()) { setPending(null); setView(undefined); setError('Branch ปฏิเสธการย้าย กรุณาตรวจข้อมูลและแสดงยอดใหม่ก่อนยืนยัน'); refresh() } }
          catch { if (active()) setError('ยังเก็บคำสั่งเดิมไว้ กรุณาตรวจสถานะอีกครั้ง') }
        } else { if (intent) setError('ยังยืนยันผลย้ายรายการไม่ได้ กรุณาตรวจคำสั่งเดิมก่อนทำรายการใหม่'); else { setLoaded(false); setError('แสดงยอดหรือบันทึกคำสั่งไม่ได้ กรุณาโหลดใหม่') } }
      }
    } finally { lock.current = false; if (active()) setBusy(false) }
  }
  return <>
    {journalFailed && <><p role="alert">บันทึกกู้คำสั่งไม่พร้อม ยังย้ายรายการไม่ได้</p>
      <button onClick={() => { setJournalFailed(false); setReload(value => value + 1) }}>อ่านคำขอย้ายรายการอีกครั้ง</button></>}
    {error && <p role="alert">{error}</p>}
    {pending ? <div><p>คำสั่งย้ายรายการเดิมรอยืนยันผล</p><button disabled={busy} onClick={() => { void run('read') }}>ตรวจผลย้ายรายการเดิม</button><button disabled={busy} onClick={() => { void run('replay') }}>ยืนยันส่งคำสั่งย้ายรายการเดิมซ้ำ</button></div> : <>
      {!detail || detail.session.status !== 'Ordering' ? <p>เลือกโต๊ะที่กำลังสั่งเพื่อย้ายรายการ</p> : <>
        {result !== undefined && result?.kind !== 'ok' && <><p role="alert">อ่านโต๊ะปลายทางไม่ได้ กรุณาโหลดใหม่</p>
          <button onClick={destinations.refresh}>อ่านโต๊ะรับรายการอีกครั้ง</button></>}
        <label>โต๊ะรับรายการ<select disabled={busy || result?.kind !== 'ok'} value={destination} onChange={event => destinations.select(event.target.value)}><option value="">เลือกโต๊ะที่เปิดอยู่</option>{tables.map(table => <option key={table.tableSessionId} value={table.tableSessionId}>{table.tableId}</option>)}</select></label>
        <label>เหตุผลย้ายรายการ<input maxLength={500} disabled={busy} value={reason} onChange={event => setReason(event.target.value)} /></label>
        {lines.map((line, index) => <fieldset key={line.orderLineId} disabled={busy}><legend>{line.displayName} · คงเหลือ {line.activeQuantity}</legend>
          <label>จำนวนย้ายรายการ {index + 1}<input type="number" min={0} max={line.activeQuantity} step={1} value={quantities[line.orderLineId] ?? '0'} onChange={event => { setQuantities(values => ({ ...values, [line.orderLineId]: event.target.value })); setNotifications(values => { const next = { ...values }; delete next[line.orderLineId]; return next }) }} /></label>
          {line.productionStationId != null && <label>จำนวนแจ้งสถานีรายการ {index + 1}<input type="number" min={0} max={Number(quantities[line.orderLineId] ?? 0)} step={1} value={notifications[line.orderLineId] ?? quantities[line.orderLineId] ?? '0'} onChange={event => setNotifications(values => ({ ...values, [line.orderLineId]: event.target.value }))} /></label>}
        </fieldset>)}
        <button disabled={!valid} onClick={() => { void run('preview') }}>แสดงยอดทั้งสองโต๊ะก่อนย้าย</button>
        {confirmed && <section aria-label="ยืนยันยอดย้ายรายการ"><Totals label={'ต้นทาง ' + confirmed.preview.sourceTableId} before={confirmed.preview.sourceBefore} after={confirmed.preview.sourceAfter} /><Totals label={'ปลายทาง ' + confirmed.preview.destinationTableId} before={confirmed.preview.destinationBefore} after={confirmed.preview.destinationAfter} />
          {confirmed.preview.lines.map(line => <p key={line.sourceOrderLineId}>{line.displayName}: ย้าย {line.movedQuantity} · เหลือ {line.remainingQuantity}</p>)}
          <p>ส่วนลดท้ายบิลอยู่กับโต๊ะเดิม ย้ายหมดไม่ปิดโต๊ะต้นทางอัตโนมัติ</p><button disabled={!valid} onClick={() => { void run('commit') }}>ยืนยันย้ายรายการตามยอดนี้</button>
        </section>}
      </>}
    </>}
  </>
}

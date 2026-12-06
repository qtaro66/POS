import { useEffect, useMemo, useRef, useState } from 'react'
import type { OrderingEntryPort } from './OrderEntryWorkspace.tsx'
import type { SessionDetail } from '../api/orderingContracts.ts'
import { PriceOverrideRejected, validatePriceOverrideCommand, type PriceOverrideCommand, type PriceOverrideReceipt } from '../api/priceOverrideContracts.ts'
import { createPriceOverrideJournal } from './priceOverrideJournal.ts'

const unitPrice = (value: number) => value.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 20 })
const money = (value: number) => value.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export function PriceOverrideWorkspace({ port, detail, refresh }: { port: OrderingEntryPort; detail: SessionDetail | null; refresh: () => void }) {
  return <PriceOverrideOwner key={JSON.stringify(port.client.noticeReprintScope)} port={port} detail={detail} refresh={refresh} />
}
function PriceOverrideOwner({ port, detail, refresh }: { port: OrderingEntryPort; detail: SessionDetail | null; refresh: () => void }) {
  const [receipt, setReceipt] = useState<PriceOverrideReceipt | null>(null), [notice, setNotice] = useState('')
  const [transport, setTransport] = useState({ client: port.client, factory: port.factory, revision: 0 })
  if (transport.client !== port.client || transport.factory !== port.factory) setTransport({ client: port.client, factory: port.factory, revision: transport.revision + 1 })
  return <section aria-label="เปลี่ยนราคารายการที่ส่งแล้ว"><h3>เปลี่ยนราคารายการที่ส่งแล้ว</h3>
    <PriceOverrideScope key={JSON.stringify([transport.revision, detail?.session.tableSessionId, detail?.session.tableVersion, detail?.session.status])} port={port} detail={detail} refresh={refresh} accepted={value => { setReceipt(value); setNotice('') }} rejected={setNotice} />
    {notice && <p role="alert">{notice}</p>}
    {receipt && <section aria-label="ผลเปลี่ยนราคาที่บันทึกแล้ว"><h4>บันทึกเปลี่ยนราคาแล้ว</h4><p>โต๊ะ {receipt.command.tableSessionId} · รายการ {receipt.command.orderLineId}</p>
      <p>ราคา Master ที่บันทึก {unitPrice(receipt.masterUnitPrice)} · ราคาเดิม {unitPrice(receipt.previousUnitPrice)} → ราคาใหม่ {unitPrice(receipt.effectiveUnitPrice)} บาทต่อหน่วย</p>
      <p>ผู้อนุมัติ {receipt.approverEmployeeId} · ผู้ทำรายการ {receipt.requesterEmployeeId}</p>{receipt.command.reason && <p>หมายเหตุที่บันทึก: {receipt.command.reason}</p>}
      <p>ส่วนลดรายการ: ขอ {money(receipt.afterLineDiscount.requestedAmount)} · ใช้จริง {money(receipt.afterLineDiscount.appliedAmount)} บาท</p><p>ส่วนลดท้ายบิล: ขอ {money(receipt.afterBillDiscount.requestedAmount)} · ใช้จริง {money(receipt.afterBillDiscount.appliedAmount)} บาท</p>
      <p>ยอดสุทธิก่อน {money(receipt.beforeTotals.amountDue)} → หลัง {money(receipt.afterTotals.amountDue)} บาท</p></section>}
  </section>
}
function PriceOverrideScope({ port, detail, refresh, accepted, rejected }: { port: OrderingEntryPort; detail: SessionDetail | null; refresh: () => void; accepted: (value: PriceOverrideReceipt) => void; rejected: (message: string) => void }) {
  const { client } = port, journal = useMemo(() => createPriceOverrideJournal(client.noticeReprintScope, port.factory), [client, port.factory])
  const [pending, setPending] = useState<PriceOverrideCommand | null>(null), [loaded, setLoaded] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [target, setTarget] = useState(''), [value, setValue] = useState(''), [reason, setReason] = useState(''), [pin, setPin] = useState(''), [prompt, setPrompt] = useState(false)
  const [notFound, setNotFound] = useState(false), [settled, setSettled] = useState<string | null>(null)
  const alive = useRef(true), lock = useRef(false), abort = useRef<AbortController | null>(null)
  useEffect(() => {
    alive.current = true
    void journal.load().then(intent => { if (alive.current) { setPending(intent); setLoaded(true) } }).catch(() => { if (alive.current) setError('บันทึกกู้คำสั่งราคาไม่พร้อม ยังส่งราคาไม่ได้') })
    return () => { alive.current = false; abort.current?.abort() }
  }, [journal])
  const lines = detail?.batches.flatMap(batch => batch.lines).filter(line => line.status === 'Active' && line.activeQuantity > 0) ?? []
  const editable = detail?.session.status === 'Ordering'
  const matches = pending && editable && pending.tableSessionId === detail.session.tableSessionId && pending.expectedVersion === detail.session.tableVersion && lines.some(line => line.orderLineId === pending.orderLineId)
  const numeric = value.trim() !== '' && /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : NaN
  const selected = lines.find(line => line.orderLineId === target)
  const projectedGross = selected && detail?.billPreviewTotals ? detail.billPreviewTotals.itemGrossAmount - selected.activeGrossAmount + (numeric + selected.options.reduce((sum, option) => sum + option.unitPrice * option.quantityPerItem, 0)) * selected.activeQuantity : NaN
  const projectedMaximum = projectedGross * (1 + (detail?.billPreviewTotals?.serviceChargeRate ?? 0) / 100) + 1
  const valid = Number.isFinite(numeric) && numeric >= 0 && numeric <= Number.MAX_SAFE_INTEGER && Number.isFinite(projectedMaximum) && projectedMaximum >= 0 && projectedMaximum <= Number.MAX_SAFE_INTEGER && reason.trim().length <= 500 && ![...reason].some(c => { const code = c.charCodeAt(0); return code < 32 || code >= 127 && code <= 159 })
  const awaitingRefresh = settled !== null && settled === (detail?.asOf ?? '')
  const canStart = loaded && !awaitingRefresh && !busy && !pending && editable && valid && selected
  async function accept(result: PriceOverrideReceipt) {
    await journal.clear(result.command.commandRequestId)
    if (!alive.current) return
    setPending(null); accepted(result); setSettled(detail?.asOf ?? ''); setNotFound(false); setPrompt(false); refresh()
  }
  async function submit() {
    if (lock.current || !prompt || !pin || pin.length > 128 || !(pending ? notFound : canStart)) return
    lock.current = true; setBusy(true); setError(''); rejected(''); const freshPin = pin; setPin(''); setPrompt(false)
    const controller = new AbortController(); abort.current = controller
    let intent: PriceOverrideCommand | null = pending
    try {
      if (!intent) {
        intent = validatePriceOverrideCommand({ schemaVersion: 1, commandRequestId: crypto.randomUUID(), tableSessionId: detail!.session.tableSessionId, expectedVersion: detail!.session.tableVersion, orderLineId: target, newUnitPrice: numeric, reason: reason.trim() || null })
        try { await journal.add(intent) } catch {
          try { const existing = await journal.load(); if (alive.current) { setPending(existing); if (!existing) setLoaded(false) } } catch { if (alive.current) setLoaded(false) }
          throw new Error('Price storage unavailable.')
        }
        if (!alive.current) return
        setPending(intent)
      }
      setNotFound(false)
      const result = await client.overrideItemPrice(intent, freshPin, controller.signal)
      if (!alive.current) return
      await accept(result)
    } catch (cause) {
      if (!alive.current) return
      let reported = false
      if (cause instanceof PriceOverrideRejected && cause.definitive && intent) {
        try { await journal.clear(intent.commandRequestId); if (alive.current) { setPending(null); setSettled(detail?.asOf ?? ''); rejected('โต๊ะหรือรายการเปลี่ยนแล้ว โหลดข้อมูลล่าสุดก่อนเริ่มคำสั่งใหม่'); reported = true; refresh() } } catch { /* Keep the saved intent for explicit recovery. */ }
      }
      if (alive.current && !reported) setError(cause instanceof PriceOverrideRejected ? cause.code === 'InvalidPin' ? 'PIN ไม่ถูกต้อง ตรวจผลเดิมก่อนยืนยัน PIN ใหม่' : cause.code === 'PermissionDenied' ? 'ผู้ยืนยันไม่มีสิทธิ์ราคาล่าสุด ตรวจผลเดิมก่อนลองใหม่' : 'โต๊ะหรือรายการเปลี่ยนแล้ว โหลดข้อมูลล่าสุดก่อนเริ่มคำสั่งใหม่' : 'ยังยืนยันผลราคาไม่ได้ ตรวจผลคำสั่งเดิมก่อน ห้ามสร้างคำสั่งทดแทน')
    } finally { lock.current = false; if (alive.current) { setBusy(false); setPin('') } }
  }
  async function recover() {
    if (!pending || lock.current) return
    lock.current = true; setBusy(true); setPin(''); setPrompt(false); setError(''); setNotFound(false)
    const controller = new AbortController(); abort.current = controller
    try {
      const result = await client.readPriceOverride(pending, controller.signal)
      if (!alive.current) return
      if (result.kind === 'ok') await accept(result.value)
      else { setNotFound(true); setError('ยังไม่พบคำสั่งนี้ที่สาขา ใช้ PIN ใหม่เพื่อตรวจคำสั่งเดิมกับสาขา โดยไม่เปลี่ยนเป้าหมายหรือรุ่นข้อมูล') }
    } catch { if (alive.current) setError('อ่านผลราคาไม่ได้ เก็บคำสั่งเดิมไว้แล้ว กรุณาตรวจใหม่') }
    finally { lock.current = false; if (alive.current) setBusy(false) }
  }
  return <>
    <p>เปลี่ยนราคาสินค้าต่อหน่วยสำหรับทั้งจำนวนที่ยังมีผลของรายการนี้ ตัวเลือกยังคิดราคาเพิ่มตามเดิม ทุกครั้งต้องใช้ PIN ผู้มีสิทธิ์</p>
    {!loaded && <p role="status">{error ? 'บันทึกกู้คำสั่งราคาไม่พร้อม กรุณาโหลดใหม่' : 'กำลังอ่านคำสั่งราคาที่บันทึกไว้'}</p>}
    {error && <p role="alert">{error}</p>}
    {pending ? <div><p>มีคำสั่งราคาเดิมค้างของโต๊ะ {pending.tableSessionId} · รายการ {pending.orderLineId} · ราคาใหม่ {unitPrice(pending.newUnitPrice)} บาท</p>
      <button disabled={busy || !loaded} onClick={() => { void recover() }}>ตรวจผลเปลี่ยนราคาที่ค้าง</button>
      {notFound && <><button disabled={busy} onClick={() => { setPin(''); setPrompt(true) }}>🔑 ตรวจยืนยันราคาเดิมกับสาขา</button>{!matches && <p>ข้อมูลโต๊ะหรือรายการเปลี่ยนแล้ว สาขาจะตรวจคำสั่งเดิมและปฏิเสธหากแก้ราคาไม่ได้ โดยไม่เปลี่ยนเป้าหมายหรือเลขคำสั่ง</p>}</>}
    </div> : <>
      <fieldset disabled={busy || prompt || !loaded || !editable}><legend>กำหนดราคาสินค้า</legend>
        <label>รายการที่ต้องการเปลี่ยนราคา<select value={target} onChange={event => { setTarget(event.target.value); setValue(''); setReason('') }}><option value="">เลือกรายการที่ส่งแล้ว</option>{lines.map((line, index) => <option key={line.orderLineId} value={line.orderLineId}>{index + 1}. {line.displayName} · {line.fulfillmentType === 'DineIn' ? 'ทานที่ร้าน' : 'กลับบ้าน'}{line.options.length > 0 ? ' · ' + line.options.map(option => option.displayName).join(', ') : ''}{line.comment ? ' · ' + line.comment : ''} · จำนวน {line.activeQuantity} · ราคา {unitPrice(line.unitPrice)}</option>)}</select></label>
        {selected && <p>ราคาสินค้าปัจจุบัน {unitPrice(selected.unitPrice)} บาทต่อหน่วย · จำนวนที่มีผล {selected.activeQuantity} · ไม่เปลี่ยนราคาตัวเลือก</p>}
        <label>ราคาใหม่ต่อหน่วย<input type="number" min={0} step="any" value={value} onChange={event => setValue(event.target.value)} /></label>
        <label>หมายเหตุเปลี่ยนราคา (ไม่บังคับ)<input maxLength={500} value={reason} onChange={event => setReason(event.target.value)} /></label>
        {!valid && <p>เลือกรายการและกรอกราคาตั้งแต่ 0 ขึ้นไป โดยข้อมูลและยอดเงินต้องอยู่ในช่วงที่หน้าจอรองรับ</p>}
      </fieldset>
      {awaitingRefresh && <p role="status">โหลดข้อมูลโต๊ะล่าสุดก่อนเปลี่ยนราคาครั้งถัดไป</p>}
      {!editable && <p>เลือกโต๊ะที่กำลังรับออเดอร์ ราคาแก้ไม่ได้ตั้งแต่สถานะรอชำระเงิน</p>}
      <button disabled={!canStart || prompt} onClick={() => { setPin(''); setPrompt(true) }}>🔑 ยืนยันเปลี่ยนราคา</button>
    </>}
    {prompt && <form onSubmit={event => { event.preventDefault(); void submit() }} aria-label="ยืนยันสิทธิ์เปลี่ยนราคา"><p>ยืนยันราคา {pending ? pending.newUnitPrice : numeric} บาทต่อหน่วย · {pending ? pending.orderLineId : selected?.displayName} · ทั้งจำนวนที่มีผลของรายการเดิม</p>
      <label>PIN ผู้อนุมัติเปลี่ยนราคา<input autoFocus type="password" autoComplete="new-password" maxLength={128} value={pin} disabled={busy} onChange={event => setPin(event.target.value)} /></label>
      <button type="submit" disabled={busy || !pin || !(pending ? notFound : canStart)}>ยืนยัน PIN และส่งราคา</button><button type="button" disabled={busy} onClick={() => { setPin(''); setPrompt(false) }}>ยกเลิกการกรอก PIN เปลี่ยนราคา</button>
    </form>}
  </>
}

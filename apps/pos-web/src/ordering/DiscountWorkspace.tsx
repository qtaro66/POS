import { useEffect, useMemo, useRef, useState } from 'react'
import type { OrderingEntryPort } from './OrderEntryWorkspace.tsx'
import type { SessionDetail } from '../api/orderingContracts.ts'
import { DiscountRejected, validateDiscountCommand, type DiscountCommand, type DiscountReceipt } from '../api/discountContracts.ts'
import { createDiscountJournal } from './discountJournal.ts'

const money = (value: number) => value.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export function DiscountWorkspace({ port, detail, refresh }: { port: OrderingEntryPort; detail: SessionDetail | null; refresh: () => void }) {
  return <DiscountOwner key={JSON.stringify(port.client.noticeReprintScope)} port={port} detail={detail} refresh={refresh} />
}
function DiscountOwner({ port, detail, refresh }: { port: OrderingEntryPort; detail: SessionDetail | null; refresh: () => void }) {
  const [receipt, setReceipt] = useState<DiscountReceipt | null>(null), [notice, setNotice] = useState('')
  return <section aria-label="ส่วนลดรายการและท้ายบิล"><h3>ส่วนลดรายการและท้ายบิล</h3>
    <DiscountScope key={JSON.stringify([detail?.session.tableSessionId, detail?.session.tableVersion, detail?.session.status])} port={port} detail={detail} refresh={refresh} accepted={value => { setReceipt(value); setNotice('') }} rejected={setNotice} />
    {notice && <p role="alert">{notice}</p>}
    {receipt && <section aria-label="ผลส่วนลดที่ยืนยันแล้ว"><h4>บันทึกส่วนลดแล้ว</h4><p>โต๊ะ {receipt.command.tableSessionId} · {receipt.command.orderLineId === null ? 'ท้ายบิล' : 'รายการ ' + receipt.command.orderLineId}</p><p>ผู้อนุมัติ {receipt.approverEmployeeId} · ผู้ทำรายการ {receipt.requesterEmployeeId}</p><p>ฐานที่ลดได้ {money(receipt.after.eligibleBase)} · จำนวนที่ขอ {money(receipt.after.requestedAmount)} · ใช้จริง {money(receipt.after.appliedAmount)} บาท</p><p>ยอดสุทธิก่อน {money(receipt.beforeTotals.amountDue)} → หลัง {money(receipt.afterTotals.amountDue)} บาท</p></section>}
  </section>
}
function DiscountScope({ port, detail, refresh, accepted, rejected }: { port: OrderingEntryPort; detail: SessionDetail | null; refresh: () => void; accepted: (value: DiscountReceipt) => void; rejected: (message: string) => void }) {
  const { client } = port, journal = useMemo(() => createDiscountJournal(client.noticeReprintScope, port.factory), [client, port.factory])
  const [pending, setPending] = useState<DiscountCommand | null>(null), [loaded, setLoaded] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [target, setTarget] = useState(''), [kind, setKind] = useState('FixedAmount'), [value, setValue] = useState(''), [pin, setPin] = useState(''), [prompt, setPrompt] = useState(false)
  const [notFound, setNotFound] = useState(false), [settled, setSettled] = useState<string | null>(null)
  const alive = useRef(true), lock = useRef(false), abort = useRef<AbortController | null>(null)
  useEffect(() => {
    alive.current = true
    void journal.load().then(intent => { if (alive.current) { setPending(intent); setLoaded(true) } }).catch(() => { if (alive.current) setError('บันทึกกู้คำสั่งส่วนลดไม่พร้อม ยังส่งส่วนลดไม่ได้') })
    return () => { alive.current = false; abort.current?.abort() }
  }, [journal])
  const lines = detail?.batches.flatMap(batch => batch.lines).filter(line => line.status === 'Active' && line.activeQuantity > 0) ?? []
  const editable = detail?.session.status === 'Ordering'
  const matches = pending && editable && pending.tableSessionId === detail.session.tableSessionId && pending.expectedVersion === detail.session.tableVersion && (pending.orderLineId === null || lines.some(line => line.orderLineId === pending.orderLineId))
  const numeric = value.trim() !== '' && /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : NaN
  const valid = kind === 'Remove' || Number.isFinite(numeric) && numeric >= 0 && numeric <= Number.MAX_SAFE_INTEGER && (kind !== 'Percentage' || numeric <= 100)
  const awaitingRefresh = settled !== null && settled === (detail?.asOf ?? '')
  const canStart = loaded && !awaitingRefresh && !busy && !pending && editable && valid && (target === '' || lines.some(line => line.orderLineId === target))
  async function accept(result: DiscountReceipt) {
    await journal.clear(result.command.commandRequestId)
    if (!alive.current) return
    setPending(null); accepted(result); setSettled(detail?.asOf ?? ''); setNotFound(false); setPrompt(false); refresh()
  }
  async function submit() {
    if (lock.current || !prompt || !pin || pin.length > 128 || !(pending ? notFound : canStart)) return
    lock.current = true; setBusy(true); setError(''); rejected(''); const freshPin = pin; setPin(''); setPrompt(false)
    const controller = new AbortController(); abort.current = controller
    let intent: DiscountCommand | null = pending
    try {
      if (!intent) {
        intent = validateDiscountCommand({ schemaVersion: 1, commandRequestId: crypto.randomUUID(), tableSessionId: detail!.session.tableSessionId, expectedVersion: detail!.session.tableVersion, orderLineId: target || null, discountKind: kind === 'Remove' ? null : kind, requestedValue: kind === 'Remove' ? null : numeric })
        try { await journal.add(intent) } catch {
          try { const existing = await journal.load(); if (alive.current) { setPending(existing); if (!existing) setLoaded(false) } } catch { if (alive.current) setLoaded(false) }
          throw new Error('Discount storage unavailable.')
        }
        if (!alive.current) return
        setPending(intent)
      }
      setNotFound(false)
      const result = await client.applyDiscount(intent, freshPin, controller.signal)
      if (!alive.current) return
      await accept(result)
    } catch (cause) {
      let reported = false
      if (cause instanceof DiscountRejected && cause.definitive && intent) {
        try { await journal.clear(intent.commandRequestId); if (alive.current) { setPending(null); setSettled(detail?.asOf ?? ''); rejected('โต๊ะหรือรายการเปลี่ยนแล้ว โหลดข้อมูลล่าสุดก่อนเริ่มคำสั่งใหม่'); reported = true; refresh() } } catch { /* Keep the saved intent for explicit recovery. */ }
      }
      if (alive.current && !reported) setError(cause instanceof DiscountRejected ? cause.code === 'InvalidPin' ? 'PIN ไม่ถูกต้อง ตรวจผลเดิมก่อนยืนยัน PIN ใหม่' : cause.code === 'PermissionDenied' ? 'ผู้ยืนยันไม่มีสิทธิ์ส่วนลดล่าสุด ตรวจผลเดิมก่อนลองใหม่' : 'โต๊ะหรือรายการเปลี่ยนแล้ว โหลดข้อมูลล่าสุดก่อนเริ่มคำสั่งใหม่' : 'ยังยืนยันผลส่วนลดไม่ได้ ตรวจผลคำสั่งเดิมก่อน ห้ามสร้างคำสั่งทดแทน')
    } finally { lock.current = false; if (alive.current) { setBusy(false); setPin('') } }
  }
  async function recover() {
    if (!pending || lock.current) return
    lock.current = true; setBusy(true); setPin(''); setPrompt(false); setError(''); setNotFound(false)
    const controller = new AbortController(); abort.current = controller
    try {
      const result = await client.readDiscount(pending, controller.signal)
      if (!alive.current) return
      if (result.kind === 'ok') await accept(result.value)
      else { setNotFound(true); setError('ยังไม่พบคำสั่งนี้ที่สาขา ใช้ PIN ใหม่เพื่อตรวจคำสั่งเดิมกับสาขา โดยไม่เปลี่ยนเป้าหมายหรือรุ่นข้อมูล') }
    } catch { if (alive.current) setError('อ่านผลส่วนลดไม่ได้ เก็บคำสั่งเดิมไว้แล้ว กรุณาตรวจใหม่') }
    finally { lock.current = false; if (alive.current) setBusy(false) }
  }
  return <>
    <p>ทุกการเพิ่ม เปลี่ยน หรือลบ ต้องใช้ PIN ผู้มีสิทธิ์เฉพาะครั้งนี้ ส่วนลดจำนวนเงินเกินฐานได้ โดยใช้จริงไม่เกินฐาน</p>
    {!loaded && <p role="status">{error ? 'บันทึกกู้คำสั่งไม่พร้อม กรุณาโหลดใหม่' : 'กำลังอ่านคำสั่งส่วนลดที่บันทึกไว้'}</p>}
    {error && <p role="alert">{error}</p>}
    {pending ? <div><p>มีคำสั่งส่วนลดค้างของโต๊ะ {pending.tableSessionId} · {pending.orderLineId === null ? 'ท้ายบิล' : 'รายการ ' + pending.orderLineId} · {pending.discountKind ?? 'ลบส่วนลด'} {pending.requestedValue ?? ''}</p>
      <button disabled={busy || !loaded} onClick={() => { void recover() }}>ตรวจผลส่วนลดที่ค้าง</button>
      {notFound && <><button disabled={busy} onClick={() => { setPin(''); setPrompt(true) }}>🔑 ตรวจยืนยันคำสั่งเดิมกับสาขา</button>{!matches && <p>ข้อมูลโต๊ะหรือรายการเปลี่ยนแล้ว สาขาจะตรวจคำสั่งเดิมและปฏิเสธหากแก้ส่วนลดไม่ได้ โดยไม่เปลี่ยนเป้าหมายหรือเลขคำสั่ง</p>}</>}
    </div> : <>
      <fieldset disabled={busy || prompt || !loaded || !editable}><legend>กำหนดส่วนลด</legend>
        <label>เป้าหมายส่วนลด<select value={target} onChange={event => setTarget(event.target.value)}><option value="">ท้ายบิล</option>{lines.map(line => <option key={line.orderLineId} value={line.orderLineId}>{line.displayName} · จำนวน {line.activeQuantity} · ใช้ส่วนลดแล้ว {money(line.activeDiscountAmount)}</option>)}</select></label>
        <label>รูปแบบส่วนลด<select value={kind} onChange={event => setKind(event.target.value)}><option value="FixedAmount">จำนวนเงิน</option><option value="Percentage">เปอร์เซ็นต์</option><option value="Remove">ลบส่วนลด</option></select></label>
        {kind !== 'Remove' && <label>ค่าส่วนลด<input type="number" min={0} max={kind === 'Percentage' ? 100 : undefined} step="any" value={value} onChange={event => setValue(event.target.value)} /></label>}
        {!valid && <p>กรอกส่วนลดตั้งแต่ 0 ขึ้นไป เปอร์เซ็นต์ต้องไม่เกิน 100</p>}
      </fieldset>
      {awaitingRefresh && <p role="status">โหลดข้อมูลโต๊ะล่าสุดก่อนทำส่วนลดครั้งถัดไป</p>}
      {!editable && <p>เลือกโต๊ะที่กำลังรับออเดอร์ ส่วนลดแก้ไม่ได้ตั้งแต่สถานะรอชำระเงิน</p>}
      {detail?.billPreviewTotals && <p>ส่วนลดท้ายบิลที่ใช้จริงปัจจุบัน {money(detail.billPreviewTotals.billDiscountAmount)} บาท</p>}
      <button disabled={!canStart || prompt} onClick={() => { setPin(''); setPrompt(true) }}>🔑 ยืนยันส่วนลด</button>
    </>}
    {prompt && <form onSubmit={event => { event.preventDefault(); void submit() }} aria-label="ยืนยันสิทธิ์ส่วนลด"><p>ยืนยัน {pending ? 'คำสั่งเดิม' : target ? 'ส่วนลดรายการ' : 'ส่วนลดท้ายบิล'} · {pending ? (pending.discountKind ?? 'ลบส่วนลด') : (kind === 'Remove' ? 'ลบส่วนลด' : kind)} {pending?.requestedValue ?? (kind === 'Remove' ? '' : value)}</p>
      <label>PIN ผู้อนุมัติส่วนลด<input autoFocus type="password" autoComplete="new-password" maxLength={128} value={pin} disabled={busy} onChange={event => setPin(event.target.value)} /></label>
      <button type="submit" disabled={busy || !pin || !(pending ? notFound : canStart)}>ยืนยัน PIN และส่งส่วนลด</button><button type="button" disabled={busy} onClick={() => { setPin(''); setPrompt(false) }}>ยกเลิกการกรอก PIN</button>
    </form>}

  </>
}

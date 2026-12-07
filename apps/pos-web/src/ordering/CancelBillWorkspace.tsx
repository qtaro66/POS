import { useEffect, useMemo, useRef, useState } from 'react'
import type { OrderingEntryPort } from './OrderEntryWorkspace.tsx'
import type { SessionDetail } from '../api/orderingContracts.ts'
import { CancelBillRejected, validateCancelBillCommand, type CancelBillCommand, type CancelBillReceipt } from '../api/cancelBillContracts.ts'
import { createCancelBillJournal } from './cancelBillJournal.ts'

export function CancelBillWorkspace({ port, detail, refresh }: { port: OrderingEntryPort; detail: SessionDetail | null; refresh: () => void }) {
  return <CancelBillOwner key={JSON.stringify(port.client.noticeReprintScope)} port={port} detail={detail} refresh={refresh} />
}
function CancelBillOwner({ port, detail, refresh }: { port: OrderingEntryPort; detail: SessionDetail | null; refresh: () => void }) {
  const [receipt, setReceipt] = useState<CancelBillReceipt | null>(null), [notice, setNotice] = useState('')
  const [transport, setTransport] = useState({ client: port.client, factory: port.factory, revision: 0 })
  if (transport.client !== port.client || transport.factory !== port.factory) setTransport({ client: port.client, factory: port.factory, revision: transport.revision + 1 })
  return <section aria-label="ยกเลิกทั้งบิลก่อนชำระ"><h3>ยกเลิกทั้งบิลก่อนชำระ</h3>
    <CancelBillScope key={JSON.stringify([transport.revision, detail?.session.tableSessionId, detail?.session.tableVersion, detail?.session.status])} port={port} detail={detail} refresh={refresh} accepted={value => { setReceipt(value); setNotice('') }} rejected={setNotice} />
    {notice && <p role="alert">{notice}</p>}
    {receipt && <section aria-label="ผลยกเลิกบิลที่บันทึกแล้ว"><p>ยกเลิกบิลแล้ว · โต๊ะ {receipt.tableId} ว่างแล้ว · บิล {receipt.command.tableSessionId}</p><p>ผู้ดำเนินการ {receipt.requesterEmployeeId} · ผู้อนุมัติ {receipt.approverEmployeeId} · รายการประวัติ {receipt.historicalLineCount}</p><p>คำขอ {receipt.command.commandRequestId}</p>{receipt.command.reason && <p>เหตุผล: {receipt.command.reason}</p>}</section>}
  </section>
}
function CancelBillScope({ port, detail, refresh, accepted, rejected }: { port: OrderingEntryPort; detail: SessionDetail | null; refresh: () => void; accepted: (value: CancelBillReceipt) => void; rejected: (value: string) => void }) {
  const { client } = port, journal = useMemo(() => createCancelBillJournal(client.noticeReprintScope, port.factory), [client, port.factory])
  const [pending, setPending] = useState<CancelBillCommand | null>(null), [loaded, setLoaded] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [reason, setReason] = useState(''), [pin, setPin] = useState(''), [prompt, setPrompt] = useState(false), [notFound, setNotFound] = useState(false), [settled, setSettled] = useState(false)
  const alive = useRef(true), lock = useRef(false), abort = useRef<AbortController | null>(null)
  useEffect(() => {
    alive.current = true
    void journal.load().then(value => { if (alive.current) { setPending(value); setLoaded(true) } }).catch(() => { if (alive.current) setError('บันทึกกู้คำขอยกเลิกไม่พร้อม ยังส่งคำขอไม่ได้') })
    return () => { alive.current = false; abort.current?.abort() }
  }, [journal])
  const active = detail?.batches.some(batch => batch.lines.some(line => line.activeQuantity > 0)) ?? false
  const validReason = reason.trim().length <= 500 && ![...reason].some(c => { const n = c.charCodeAt(0); return n < 32 || n >= 127 && n <= 159 })
  const canStart = loaded && !busy && !pending && !settled && detail?.session.status === 'Ordering' && !active && Number.isSafeInteger(detail.session.tableVersion) && detail.session.tableVersion < Number.MAX_SAFE_INTEGER && validReason
  async function accept(value: CancelBillReceipt) {
    accepted(value)
    try { await journal.clear(value.command.commandRequestId); if (alive.current) { setPending(null); setSettled(true); refresh() } }
    catch { if (alive.current) setError('สาขายกเลิกบิลแล้ว แต่บันทึกในเครื่องยังไม่ครบ ตรวจผลคำขอเดิมอีกครั้ง') }
  }
  async function submit() {
    if (lock.current || !pin || pin.length > 128 || !(pending ? notFound : canStart)) return
    const fresh = pin; setPin(''); setPrompt(false); setError(''); lock.current = true; setBusy(true)
    let intent = pending; const controller = new AbortController(); abort.current = controller
    try {
      if (!intent) {
        intent = validateCancelBillCommand({ schemaVersion: 1, commandRequestId: crypto.randomUUID(), tableSessionId: detail!.session.tableSessionId, expectedVersion: detail!.session.tableVersion, reason: reason.trim() || null })
        try { await journal.add(intent) } catch { try { const existing = await journal.load(); if (alive.current) { setPending(existing); if (!existing) setLoaded(false) } } catch { if (alive.current) setLoaded(false) }; throw new Error('Storage unavailable.') }
        if (!alive.current) return
        setPending(intent)
      }
      setNotFound(false)
      const value = await client.cancelBill(intent, fresh, controller.signal)
      if (alive.current) await accept(value)
    } catch (cause) {
      if (!alive.current) return
      if (cause instanceof CancelBillRejected && cause.definitive && intent) {
        try { await journal.clear(intent.commandRequestId); if (alive.current) { setPending(null); setSettled(true); rejected('ยังยกเลิกบิลไม่ได้ ตรวจรายการ D06 คำขอชำระ และสถานะโต๊ะล่าสุดก่อนเริ่มคำขอใหม่'); refresh() }; return } catch { /* Preserve the original intent for explicit recovery. */ }
      }
      if (alive.current) setError(cause instanceof CancelBillRejected ? cause.code === 'InvalidPin' ? 'PIN ไม่ถูกต้อง ตรวจผลเดิมก่อนใช้ PIN ใหม่' : 'ผู้ยืนยันไม่มีสิทธิ์ CancelBill ล่าสุด ตรวจผลเดิมก่อนลองใหม่' : 'ยังยืนยันผลยกเลิกบิลไม่ได้ ตรวจผลคำขอเดิม ห้ามสร้างคำขอทดแทน')
    } finally { lock.current = false; if (alive.current) { setBusy(false); setPin('') } }
  }
  async function recover() {
    if (!pending || lock.current) return
    lock.current = true; setBusy(true); setPin(''); setPrompt(false); setError(''); setNotFound(false)
    const controller = new AbortController(); abort.current = controller
    try { const value = await client.readCancelBill(pending, controller.signal); if (!alive.current) return; if (value.kind === 'ok') await accept(value.value); else { setNotFound(true); setError('ยังไม่พบคำขอเดิมที่สาขา ใช้ PIN ใหม่เพื่อตรวจและส่งคำขอเดิม โดยไม่เปลี่ยนโต๊ะหรือรุ่นข้อมูล') } }
    catch { if (alive.current) setError('อ่านผลยกเลิกบิลไม่ได้ เก็บคำขอเดิมไว้ กรุณาตรวจใหม่') }
    finally { lock.current = false; if (alive.current) setBusy(false) }
  }
  return <>
    <p>รายการที่ส่งแล้วต้องผ่าน D06 จนไม่มีจำนวน Active ก่อนยกเลิกทั้งบิล ต้องยกเลิกคำขอชำระและย้อนรายการชำระที่มีผลก่อน รายการในเครื่องจะไม่ถูกส่งหรือลบทิ้งอัตโนมัติ</p>
    {!loaded && <p role="status">{error || 'กำลังอ่านคำขอยกเลิกบิลเดิม'}</p>}{error && <p role="alert">{error}</p>}
    {pending ? <><p>มีคำขอยกเลิกบิลเดิมค้าง · บิล {pending.tableSessionId} · คำขอ {pending.commandRequestId}</p><button disabled={busy} onClick={() => { void recover() }}>ตรวจผลยกเลิกบิลที่ค้าง</button>{notFound && <button disabled={busy} onClick={() => { setPin(''); setPrompt(true) }}>🔑 ใช้ PIN ใหม่กับคำขอยกเลิกบิลเดิม</button>}</> : <>
      <label>เหตุผลยกเลิกบิล (ไม่บังคับ)<input maxLength={500} disabled={!loaded || busy || prompt || settled || detail?.session.status !== 'Ordering' || active} value={reason} onChange={event => setReason(event.target.value)} /></label>
      {active && <p>ยังมีรายการ Active กรุณาดำเนินการ D06 ให้ครบก่อนยกเลิกบิล</p>}
      {detail && detail.session.status !== 'Ordering' && <p>ต้องกลับสู่สถานะรับออเดอร์และไม่มียอดชำระที่มีผลก่อนยกเลิกบิล</p>}
      <button disabled={!canStart || prompt} onClick={() => { setPin(''); setPrompt(true) }}>🔑 ยืนยันยกเลิกทั้งบิล</button>
    </>}
    {prompt && <form aria-label="ยืนยันสิทธิ์ยกเลิกบิล" onSubmit={event => { event.preventDefault(); void submit() }}><p>ยืนยันยกเลิกทั้งบิล {pending?.tableSessionId ?? detail?.session.tableSessionId} และคืนโต๊ะว่าง โดยเก็บประวัติทั้งหมด</p><label>PIN ผู้อนุมัติยกเลิกบิล<input autoFocus type="password" autoComplete="new-password" maxLength={128} disabled={busy} value={pin} onChange={event => setPin(event.target.value)} /></label><button type="submit" disabled={busy || !pin}>ยืนยัน PIN และยกเลิกบิล</button><button type="button" disabled={busy} onClick={() => { setPin(''); setPrompt(false) }}>ยกเลิกการกรอก PIN ยกเลิกบิล</button></form>}
  </>
}

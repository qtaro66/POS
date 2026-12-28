import { useMemo, useState } from 'react'
import { boundedRead } from '../shell/systemReadDeadline.ts'
import { useAdjustmentFormKey, useAdjustmentJournal } from './useAdjustmentJournal.ts'
import type { OrderingEntryPort } from './OrderEntryWorkspace.tsx'
import type { SessionDetail } from '../api/orderingContracts.ts'
import { CancelBillRejected, validateCancelBillCommand, type CancelBillReceipt } from '../api/cancelBillContracts.ts'
import { createCancelBillJournal } from './cancelBillJournal.ts'

export function CancelBillWorkspace({ port, detail, refresh }: { port: OrderingEntryPort; detail: SessionDetail | null; refresh: () => void }) {
  return <CancelBillOwner key={JSON.stringify(port.client.noticeReprintScope)} port={port} detail={detail} refresh={refresh} />
}
function CancelBillOwner({ port, detail, refresh }: { port: OrderingEntryPort; detail: SessionDetail | null; refresh: () => void }) {
  const [receipt, setReceipt] = useState<CancelBillReceipt | null>(null), [notice, setNotice] = useState('')
  const formKey = useAdjustmentFormKey(port, detail)
  return <section aria-label="ยกเลิกทั้งบิลก่อนชำระ"><h3>ยกเลิกทั้งบิลก่อนชำระ</h3>
    <CancelBillScope key={formKey} port={port} detail={detail} refresh={refresh} accepted={value => { setReceipt(value); setNotice('') }} rejected={setNotice} />
    {notice && <p role="alert">{notice}</p>}
    {receipt && <section aria-label="ผลยกเลิกบิลที่บันทึกแล้ว"><p>ยกเลิกบิลแล้ว · โต๊ะ {receipt.tableId} ว่างแล้ว · บิล {receipt.command.tableSessionId}</p><p>ผู้ดำเนินการ {receipt.requesterEmployeeId} · ผู้อนุมัติ {receipt.approverEmployeeId} · รายการประวัติ {receipt.historicalLineCount}</p><p>คำขอ {receipt.command.commandRequestId}</p>{receipt.command.reason && <p>เหตุผล: {receipt.command.reason}</p>}</section>}
  </section>
}
function CancelBillScope({ port, detail, refresh, accepted, rejected }: { port: OrderingEntryPort; detail: SessionDetail | null; refresh: () => void; accepted: (value: CancelBillReceipt) => void; rejected: (value: string) => void }) {
  const { client } = port, journal = useMemo(() => createCancelBillJournal(client.noticeReprintScope, port.factory), [client, port.factory])
  const { loaded, failed, pending, busy, reload, begin, finish, reserve, clear, verifyPending } = useAdjustmentJournal(journal)
  const [error, setError] = useState('')
  const [reason, setReason] = useState(''), [pin, setPin] = useState(''), [prompt, setPrompt] = useState(false), [notFound, setNotFound] = useState(false), [settled, setSettled] = useState(false)
  const active = detail?.batches.some(batch => batch.lines.some(line => line.activeQuantity > 0)) ?? false
  const validReason = reason.trim().length <= 500 && ![...reason].some(c => { const n = c.charCodeAt(0); return n < 32 || n >= 127 && n <= 159 })
  const canStart = loaded && !busy && !pending && !settled && detail?.session.status === 'Ordering' && !active && Number.isSafeInteger(detail.session.tableVersion) && detail.session.tableVersion < Number.MAX_SAFE_INTEGER && validReason
  const warning = 'สาขายกเลิกบิลแล้ว แต่บันทึกในเครื่องยังไม่ครบ ตรวจผลคำขอเดิมอีกครั้ง'

  function refreshTable() {
    try { refresh() } catch { setError('อ่านข้อมูลโต๊ะล่าสุดไม่ได้ กรุณารีเฟรชข้อมูล') }
  }

  async function accept(value: CancelBillReceipt, signal: AbortSignal) {
    // Keep the confirmed receipt visible even if the original local record cannot be retired.
    accepted(value)
    setSettled(true)
    try { await clear(value.command.commandRequestId, signal, value.command) }
    catch { if (!signal.aborted) setError(warning); return }
    if (!signal.aborted) refreshTable()
  }

  async function submit() {
    if (!prompt || !pin || pin.length > 128 || settled || !(pending ? notFound : canStart)) return
    const signal = begin()
    if (!signal) return
    const fresh = pin
    setPin(''); setPrompt(false); setNotFound(false); setError('')
    let intent = pending
    try {
      if (!intent) {
        intent = validateCancelBillCommand({ schemaVersion: 1, commandRequestId: crypto.randomUUID(), tableSessionId: detail!.session.tableSessionId, expectedVersion: detail!.session.tableVersion, reason: reason.trim() || null })
        await reserve(intent, signal)
      } else if (!await verifyPending(intent, signal)) return
      if (signal.aborted) return
      const value = await client.cancelBill(intent, fresh, signal)
      if (!signal.aborted) await accept(value, signal)
    } catch (cause) {
      if (signal.aborted) return
      if (cause instanceof CancelBillRejected && cause.definitive && intent) {
        try {
          await clear(intent.commandRequestId, signal, intent)
          if (signal.aborted) return
          setSettled(true)
          rejected('ยังยกเลิกบิลไม่ได้ ตรวจรายการ D06 คำขอชำระ และสถานะโต๊ะล่าสุดก่อนเริ่มคำขอใหม่')
          refreshTable()
        } catch {
          if (!signal.aborted) setError('ยังปรับปรุงคำขอในเครื่องไม่ได้ กรุณาตรวจคำขอเดิมอีกครั้ง')
        }
        return
      }
      if (cause instanceof CancelBillRejected) setError(cause.code === 'InvalidPin' ? 'PIN ไม่ถูกต้อง ตรวจผลเดิมก่อนใช้ PIN ใหม่' : 'ผู้ยืนยันไม่มีสิทธิ์ CancelBill ล่าสุด ตรวจผลเดิมก่อนลองใหม่')
      else setError('ยังยืนยันผลยกเลิกบิลไม่ได้ ตรวจผลคำขอเดิม ห้ามสร้างคำขอทดแทน')
    } finally { finish(signal) }
  }

  async function recover() {
    if (!pending) return
    const signal = begin()
    if (!signal) return
    setPin(''); setPrompt(false); setError(''); setNotFound(false)
    try {
      const value = await boundedRead(signal, request => client.readCancelBill(pending, request))
      if (signal.aborted) return
      if (value.kind === 'ok') await accept(value.value, signal)
      else if (settled) setError(warning)
      else {
        setNotFound(true)
        setError('ยังไม่พบคำขอเดิมที่สาขา ใช้ PIN ใหม่เพื่อตรวจและส่งคำขอเดิม โดยไม่เปลี่ยนโต๊ะหรือรุ่นข้อมูล')
      }
    } catch {
      if (!signal.aborted) setError(settled ? warning : 'อ่านผลยกเลิกบิลไม่ได้ เก็บคำขอเดิมไว้ กรุณาตรวจใหม่')
    } finally { finish(signal) }
  }
  return <>
    <p>รายการที่ส่งแล้วต้องผ่าน D06 จนไม่มีจำนวน Active ก่อนยกเลิกทั้งบิล ต้องยกเลิกคำขอชำระและย้อนรายการชำระที่มีผลก่อน รายการในเครื่องจะไม่ถูกส่งหรือลบทิ้งอัตโนมัติ</p>
    {!loaded && !failed && <p role="status">กำลังอ่านคำขอยกเลิกบิลเดิม</p>}
    {failed ? <><p role="alert">ตรวจคำขอยกเลิกบิลที่บันทึกไว้ไม่ได้ กรุณาอ่านคำขออีกครั้งก่อนดำเนินการ</p>
      <button disabled={busy} onClick={() => { setError(''); reload() }}>อ่านคำขอยกเลิกบิลอีกครั้ง</button></>
      : error && <p role="alert">{error}</p>}
    {pending ? <><p>มีคำขอยกเลิกบิลเดิมค้าง · บิล {pending.tableSessionId} · คำขอ {pending.commandRequestId}</p><button disabled={!loaded || busy} onClick={() => { void recover() }}>ตรวจผลยกเลิกบิลที่ค้าง</button>{loaded && notFound && !settled && <button disabled={busy} onClick={() => { setPin(''); setPrompt(true) }}>🔑 ใช้ PIN ใหม่กับคำขอยกเลิกบิลเดิม</button>}</> : <>
      <label>เหตุผลยกเลิกบิล (ไม่บังคับ)<input maxLength={500} disabled={!loaded || busy || prompt || settled || detail?.session.status !== 'Ordering' || active} value={reason} onChange={event => setReason(event.target.value)} /></label>
      {active && <p>ยังมีรายการ Active กรุณาดำเนินการ D06 ให้ครบก่อนยกเลิกบิล</p>}
      {detail && detail.session.status !== 'Ordering' && <p>ต้องกลับสู่สถานะรับออเดอร์และไม่มียอดชำระที่มีผลก่อนยกเลิกบิล</p>}
      <button disabled={!canStart || prompt} onClick={() => { setPin(''); setPrompt(true) }}>🔑 ยืนยันยกเลิกทั้งบิล</button>
    </>}
    {prompt && <form aria-label="ยืนยันสิทธิ์ยกเลิกบิล" onSubmit={event => { event.preventDefault(); void submit() }}><p>ยืนยันยกเลิกทั้งบิล {pending?.tableSessionId ?? detail?.session.tableSessionId} และคืนโต๊ะว่าง โดยเก็บประวัติทั้งหมด</p><label>PIN ผู้อนุมัติยกเลิกบิล<input autoFocus type="password" autoComplete="new-password" maxLength={128} disabled={busy} value={pin} onChange={event => setPin(event.target.value)} /></label><button type="submit" disabled={busy || !pin}>ยืนยัน PIN และยกเลิกบิล</button><button type="button" disabled={busy} onClick={() => { setPin(''); setPrompt(false) }}>ยกเลิกการกรอก PIN ยกเลิกบิล</button></form>}
  </>
}

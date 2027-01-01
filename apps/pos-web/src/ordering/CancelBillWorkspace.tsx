import { useMemo, useState } from 'react'
import { useAdjustmentFormKey, useAdjustmentJournal, useAdjustmentResult, useOrderingOwnerKey, type AdjustmentResult } from './useAdjustmentJournal.ts'
import type { OrderingEntryPort } from './OrderEntryWorkspace.tsx'
import type { SessionDetail } from '../api/orderingContracts.ts'
import { CancelBillRejected, validateCancelBillCommand, type CancelBillCommand, type CancelBillReceipt } from '../api/cancelBillContracts.ts'
import { createCancelBillJournal } from './cancelBillJournal.ts'

type Props = { port: OrderingEntryPort; detail: SessionDetail | null; refresh: () => void; openHistory?: (receipt: CancelBillReceipt) => void }

export function CancelBillWorkspace(props: Props) {
  const owner = useOrderingOwnerKey(props.port)
  return <CancelBillOwner key={owner} {...props} />
}

function CancelBillOwner(props: Props) {
  const owner = useAdjustmentResult<CancelBillCommand, CancelBillReceipt>()
  const receipt = owner.result?.receipt
  const formKey = useAdjustmentFormKey(props.port, props.detail)
  return <section aria-label="ยกเลิกทั้งบิลก่อนชำระ"><h3>ยกเลิกทั้งบิลก่อนชำระ</h3>
    <CancelBillScope key={formKey} {...props} owner={owner} />
    {receipt === null && <p role="alert">ยังยกเลิกบิลไม่ได้ ตรวจรายการ D06 คำขอชำระ และสถานะโต๊ะล่าสุดก่อนเริ่มคำขอใหม่</p>}
    {receipt && <section aria-label="ผลยกเลิกบิลที่บันทึกแล้ว"><p>ยกเลิกบิลแล้ว · โต๊ะ {receipt.tableId} ว่างแล้ว · บิล {receipt.command.tableSessionId}</p><p>ผู้ดำเนินการ {receipt.requesterEmployeeId} · ผู้อนุมัติ {receipt.approverEmployeeId} · รายการประวัติ {receipt.historicalLineCount}</p><p>คำขอ {receipt.command.commandRequestId}</p>{receipt.command.reason && <p>เหตุผล: {receipt.command.reason}</p>}
      {props.openHistory && <button type="button" onClick={() => props.openHistory?.(receipt)}>ดูประวัติบิลที่ยกเลิก</button>}
    </section>}
  </section>
}

function CancelBillScope({ port, detail, refresh, owner }: Props & { owner: AdjustmentResult<CancelBillCommand, CancelBillReceipt> }) {
  const { client } = port, journal = useMemo(() => createCancelBillJournal(client.noticeReprintScope, port.factory), [client, port.factory])
  const { loaded, failed, pending, busy, reload, submit, recover, notFound, awaitingRefresh, canCheck, cleanup,
    pin, setPin, prompt, setPrompt, error } = useAdjustmentJournal(journal, owner, {
    post: client.cancelBill, lookup: client.readCancelBill, rejection: CancelBillRejected, refresh,
    messages: {
      invalid: 'PIN ไม่ถูกต้อง ตรวจผลเดิมก่อนใช้ PIN ใหม่', denied: 'ผู้ยืนยันไม่มีสิทธิ์ CancelBill ล่าสุด ตรวจผลเดิมก่อนลองใหม่',
      uncertain: 'ยังยืนยันผลยกเลิกบิลไม่ได้ ตรวจผลคำขอเดิม ห้ามสร้างคำขอทดแทน',
      absent: 'ยังไม่พบคำขอเดิมที่สาขา ใช้ PIN ใหม่เพื่อตรวจและส่งคำขอเดิม โดยไม่เปลี่ยนโต๊ะหรือรุ่นข้อมูล',
      unreadable: 'อ่านผลยกเลิกบิลไม่ได้ เก็บคำขอเดิมไว้ กรุณาตรวจใหม่',
      cleanup: 'สาขายกเลิกบิลแล้ว แต่บันทึกในเครื่องยังไม่ครบ ตรวจผลคำขอเดิมอีกครั้ง',
    },
  })
  const [reason, setReason] = useState('')
  const active = detail?.batches.some(batch => batch.lines.some(line => line.activeQuantity > 0)) ?? false
  const validReason = reason.trim().length <= 500 && ![...reason].some(c => { const n = c.charCodeAt(0); return n < 32 || n >= 127 && n <= 159 })
  const canStart = loaded && !busy && !pending && !awaitingRefresh && detail?.session.status === 'Ordering' && !active && Number.isSafeInteger(detail.session.tableVersion) && detail.session.tableVersion < Number.MAX_SAFE_INTEGER && validReason
  const prepare = () => validateCancelBillCommand({ schemaVersion: 1, commandRequestId: crypto.randomUUID(), tableSessionId: detail!.session.tableSessionId, expectedVersion: detail!.session.tableVersion, reason: reason.trim() || null })

  return <>
    <p>รายการที่ส่งแล้วต้องผ่าน D06 จนไม่มีจำนวน Active ก่อนยกเลิกทั้งบิล ต้องยกเลิกคำขอชำระและย้อนรายการชำระที่มีผลก่อน รายการในเครื่องจะไม่ถูกส่งหรือลบทิ้งอัตโนมัติ</p>
    {!loaded && !failed && <p role="status">กำลังอ่านคำขอยกเลิกบิลเดิม</p>}
    {failed ? <><p role="alert">ตรวจคำขอยกเลิกบิลที่บันทึกไว้ไม่ได้ กรุณาอ่านคำขออีกครั้งก่อนดำเนินการ</p>
      <button disabled={busy} onClick={reload}>อ่านคำขอยกเลิกบิลอีกครั้ง</button></>
      : error && <p role="alert">{error}</p>}
    {cleanup && <button onClick={cleanup}>ล้างคำขอที่ทราบผลแล้วในเครื่อง</button>}
    {pending ? <><p>มีคำขอยกเลิกบิลเดิมค้าง · บิล {pending.tableSessionId} · คำขอ {pending.commandRequestId}</p>
      {pending.reason && <p>เหตุผลที่บันทึก {pending.reason}</p>}
      {canCheck && <button disabled={!loaded || busy} onClick={recover}>ตรวจผลยกเลิกบิลที่ค้าง</button>}
      {notFound && <button disabled={busy} onClick={() => { setPin(''); setPrompt(true) }}>🔑 ใช้ PIN ใหม่กับคำขอยกเลิกบิลเดิม</button>}</> : <>
      <label>เหตุผลยกเลิกบิล (ไม่บังคับ)<input maxLength={500} disabled={!loaded || busy || prompt || awaitingRefresh || detail?.session.status !== 'Ordering' || active} value={reason} onChange={event => setReason(event.target.value)} /></label>
      {active && <p>ยังมีรายการ Active กรุณาดำเนินการ D06 ให้ครบก่อนยกเลิกบิล</p>}
      {detail && detail.session.status !== 'Ordering' && <p>ต้องกลับสู่สถานะรับออเดอร์และไม่มียอดชำระที่มีผลก่อนยกเลิกบิล</p>}
      <button disabled={!canStart || prompt} onClick={() => { setPin(''); setPrompt(true) }}>🔑 ยืนยันยกเลิกทั้งบิล</button>
    </>}
    {prompt && <form aria-label="ยืนยันสิทธิ์ยกเลิกบิล" onSubmit={event => { event.preventDefault(); submit(prepare, canStart) }}><p>ยืนยันยกเลิกทั้งบิล {pending?.tableSessionId ?? detail?.session.tableSessionId} และคืนโต๊ะว่าง โดยเก็บประวัติทั้งหมด</p><label>PIN ผู้อนุมัติยกเลิกบิล<input autoFocus type="password" autoComplete="new-password" maxLength={128} disabled={busy} value={pin} onChange={event => setPin(event.target.value)} /></label><button type="submit" disabled={busy || !pin}>ยืนยัน PIN และยกเลิกบิล</button><button type="button" disabled={busy} onClick={() => { setPin(''); setPrompt(false) }}>ยกเลิกการกรอก PIN ยกเลิกบิล</button></form>}
  </>
}

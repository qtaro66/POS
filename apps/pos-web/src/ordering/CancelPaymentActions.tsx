import { useRef, useState, type ReactNode } from 'react'
import type { SessionDetail } from '../api/orderingContracts.ts'
import type { CommandSnapshot } from '../api/orderingClient.ts'
import type { OrderingEntryPort } from './OrderEntryWorkspace.tsx'
import { useAdjustmentFormKey } from './useAdjustmentJournal.ts'
import { useTableCommands } from './useTableCommands.ts'
import type { CashCommandArguments } from '../api/cashSaleContracts.ts'

type Props = {
  port: OrderingEntryPort
  detail: SessionDetail
  refresh: () => void
  readPendingCash?: () => CashCommandArguments | undefined
  children: (onCashLockChange: (locked: boolean) => void) => ReactNode
}
const money = new Intl.NumberFormat('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 20 })
const cashWarning = 'ตรวจผลรับเงินสดเดิมก่อนยกเลิกคำขอชำระเงิน'
const absent = 'ยังไม่พบผลที่ Branch ส่งคำขอเดิมซ้ำได้โดยกดยืนยัน'

function cashPending(read: Props['readPendingCash'], sessionId: string) {
  try { return read?.()?.[1] === sessionId }
  catch { return true }
}

const uncertain = 'ยังยืนยันผลไม่ได้ ตรวจผลคำขอเดิมก่อนทำรายการใหม่'
const localWarning = 'สาขาบันทึกผลแล้ว แต่บันทึกในเครื่องยังไม่ครบ ตรวจผลคำขอเดิมอีกครั้ง'

export function CancelPaymentActions(props: Props) {
  const key = useAdjustmentFormKey(props.port, props.detail)
  return <PaymentCancellation key={key} {...props} />
}

function PaymentCancellation({ port, detail, refresh, readPendingCash, children }: Props) {
  const { client } = port
  const { send, check, finalize, entries, loaded, failed, reload, signal, forget } = useTableCommands(port, 'CancelPaymentRequest')
  const [review, setReview] = useState<string>()
  const [cashLocked, setCashLocked] = useState(false)
  const [retryAllowed, setRetryAllowed] = useState(false)
  const [settled, setSettled] = useState<{ id: string; message: string }>()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const lock = useRef(false)
  const sessionId = detail.session.tableSessionId
  const pending = entries.find(entry => entry.command.tableSessionId === sessionId)
  const storedCash = (detail.session.status === 'PaymentPending' || !!pending) && cashPending(readPendingCash, sessionId)
  const blocked = cashLocked || storedCash
  // A fresh observation time alone does not change the bill the operator reviewed.
  const selection = () => JSON.stringify([detail.session, detail.batches, detail.billPreviewTotals, detail.hasOpenCancellationRequest])
  const confirm = review !== undefined && !blocked && review === selection()
  if (review !== undefined && !confirm) setReview(undefined)
  if (blocked && retryAllowed) {
    setRetryAllowed(false)
    setMessage('')
  }
  const own = !pending || pending.command.employeeId === client.employeeId
  const failure = pending && settled?.id === pending.command.requestId ? localWarning : uncertain

  async function run(mode: 'send' | 'check' | 'retry') {
    if (!loaded || !signal || signal.aborted || lock.current || !own) return
    if (mode === 'send' && (!confirm || pending || settled || detail.session.status !== 'PaymentPending')) return
    if (mode === 'retry' && !retryAllowed) return
    if (mode !== 'check' && (cashLocked || cashPending(readPendingCash, sessionId))) {
      setReview(undefined)
      setRetryAllowed(false)
      setMessage('')
      return
    }
    lock.current = true
    setBusy(true); setMessage(''); setRetryAllowed(false)
    try {
      if (mode === 'send') {
        const command = client.prepareCancelPaymentRequest(sessionId, detail.session.tableVersion)
        setReview(undefined)
        const { original, outcome } = await send(command)
        if (!signal.aborted) await apply(original, outcome, signal)
      } else if (pending) {
        const outcome = await check(pending.command, mode === 'retry')
        if (!signal.aborted) await apply(pending.command, outcome, signal)
      }
    } catch {
      if (!signal.aborted) setMessage(failure)
    } finally {
      lock.current = false
      if (!signal.aborted) setBusy(false)
    }
  }

  async function apply(original: CommandSnapshot, outcome: Awaited<ReturnType<typeof check>>, owner: AbortSignal) {
    if (outcome.result.kind === 'durable') {
      const accepted = outcome.result.response.result.status === 'BranchAccepted'
      setSettled({ id: original.requestId, message: accepted ? 'ยกเลิกคำขอชำระเงินแล้ว' : 'Branch ไม่รับคำขอ กรุณาตรวจสถานะโต๊ะล่าสุด' })
      if (!outcome.recoveryRecorded) { setMessage(localWarning); return }
      try { await finalize(original) }
      catch { if (!owner.aborted) setMessage(localWarning); return }
      if (owner.aborted) return
      forget(original)
      try { refresh() } catch { setMessage('อ่านข้อมูลโต๊ะล่าสุดไม่ได้ กรุณารีเฟรชข้อมูล') }
    } else if (outcome.result.kind === 'noDurableResult' && pending?.state === 'pending' && settled?.id !== original.requestId) {
      if (cashPending(readPendingCash, sessionId)) return
      setMessage(absent)
      setRetryAllowed(true)
    } else setMessage(failure)
  }

  return <section aria-label="จัดการคำขอชำระเงิน" aria-busy={busy || !loaded && !failed}>
    {failed && <><p role="alert">อ่านคำขอยกเลิกการชำระในเครื่องไม่ได้ ยังทำรายการชำระเงินไม่ได้</p>
      <button onClick={() => { setMessage(''); reload() }}>อ่านคำขอยกเลิกการชำระอีกครั้ง</button></>}
    {loaded && !busy && !pending && !confirm && !settled && (!storedCash || cashLocked) && children(setCashLocked)}
    {storedCash && !cashLocked && !settled && <p role="status">{cashWarning}</p>}
    {loaded && !pending && !settled && !blocked && detail.session.status === 'PaymentPending' && (confirm ? <section className="transfer-review" aria-label="ตรวจสอบก่อนยกเลิกคำขอชำระเงิน">
      <strong>โต๊ะ {detail.session.tableId} · ยกเลิกคำขอชำระเงินเพื่อกลับไปสั่งอาหารต่อ?</strong>
      <p>รายการที่ยังอยู่ในบิล {detail.batches.flatMap(batch => batch.lines).filter(line => line.activeQuantity > 0).length} รายการ</p>
      <p>{detail.billPreviewTotals ? 'ยอดสุทธิ ' + money.format(detail.billPreviewTotals.netTotal) + ' บาท' : 'ไม่มีข้อมูลยอดสุทธิ'}</p>
      <p>รายการอาหารยังอยู่ในบิล การยกเลิกคำขอนี้ไม่มีการคืนเงิน</p>
      <button disabled={busy} onClick={() => { void run('send') }}>ยืนยันยกเลิกคำขอชำระเงิน</button>
      <button disabled={busy} onClick={() => setReview(undefined)}>กลับ</button>
    </section> : <button disabled={busy} onClick={() => setReview(selection())}>ยกเลิกคำขอชำระเงิน</button>)}
    {pending && (own ? <>
      <p>คำขอเดิม: {pending.command.requestId}</p>
      <button disabled={busy} onClick={() => { void run('check') }}>ตรวจผลคำขอยกเลิกเดิม</button>
      {retryAllowed && !blocked && <button disabled={busy} onClick={() => { void run('retry') }}>ยืนยันส่งคำขอเดิมซ้ำ</button>}
    </> : <p role="status">มีคำขอค้างของพนักงานเดิม กรุณาให้พนักงานเดิมเข้าสู่ระบบเพื่อตรวจผล</p>)}
    {settled && <p role="status">{settled.message}</p>}
    {message && <p role="status">{message}</p>}
  </section>
}

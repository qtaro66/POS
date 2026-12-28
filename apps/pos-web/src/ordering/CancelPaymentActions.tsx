import { useRef, useState, type ReactNode } from 'react'
import type { SessionDetail } from '../api/orderingContracts.ts'
import type { CommandSnapshot } from '../api/orderingClient.ts'
import type { OrderingEntryPort } from './OrderEntryWorkspace.tsx'
import { useAdjustmentFormKey } from './useAdjustmentJournal.ts'
import { useTableCommands } from './useTableCommands.ts'

type Props = { port: OrderingEntryPort; detail: SessionDetail; refresh: () => void; children?: ReactNode }
const uncertain = 'ยังยืนยันผลไม่ได้ ตรวจผลคำขอเดิมก่อนทำรายการใหม่'
const localWarning = 'สาขาบันทึกผลแล้ว แต่บันทึกในเครื่องยังไม่ครบ ตรวจผลคำขอเดิมอีกครั้ง'

export function CancelPaymentActions(props: Props) {
  const key = useAdjustmentFormKey(props.port, props.detail)
  return <PaymentCancellation key={key} {...props} />
}

function PaymentCancellation({ port, detail, refresh, children }: Props) {
  const { client } = port
  const { recovery, entries, loaded, failed, reload, signal, remember, forget } = useTableCommands(port, 'CancelPaymentRequest')
  const [confirm, setConfirm] = useState(false)
  const [retryAllowed, setRetryAllowed] = useState(false)
  const [settled, setSettled] = useState<{ id: string; message: string }>()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const lock = useRef(false)
  const sessionId = detail.session.tableSessionId
  const pending = entries.find(entry => entry.command.tableSessionId === sessionId)
  const own = !pending || pending.command.employeeId === client.employeeId
  const failure = pending && settled?.id === pending.command.requestId ? localWarning : uncertain

  async function run(mode: 'send' | 'check' | 'retry') {
    if (!loaded || !signal || signal.aborted || lock.current || !own) return
    if (mode === 'send' && (!confirm || pending || settled || detail.session.status !== 'PaymentPending')) return
    if (mode === 'retry' && !retryAllowed) return
    lock.current = true
    setBusy(true); setMessage(''); setRetryAllowed(false)
    try {
      if (mode === 'send') {
        const command = client.prepareCancelPaymentRequest(sessionId, detail.session.tableVersion)
        const original = remember(command)
        setConfirm(false)
        const outcome = await recovery.send(command, undefined, signal)
        if (!signal.aborted) await apply(original, outcome, signal)
      } else if (pending) {
        const outcome = mode === 'check' ? await recovery.recover(pending.command) : await recovery.retry(pending.command)
        if (!signal.aborted) await apply(pending.command, outcome, signal)
      }
    } catch {
      if (!signal.aborted) setMessage(failure)
    } finally {
      lock.current = false
      if (!signal.aborted) setBusy(false)
    }
  }

  async function apply(original: CommandSnapshot, outcome: Awaited<ReturnType<typeof recovery.retry>>, owner: AbortSignal) {
    if (outcome.result.kind === 'durable') {
      const accepted = outcome.result.response.result.status === 'BranchAccepted'
      setSettled({ id: original.requestId, message: accepted ? 'ยกเลิกคำขอชำระเงินแล้ว' : 'Branch ไม่รับคำขอ กรุณาตรวจสถานะโต๊ะล่าสุด' })
      if (!outcome.recoveryRecorded) { setMessage(localWarning); return }
      try { await recovery.finalize(original) }
      catch { if (!owner.aborted) setMessage(localWarning); return }
      if (owner.aborted) return
      forget(original.requestId)
      try { refresh() } catch { setMessage('อ่านข้อมูลโต๊ะล่าสุดไม่ได้ กรุณารีเฟรชข้อมูล') }
    } else if (outcome.result.kind === 'noDurableResult' && pending?.state === 'pending' && settled?.id !== original.requestId) {
      setMessage('ยังไม่พบผลที่ Branch ส่งคำขอเดิมซ้ำได้โดยกดยืนยัน')
      setRetryAllowed(true)
    } else setMessage(failure)
  }

  return <section aria-label="จัดการคำขอชำระเงิน" aria-busy={busy || !loaded && !failed}>
    {failed && <><p role="alert">อ่านคำขอยกเลิกการชำระในเครื่องไม่ได้ ยังทำรายการชำระเงินไม่ได้</p>
      <button onClick={reload}>อ่านคำขอยกเลิกการชำระอีกครั้ง</button></>}
    {loaded && !busy && !pending && !confirm && !settled && children}
    {loaded && !pending && !settled && detail.session.status === 'PaymentPending' && (confirm ? <>
      <p>ยกเลิกคำขอชำระเงินเพื่อกลับไปสั่งอาหารต่อ?</p>
      <button disabled={busy} onClick={() => { void run('send') }}>ยืนยันยกเลิกคำขอชำระเงิน</button>
      <button disabled={busy} onClick={() => setConfirm(false)}>กลับ</button>
    </> : <button disabled={busy} onClick={() => setConfirm(true)}>ยกเลิกคำขอชำระเงิน</button>)}
    {pending && (own ? <>
      <p>คำขอเดิม: {pending.command.requestId}</p>
      <button disabled={busy} onClick={() => { void run('check') }}>ตรวจผลคำขอยกเลิกเดิม</button>
      {retryAllowed && <button disabled={busy} onClick={() => { void run('retry') }}>ยืนยันส่งคำขอเดิมซ้ำ</button>}
    </> : <p role="status">มีคำขอค้างของพนักงานเดิม กรุณาให้พนักงานเดิมเข้าสู่ระบบเพื่อตรวจผล</p>)}
    {settled && <p role="status">{settled.message}</p>}
    {message && <p role="status">{message}</p>}
  </section>
}

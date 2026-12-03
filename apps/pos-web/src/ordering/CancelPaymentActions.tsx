import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { SessionDetail } from '../api/orderingContracts.ts'
import { createCommandJournal, type JournalEntry } from './commandJournal.ts'
import { createCommandRecovery } from './commandRecovery.ts'
import type { OrderingEntryPort } from './OrderEntryWorkspace.tsx'

/** Mount with the current employee/client key. Reload only reads the local journal. */
export function CancelPaymentActions({ port, detail, refresh, children }: {
  port: OrderingEntryPort; detail: SessionDetail; refresh: () => void; children?: ReactNode
}) {
  const { client, factory } = port
  const recovery = useMemo(() => createCommandRecovery(client, createCommandJournal(factory)), [client, factory])
  const [loaded, setLoaded] = useState(false)
  const [pending, setPending] = useState<JournalEntry>()
  const [confirm, setConfirm] = useState(false)
  const [retryAllowed, setRetryAllowed] = useState(false)
  const [done, setDone] = useState<number>()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const lock = useRef(false), owner = useRef<typeof recovery | null>(recovery)
  const sessionId = detail.session.tableSessionId
  useEffect(() => {
    owner.current = recovery
    let active = true
    void recovery.list().then(entries => {
      if (!active) return
      setPending(entries.find(entry => entry.command.action === 'CancelPaymentRequest' && entry.command.tableSessionId === sessionId))
      setLoaded(true)
    }).catch(() => { if (active) setMessage('อ่านคำขอเดิมไม่ได้ กรุณาเปิดหน้านี้ใหม่') })
    return () => { active = false; owner.current = null }
  }, [recovery, sessionId])

  async function run(mode: 'send' | 'check' | 'retry') {
    if (!loaded || lock.current || pending && pending.command.employeeId !== client.employeeId) return
    lock.current = true; setBusy(true); setMessage(''); setRetryAllowed(false)
    try {
      let requestId = pending?.command.requestId
      if (mode === 'send') {
        const command = client.prepareCancelPaymentRequest(sessionId, detail.session.tableVersion)
        requestId = command.requestId
        // Keep the original identity even when saving locally fails. No new request may be created.
        setPending({ command: client.snapshot(command), state: 'pending' })
        setConfirm(false)
        const outcome = await recovery.send(command)
        if (owner.current !== recovery) return
        await apply(requestId, outcome)
      } else if (requestId) {
        const outcome = mode === 'check' ? await recovery.recover(requestId) : await recovery.retry(requestId)
        if (owner.current !== recovery) return
        await apply(requestId, outcome)
      }
    } catch {
      if (owner.current === recovery) setMessage('ยังยืนยันผลไม่ได้ ตรวจผลคำขอเดิมก่อนทำรายการใหม่')
    } finally {
      lock.current = false
      if (owner.current === recovery) setBusy(false)
    }
  }

  async function apply(requestId: string, outcome: Awaited<ReturnType<typeof recovery.retry>>) {
    if (outcome.result.kind === 'durable' && outcome.recoveryRecorded) {
      const accepted = outcome.result.response.result.status === 'BranchAccepted'
      setDone(detail.session.tableVersion)
      setMessage(accepted ? 'ยกเลิกคำขอชำระเงินแล้ว' : 'Branch ไม่รับคำขอ กรุณาตรวจสถานะโต๊ะล่าสุด')
      await recovery.finalize(requestId)
      if (owner.current !== recovery) return
      setPending(undefined)
      refresh()
    } else if (outcome.result.kind === 'noDurableResult') {
      setMessage('ยังไม่พบผลที่ Branch ส่งคำขอเดิมซ้ำได้โดยกดยืนยัน')
      setRetryAllowed(true)
    } else setMessage('ยังยืนยันผลไม่ได้ ตรวจผลคำขอเดิมก่อนทำรายการใหม่')
  }

  const own = !pending || pending.command.employeeId === client.employeeId
  const settled = done === detail.session.tableVersion
  return <section aria-label="จัดการคำขอชำระเงิน">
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
    {message && <p role="status">{message}</p>}
  </section>
}

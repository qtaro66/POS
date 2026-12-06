import { useEffect, useMemo, useRef, useState } from 'react'
import { isCloseTableReason } from '../api/orderingClient.ts'
import type { SessionDetail } from '../api/orderingContracts.ts'
import { createCommandJournal, type JournalEntry } from './commandJournal.ts'
import { createCommandRecovery } from './commandRecovery.ts'
import { createBasketStore } from './basketStore.ts'
import type { OrderingEntryPort } from './OrderEntryWorkspace.tsx'

/** Kept outside the selected detail so a closed session can still be recovered after reload. */
export function CloseEmptyTable({ port, detail, refresh }: { port: OrderingEntryPort; detail: SessionDetail | null; refresh: () => void }) {
  const { client, factory } = port
  const recovery = useMemo(() => createCommandRecovery(client, createCommandJournal(factory)), [client, factory])
  const baskets = useMemo(() => createBasketStore(factory), [factory])
  const [entries, setEntries] = useState<readonly JournalEntry[]>([])
  const [loaded, setLoaded] = useState(false), [busy, setBusy] = useState(false)
  const [reason, setReason] = useState(''), [confirm, setConfirm] = useState<string>(), [message, setMessage] = useState('')
  const [retry, setRetry] = useState<string>()
  const owner = useRef<typeof recovery | null>(recovery), lock = useRef(false)
  useEffect(() => {
    owner.current = recovery
    let active = true
    void recovery.list().then(rows => {
      if (active) { setEntries(rows.filter(row => row.command.action === 'CloseTable')); setLoaded(true) }
    }).catch(() => { if (active) setMessage('อ่านคำขอปิดโต๊ะค้างไม่ได้ กรุณาเปิดหน้านี้ใหม่') })
    return () => { active = false; owner.current = null }
  }, [recovery])
  const eligible = detail?.session.status === 'Ordering' && !detail.hasOpenCancellationRequest && (detail.billPreviewTotals === null || detail.billPreviewTotals.netTotal === 0)
    && detail.batches.every(batch => batch.lines.every(line => line.activeQuantity === 0 &&
      (line.status === 'Cancelled' || line.status === 'Active' && (line.transferredQuantity ?? 0) > 0)))
  const confirmationKey = JSON.stringify([detail?.session.tableSessionId, detail?.session.tableVersion, reason.trim()])
  const confirmed = confirm === confirmationKey
  async function run(mode: 'send' | 'check' | 'retry', row?: JournalEntry) {
    if (lock.current || !loaded || row && row.command.employeeId !== client.employeeId) return
    if (mode === 'send' && (!eligible || !detail || !confirmed || entries.length || !isCloseTableReason(reason.trim()))) return
    lock.current = true; setBusy(true); setRetry(undefined); setMessage('')
    try {
      if (mode === 'send') {
        const basket = await baskets.load({ ...client.scope, employeeId: client.employeeId, tableSessionId: detail!.session.tableSessionId })
        if (owner.current !== recovery) return
        if (basket && (basket.lines.length || basket.pendingRequestId)) {
          setConfirm(undefined); setMessage('ยังมีตะกร้าหรือคำขอส่งรายการค้างในเครื่อง กรุณาจัดการก่อนปิดโต๊ะ'); return
        }
      }
      const command = mode === 'send' ? client.prepareCloseTable(detail!.session.tableSessionId, detail!.session.tableVersion, reason.trim()) : undefined
      const requestId = command?.requestId ?? row!.command.requestId
      if (command) { setEntries([{ command: client.snapshot(command), state: 'pending' }]); setConfirm(undefined) }
      const outcome = command ? await recovery.send(command) : mode === 'check' ? await recovery.recover(requestId) : await recovery.retry(requestId)
      if (owner.current !== recovery) return
      if (outcome.result.kind === 'durable' && outcome.recoveryRecorded) {
        const accepted = outcome.result.response.result.status === 'BranchAccepted'
        await recovery.finalize(requestId)
        if (owner.current !== recovery) return
        setEntries(previous => previous.filter(entry => entry.command.requestId !== requestId))
        setReason(''); setMessage(accepted ? 'ปิดโต๊ะว่างแล้ว' : 'Branch ไม่รับคำขอปิดโต๊ะ กรุณาตรวจสถานะล่าสุด')
        refresh()
      } else if (outcome.result.kind === 'noDurableResult') {
        setRetry(requestId); setMessage('ยังไม่พบผลปิดโต๊ะที่ Branch ยืนยันส่งคำขอเดิมซ้ำได้')
      } else setMessage('ยังยืนยันผลปิดโต๊ะไม่ได้ ตรวจคำขอเดิมก่อนทำรายการใหม่')
    } catch { if (owner.current === recovery) setMessage('ยังยืนยันผลปิดโต๊ะไม่ได้ ตรวจคำขอเดิมก่อนทำรายการใหม่') }
    finally { lock.current = false; if (owner.current === recovery) setBusy(false) }
  }
  return <section aria-label="ปิดโต๊ะว่าง">
    {loaded && !entries.length && eligible && <>
      <label>เหตุผลปิดโต๊ะ<input value={reason} maxLength={500} disabled={busy} onChange={event => { setReason(event.target.value); setConfirm(undefined) }} /></label>
      {confirmed ? <><p>ยืนยันปิดโต๊ะ {detail!.session.tableId} และคืนเป็นโต๊ะว่าง?</p>
        <button disabled={busy} onClick={() => { void run('send') }}>ยืนยันปิดโต๊ะว่าง</button>
        <button disabled={busy} onClick={() => setConfirm(undefined)}>กลับ</button></>
        : <button disabled={busy || !isCloseTableReason(reason.trim())} onClick={() => setConfirm(confirmationKey)}>ปิดโต๊ะว่าง</button>}
    </>}
    {entries.map(row => <div key={row.command.requestId}>
      <p>คำขอปิดโต๊ะเดิม: {row.command.tableSessionId} · {row.command.requestId}</p>
      {row.command.employeeId === client.employeeId ? <>
        <button disabled={busy} onClick={() => { void run('check', row) }}>ตรวจผลปิดโต๊ะ {row.command.requestId}</button>
        {retry === row.command.requestId && <button disabled={busy} onClick={() => { void run('retry', row) }}>ยืนยันส่งคำขอปิดโต๊ะเดิมซ้ำ</button>}
      </> : <p>ให้พนักงานเดิมเข้าสู่ระบบเพื่อตรวจผลปิดโต๊ะ</p>}
    </div>)}
    {message && <p role="status">{message}</p>}
  </section>
}

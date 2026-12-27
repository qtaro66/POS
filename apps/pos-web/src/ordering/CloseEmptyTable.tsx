import { useEffect, useRef, useState } from 'react'
import { boundedRead } from '../shell/systemReadDeadline.ts'
import { isCloseTableReason } from '../api/orderingClient.ts'
import type { SessionDetail } from '../api/orderingContracts.ts'
import type { JournalEntry } from './commandJournal.ts'
import { useTableCommands } from './useTableCommands.ts'
import { createBasketStore, type BasketRecord } from './basketStore.ts'
import type { OrderingEntryPort } from './OrderEntryWorkspace.tsx'

/** Kept outside the selected detail so a closed session can still be recovered after reload. */
export function CloseEmptyTable({ port, detail, refresh }: { port: OrderingEntryPort; detail: SessionDetail | null; refresh: () => void }) {
  const { client, factory } = port
  const { recovery, signal, entries, loaded, failed, reload, remember, forget } = useTableCommands(port, 'CloseTable')
  const basketCheck = useRef<AbortController | null>(null)
  const [busy, setBusy] = useState(false)
  const [reason, setReason] = useState(''), [confirm, setConfirm] = useState<string>(), [message, setMessage] = useState('')
  const [retry, setRetry] = useState<string>()
  const lock = useRef(false)
  const eligible = detail?.session.status === 'Ordering' && !detail.hasOpenCancellationRequest && (detail.billPreviewTotals === null || detail.billPreviewTotals.netTotal === 0)
    && detail.batches.every(batch => batch.lines.every(line => line.activeQuantity === 0 &&
      (line.status === 'Cancelled' || line.status === 'Active' && (line.transferredQuantity ?? 0) > 0)))
  const confirmationKey = JSON.stringify([detail?.session.tableSessionId, detail?.session.tableVersion, reason.trim()])
  const confirmed = confirm === confirmationKey
  // No close request exists until the basket guard succeeds for this selection.
  useEffect(() => () => { basketCheck.current?.abort() }, [signal, confirmationKey, eligible])
  async function run(mode: 'send' | 'check' | 'retry', row?: JournalEntry) {
    if (lock.current || !loaded || !signal || signal.aborted || row && row.command.employeeId !== client.employeeId) return
    if (mode === 'send' && (!eligible || !detail || !confirmed || entries.length || !isCloseTableReason(reason.trim()))) return
    lock.current = true; setBusy(true); setRetry(undefined); setMessage('')
    try {
      if (mode === 'send') {
        const guard = new AbortController()
        basketCheck.current = guard
        const scope = { ...client.scope, employeeId: client.employeeId, tableSessionId: detail!.session.tableSessionId }
        let basket: BasketRecord | null
        try {
          basket = await boundedRead(guard.signal, () => createBasketStore(factory).load(scope))
        } catch {
          if (!signal.aborted) {
            setConfirm(undefined)
            if (!guard.signal.aborted) setMessage('อ่านตะกร้าไม่ได้ ยังไม่ได้ส่งคำขอปิดโต๊ะ')
          }
          return
        } finally { basketCheck.current = null }
        if (signal.aborted || guard.signal.aborted) return
        if (basket && (basket.lines.length || basket.pendingRequestId)) {
          setConfirm(undefined); setMessage('ยังมีตะกร้าหรือคำขอส่งรายการค้างในเครื่อง กรุณาจัดการก่อนปิดโต๊ะ'); return
        }
      }
      const command = mode === 'send' ? client.prepareCloseTable(detail!.session.tableSessionId, detail!.session.tableVersion, reason.trim()) : undefined
      const requestId = command?.requestId ?? row!.command.requestId
      if (command) { remember(command); setConfirm(undefined) }
      const outcome = command ? await recovery.send(command) : mode === 'check' ? await recovery.recover(requestId) : await recovery.retry(requestId)
      if (signal.aborted) return
      if (outcome.result.kind === 'durable' && outcome.recoveryRecorded) {
        const accepted = outcome.result.response.result.status === 'BranchAccepted'
        await recovery.finalize(requestId)
        if (signal.aborted) return
        forget(requestId)
        setReason(''); setMessage(accepted ? 'ปิดโต๊ะว่างแล้ว' : 'Branch ไม่รับคำขอปิดโต๊ะ กรุณาตรวจสถานะล่าสุด')
        refresh()
      } else if (outcome.result.kind === 'noDurableResult') {
        setRetry(requestId); setMessage('ยังไม่พบผลปิดโต๊ะที่ Branch ยืนยันส่งคำขอเดิมซ้ำได้')
      } else setMessage('ยังยืนยันผลปิดโต๊ะไม่ได้ ตรวจคำขอเดิมก่อนทำรายการใหม่')
    } catch { if (!signal.aborted) setMessage('ยังยืนยันผลปิดโต๊ะไม่ได้ ตรวจคำขอเดิมก่อนทำรายการใหม่') }
    finally { lock.current = false; if (!signal.aborted) setBusy(false) }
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
    {failed && <><p role="status">อ่านคำขอปิดโต๊ะค้างไม่ได้ กรุณาลองอ่านอีกครั้ง</p>
      <button onClick={reload}>อ่านคำขอปิดโต๊ะอีกครั้ง</button></>}
    {message && <p role="status">{message}</p>}
  </section>
}

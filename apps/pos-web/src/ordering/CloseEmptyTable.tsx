import { useState } from 'react'
import { boundedRead } from '../shell/systemReadDeadline.ts'
import { isCloseTableReason } from '../api/orderingClient.ts'
import type { SessionDetail } from '../api/orderingContracts.ts'
import { useOrderingOwnerKey } from './useAdjustmentJournal.ts'
import { useTableOperation } from './useTableOperation.tsx'
import { createBasketStore } from './basketStore.ts'
import type { OrderingEntryPort } from './OrderEntryWorkspace.tsx'

type Props = { port: OrderingEntryPort; detail: SessionDetail | null; refresh: () => void }

/** Kept outside the selected detail so a closed session can still be recovered after reload. */
export function CloseEmptyTable(props: Props) {
  const owner = useOrderingOwnerKey(props.port)
  return <CloseTableForm key={owner} {...props} />
}

function CloseTableForm({ port, detail, refresh }: Props) {
  const { client, factory } = port
  const [reason, setReason] = useState(''), [confirm, setConfirm] = useState<string>()
  const eligible = detail?.session.status === 'Ordering' && !detail.hasOpenCancellationRequest && (detail.billPreviewTotals === null || detail.billPreviewTotals.netTotal === 0)
    && detail.batches.every(batch => batch.lines.every(line => line.activeQuantity === 0 &&
      (line.status === 'Cancelled' || line.status === 'Active' && (line.transferredQuantity ?? 0) > 0)))
  const confirmationKey = JSON.stringify([detail?.session.tableSessionId, detail?.session.tableVersion, reason.trim()])
  const confirmed = confirm === confirmationKey
  if (confirm !== undefined && (!confirmed || !eligible)) setConfirm(undefined)
  const { busy, entries, loaded, failed, reload, send, check, retry, feedback } = useTableOperation(port, {
    action: 'CloseTable', selection: JSON.stringify([confirmationKey, eligible]),
    accepted: 'ปิดโต๊ะว่างแล้ว', rejected: 'Branch ไม่รับคำขอปิดโต๊ะ กรุณาตรวจสถานะล่าสุด',
    uncertain: 'ยังยืนยันผลปิดโต๊ะไม่ได้ ตรวจคำขอเดิมก่อนทำรายการใหม่',
    absent: 'ยังไม่พบผลปิดโต๊ะที่ Branch ยืนยันส่งคำขอเดิมซ้ำได้',
    confirmed() { setReason(''); setConfirm(undefined) },
    refresh: () => refresh(),
  })

  function close() {
    if (!eligible || !detail || !confirmed || !isCloseTableReason(reason.trim())) return
    send(async signal => {
      setConfirm(undefined)
      const scope = { ...client.scope, employeeId: client.employeeId, tableSessionId: detail.session.tableSessionId }
      try {
        const basket = await boundedRead(signal, () => createBasketStore(factory).load(scope))
        signal.throwIfAborted()
        if (basket && (basket.lines.length || basket.pendingRequestId)) {
          return 'ยังมีตะกร้าหรือคำขอส่งรายการค้างในเครื่อง กรุณาจัดการก่อนปิดโต๊ะ'
        }
      } catch { return 'อ่านตะกร้าไม่ได้ ยังไม่ได้ส่งคำขอปิดโต๊ะ' }
      return client.prepareCloseTable(detail.session.tableSessionId, detail.session.tableVersion, reason.trim())
    })
  }

  return <section aria-label="ปิดโต๊ะว่าง">
    {loaded && !entries.length && eligible && <>
      <label>เหตุผลปิดโต๊ะ<input value={reason} maxLength={500} disabled={busy} onChange={event => { setReason(event.target.value); setConfirm(undefined) }} /></label>
      {confirmed ? <><p>ยืนยันปิดโต๊ะ {detail!.session.tableId} และคืนเป็นโต๊ะว่าง?</p>
        <button disabled={busy} onClick={close}>ยืนยันปิดโต๊ะว่าง</button>
        <button disabled={busy} onClick={() => setConfirm(undefined)}>กลับ</button></>
        : <button disabled={busy || !isCloseTableReason(reason.trim())} onClick={() => setConfirm(confirmationKey)}>ปิดโต๊ะว่าง</button>}
    </>}
    {entries.map(row => <div key={row.command.requestId}>
      <p>คำขอปิดโต๊ะเดิม: {row.command.tableSessionId} · {row.command.requestId}</p>
      {row.command.employeeId === client.employeeId ? <>
        <button disabled={busy} onClick={() => check(row)}>ตรวจผลปิดโต๊ะ {row.command.requestId}</button>
        {retry === row.command && <button disabled={busy} onClick={() => check(row, true)}>ยืนยันส่งคำขอปิดโต๊ะเดิมซ้ำ</button>}
      </> : <p>ให้พนักงานเดิมเข้าสู่ระบบเพื่อตรวจผลปิดโต๊ะ</p>}
    </div>)}
    {failed && <><p role="status">อ่านคำขอปิดโต๊ะค้างไม่ได้ กรุณาลองอ่านอีกครั้ง</p>
      <button onClick={reload}>อ่านคำขอปิดโต๊ะอีกครั้ง</button></>}
    {feedback}
  </section>
}

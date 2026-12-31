import { useState } from 'react'
import { boundedRead } from '../shell/systemReadDeadline.ts'
import { isCloseTableReason } from '../api/orderingClient.ts'
import type { SessionDetail } from '../api/orderingContracts.ts'
import { useOrderingOwnerKey } from './useAdjustmentJournal.ts'
import { useTableOperation } from './useTableOperation.tsx'
import { createBasketStore } from './basketStore.ts'
import type { OrderingEntryPort } from './OrderEntryWorkspace.tsx'

const basketBlocked = 'ยังมีตะกร้าหรือคำขอส่งรายการค้างในเครื่อง กรุณาจัดการก่อนปิดโต๊ะ'
type Props = { port: OrderingEntryPort; detail: SessionDetail | null; refresh: () => void }

/** Kept outside the selected detail so a closed session can still be recovered after reload. */
export function CloseEmptyTable(props: Props) {
  const owner = useOrderingOwnerKey(props.port)
  return <CloseTableForm key={owner} {...props} />
}

function CloseTableForm({ port, detail, refresh }: Props) {
  const { client, factory } = port
  const eligible = detail?.session.status === 'Ordering' && !detail.hasOpenCancellationRequest && (detail.billPreviewTotals === null || detail.billPreviewTotals.netTotal === 0)
    && detail.batches.every(batch => batch.lines.every(line => line.activeQuantity === 0 &&
      (line.status === 'Cancelled' || line.status === 'Active' && (line.transferredQuantity ?? 0) > 0)))
  // Retire the local form and its preflight together. Journal recovery belongs to the owner.
  const selection = eligible ? JSON.stringify([detail.session, detail.batches, detail.billPreviewTotals]) : undefined
  const { busy, entries, loaded, failed, reload, send, check, retry, feedback } = useTableOperation(port, {
    action: 'CloseTable', selection, basketBlocked,
    accepted: 'ปิดโต๊ะว่างแล้ว', rejected: 'Branch ไม่รับคำขอปิดโต๊ะ กรุณาตรวจสถานะล่าสุด',
    uncertain: 'ยังยืนยันผลปิดโต๊ะไม่ได้ ตรวจคำขอเดิมก่อนทำรายการใหม่',
    absent: 'ยังไม่พบผลปิดโต๊ะที่ Branch ยืนยันส่งคำขอเดิมซ้ำได้',
    refresh: () => refresh(),
  })

  function close(reason: string) {
    if (!eligible || !detail || !isCloseTableReason(reason)) return
    send(async signal => {
      const scope = { ...client.scope, employeeId: client.employeeId, tableSessionId: detail.session.tableSessionId }
      try {
        const basket = await boundedRead(signal, () => createBasketStore(factory).load(scope))
        signal.throwIfAborted()
        if (basket && (basket.lines.length || basket.pendingRequestId || basket.pendingPrice)) return basketBlocked
      } catch { return 'อ่านตะกร้าไม่ได้ ยังไม่ได้ส่งคำขอปิดโต๊ะ' }
      return client.prepareCloseTable(detail.session.tableSessionId, detail.session.tableVersion, reason)
    })
  }

  return <section aria-label="ปิดโต๊ะว่าง">
    {loaded && !entries.length && eligible &&
      <CloseReview key={selection} detail={detail} busy={busy} close={close} />}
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

function CloseReview({ detail, busy, close }: { detail: SessionDetail; busy: boolean; close: (reason: string) => void }) {
  const [reason, setReason] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const lines = detail.batches.flatMap(batch => batch.lines)
  const cancelled = lines.filter(line => line.status === 'Cancelled').length
  const transferred = lines.filter(line => (line.transferredQuantity ?? 0) > 0).length
  const trimmed = reason.trim()
  return <>
    <label>เหตุผลปิดโต๊ะ<input value={reason} maxLength={500} disabled={busy} onChange={event => { setReason(event.target.value); setConfirmed(false) }} /></label>
    {confirmed ? <section className="transfer-review" aria-label="ตรวจสอบก่อนปิดโต๊ะ">
      <strong>ยืนยันปิดโต๊ะ {detail.session.tableId} และคืนเป็นโต๊ะว่าง?</strong>
      <p style={{ overflowWrap: 'anywhere' }}>เหตุผล: {trimmed}</p>
      <p>ไม่มีรายการคงเหลือ · ไม่มียอดค้างชำระ</p>
      <p>{lines.length ? `ประวัติรายการ · ย้ายออก ${transferred} รายการ · ยกเลิก ${cancelled} รายการ` : 'ไม่มีประวัติรายการ'}</p>
      <button disabled={busy} onClick={() => { setConfirmed(false); close(trimmed) }}>ยืนยันปิดโต๊ะว่าง</button>
      <button disabled={busy} onClick={() => setConfirmed(false)}>กลับ</button>
    </section>
      : <button disabled={busy || !isCloseTableReason(trimmed)} onClick={() => setConfirmed(true)}>ปิดโต๊ะว่าง</button>}
  </>
}

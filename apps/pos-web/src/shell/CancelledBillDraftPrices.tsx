import { historyRead } from './historyRead.ts'
import { useEffect, useRef, useState } from 'react'
import type { createOrderingClient } from '../api/orderingClient.ts'
import type { CancelledBillDetail } from '../api/cancelledBillHistoryContracts.ts'
import { parseCancelledBillDraftPrices, type CancelledDraftPricePage } from '../api/cancelledBillDraftPriceContracts.ts'
type Read = ReturnType<typeof createOrderingClient>['cancelledBillDraftPrices']
const amount = (v: number) => v.toLocaleString('th-TH', { maximumFractionDigits: 20 })
function Evidence({ read, subject }: { read: Read; subject: CancelledBillDetail }) {
  const [state, setState] = useState<{ owner: Read; page: CancelledDraftPricePage | null; error: string } | null>(null), [busy, setBusy] = useState(true)
  const active = useRef<AbortController | null>(null), lock = useRef(false), seen = useRef(new Set<string>())
  useEffect(() => {
    const abort = new AbortController(); active.current = abort; lock.current = false
    void historyRead(abort.signal, signal => read(subject, {}, signal)).then(result => { if (abort.signal.aborted) return; if (result.kind !== 'ok') throw new Error(); seen.current.clear(); setState({ owner: read, page: parseCancelledBillDraftPrices(result.value, subject), error: '' }); setBusy(false) }).catch(() => { if (!abort.signal.aborted) { setState({ owner: read, page: null, error: 'ยังอ่านประวัติอนุมัติราคาก่อนส่งไม่ได้ กรุณาอ่านใหม่' }); setBusy(false) } })
    return () => { abort.abort(); active.current?.abort() }
  }, [read, subject])
  const current = state?.owner === read ? state : null, page = current?.page
  async function more() {
    const cursor = page?.nextCursor; if (!page || !cursor || lock.current) return
    lock.current = true; setBusy(true); const abort = new AbortController(); active.current = abort
    try {
      const result = await historyRead(abort.signal, signal => read(subject, { cursor }, signal)); if (abort.signal.aborted) return
      if (result.kind !== 'ok') throw new Error(); const next = parseCancelledBillDraftPrices(result.value, subject)
      if (seen.current.has(cursor) || next.nextCursor === cursor || next.items.some(item => page.items.some(old => old.actionRequestId === item.actionRequestId))) throw new Error()
      seen.current.add(cursor); setState({ owner: read, page: { ...next, items: [...page.items, ...next.items] }, error: '' })
    } catch { if (!abort.signal.aborted) setState(old => old?.owner === read ? { ...old, error: 'อ่านประวัติอนุมัติราคาเพิ่มเติมไม่ได้ คงผลเดิมไว้ กรุณาอ่านใหม่' } : old) }
    finally { if (active.current === abort) lock.current = false; if (!abort.signal.aborted) setBusy(false) }
  }
  return !current ? <p role="status">กำลังอ่านประวัติอนุมัติราคาก่อนส่ง</p> : <div aria-busy={busy}>{current.error && <p role="alert">{current.error}</p>}{page && <>{page.items.length === 0 ? <p>ไม่พบหลักฐานอนุมัติราคาก่อนส่งในข้อมูลสาขาที่อ่านได้</p> : <ol className="cancelled-draft-prices-list">{page.items.map(item => <li key={item.actionRequestId}><p>ผู้ทำรายการ {item.requesterEmployeeId} · ผู้อนุมัติ {item.approverEmployeeId} · เครื่อง {item.deviceId}</p><p>คำขอ {item.actionRequestId} · {item.committedAt}</p><p>รายการตะกร้าเดิม {item.draftLineId} · รหัสสินค้า {item.sellableItemId}</p><p>Master ที่บันทึก {amount(item.masterUnitPrice)} · ราคาเดิม {amount(item.previousUnitPrice)} · ราคาที่อนุมัติ {amount(item.effectiveUnitPrice)}</p>{item.previousActionRequestId && <p>แทนคำขอเดิม {item.previousActionRequestId}</p>}{item.reason !== null && <p className="cash-history-recorded-text">เหตุผลเดิม: {item.reason}</p>}</li>)}</ol>}{page.nextCursor && <button type="button" disabled={busy || !!current.error} onClick={() => { void more() }}>อ่านประวัติอนุมัติราคาเพิ่มเติม</button>}</>}</div>
}
export function CancelledBillDraftPrices({ read, subject }: { read: Read; subject: CancelledBillDetail }) {
  const [revision, setRevision] = useState(0)
  return <section aria-label="ประวัติอนุมัติราคาก่อนส่งของบิลยกเลิก"><h4>ราคาที่อนุมัติก่อนส่งออร์เดอร์</h4><p>อ่านอย่างเดียว แสดงการอนุมัติที่บันทึกไว้ ไม่ระบุว่าใช้ส่งออร์เดอร์แล้วหรือไม่ และไม่ใช่ราคาปัจจุบันหรือยอดคืนเงิน</p><button type="button" onClick={() => setRevision(v => v + 1)}>อ่านประวัติอนุมัติราคาใหม่</button><Evidence key={JSON.stringify([subject, revision])} read={read} subject={subject} /></section>
}

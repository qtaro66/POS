import { historyRead } from './historyRead.ts'
import { useEffect, useRef, useState } from 'react'
import type { createOrderingClient } from '../api/orderingClient.ts'
import type { CancelledBillDetail } from '../api/cancelledBillHistoryContracts.ts'
import type { DiscountState } from '../api/discountContracts.ts'
import { parseCancelledBillAdjustments, type AdjustmentSource, type CancelledAdjustmentPage } from '../api/cancelledBillAdjustmentContracts.ts'
const amount = (v: number) => v.toLocaleString('th-TH', { maximumFractionDigits: 20 })
function State({ label, value }: { label: string; value: DiscountState }) { return <p>{label}: {value.kind === null ? 'ไม่มีส่วนลด' : (value.kind === 'Percentage' ? 'เปอร์เซ็นต์ ' : 'จำนวนเงิน ') + amount(value.requestedValue!)} · ฐานที่บันทึก {amount(value.eligibleBase)} · ขอ {amount(value.requestedAmount)} · ใช้จริง {amount(value.appliedAmount)}</p> }
type Read = ReturnType<typeof createOrderingClient>['cancelledBillAdjustments']
function Source({ read, subject, source }: { read: Read; subject: CancelledBillDetail; source: AdjustmentSource }) {
  const [state, setState] = useState<{ owner: Read; page: CancelledAdjustmentPage | null; error: string } | null>(null), [busy, setBusy] = useState(true)
  const alive = useRef(true), lock = useRef(false), continuation = useRef<AbortController | null>(null), seen = useRef(new Set<string>())
  useEffect(() => {
    alive.current = true; const abort = new AbortController()
    void historyRead(abort.signal, signal => read(subject, { source }, signal)).then(result => { if (abort.signal.aborted) return; if (result.kind !== 'ok') throw new Error(); seen.current.clear(); lock.current = false; setState({ owner: read, page: parseCancelledBillAdjustments(result.value, subject, { source }), error: '' }); setBusy(false) }).catch(() => { if (!abort.signal.aborted) { setState({ owner: read, page: null, error: 'ยังอ่านหลักฐานส่วนลดหรือราคาไม่ได้ กรุณาอ่านใหม่' }); setBusy(false) } })
    return () => { alive.current = false; abort.abort(); continuation.current?.abort() }
  }, [read, subject, source])
  const current = state?.owner === read ? state : null, page = current?.page
  async function more() {
    const cursor = page?.nextCursor; if (!page || !cursor || lock.current) return
    lock.current = true; setBusy(true); const abort = new AbortController(); continuation.current = abort
    try {
      const result = await historyRead(abort.signal, signal => read(subject, { source, cursor }, signal)); if (!alive.current || abort.signal.aborted) return
      if (result.kind !== 'ok') throw new Error(); const next = parseCancelledBillAdjustments(result.value, subject, { source })
      if (seen.current.has(cursor) || next.nextCursor === cursor || next.items.some(item => page.items.some(old => old.actionRequestId === item.actionRequestId))) throw new Error()
      seen.current.add(cursor); setState({ owner: read, page: { ...next, items: [...page.items, ...next.items] }, error: '' })
    } catch { if (!abort.signal.aborted) setState(old => old?.owner === read ? { ...old, error: 'อ่านหลักฐานส่วนลดหรือราคาเพิ่มเติมไม่ได้ คงผลเดิมไว้ กรุณาอ่านใหม่' } : old) }
    finally { if (continuation.current === abort) lock.current = false; if (!abort.signal.aborted) setBusy(false) }
  }
  return !current ? <p role="status">กำลังอ่านหลักฐานส่วนลดหรือราคา</p> : <div aria-busy={busy}>{current.error && <p role="alert">{current.error}</p>}{page && <>{page.items.length === 0 ? <p>ไม่พบหลักฐานของแหล่งที่เลือกในข้อมูลสาขาที่อ่านได้</p> : <ol className="cancelled-adjustments-list">{page.items.map(item => <li key={item.actionRequestId}><p>ผู้ทำรายการ {item.requesterEmployeeId} · ผู้อนุมัติ {item.approverEmployeeId} · เครื่อง {item.deviceId}</p><p>คำขอ {item.actionRequestId} · {item.committedAt}</p>{item.discount && <><p>{item.discount.orderLineId === null ? 'ส่วนลดทั้งบิล' : 'ส่วนลดรายการ ' + item.discount.orderLineId}</p><State label="ก่อนเปลี่ยน" value={item.discount.before} /><State label="หลังเปลี่ยน" value={item.discount.after} /></>}{item.price && <><p>รหัสรายการ {item.price.orderLineId}</p><p>ราคาสินค้าจาก Master ที่บันทึก {amount(item.price.masterUnitPrice)} · ราคาเดิม {amount(item.price.previousUnitPrice)} · ราคาหลังเปลี่ยน {amount(item.price.effectiveUnitPrice)}</p>{item.price.reason !== null && <p className="cash-history-recorded-text">เหตุผลเดิม: {item.price.reason}</p>}<details><summary>ส่วนลดที่บันทึกตอนเปลี่ยนราคา</summary><State label="ส่วนลดรายการก่อน" value={item.price.beforeLineDiscount} /><State label="ส่วนลดรายการหลัง" value={item.price.afterLineDiscount} /><State label="ส่วนลดบิลก่อน" value={item.price.beforeBillDiscount} /><State label="ส่วนลดบิลหลัง" value={item.price.afterBillDiscount} /></details></>}</li>)}</ol>}{page.nextCursor && <button type="button" disabled={busy || !!current.error} onClick={() => { void more() }}>อ่านหลักฐานส่วนลดหรือราคาเพิ่มเติม</button>}</>}</div>
}
export function CancelledBillAdjustments({ read, subject }: { read: Read; subject: CancelledBillDetail }) {
  const [source, setSource] = useState<AdjustmentSource>('Discount'), [revision, setRevision] = useState(0)
  return <section aria-label="ประวัติส่วนลดและราคาของบิลยกเลิก"><h4>ส่วนลดและราคาที่บันทึก</h4><p>อ่านอย่างเดียว แยกแหล่งส่วนลดและราคาหลังส่งออร์เดอร์ ค่าที่แสดงเป็นหลักฐานตอนทำรายการ ไม่ใช่ยอดปัจจุบันหรือยอดคืนเงิน</p><button type="button" aria-pressed={source === 'Discount'} onClick={() => setSource('Discount')}>หลักฐานส่วนลด</button><button type="button" aria-pressed={source === 'PriceOverride'} onClick={() => setSource('PriceOverride')}>หลักฐานเปลี่ยนราคาหลังส่ง</button><button type="button" onClick={() => setRevision(v => v + 1)}>อ่านหลักฐานส่วนลดและราคาใหม่</button><Source key={JSON.stringify([subject, source, revision])} read={read} subject={subject} source={source} /></section>
}

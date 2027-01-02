import { appendHistoryRows } from './historyContinuation.ts'
import { historyRead } from './historyRead.ts'
import { useEffect, useRef, useState } from 'react'
import type { createOrderingClient } from '../api/orderingClient.ts'
import type { CashHistoryDetail } from '../api/cashHistoryContracts.ts'
import { HistoryAdjustmentRow } from './HistoryAdjustmentRow.tsx'
import type { InspectOrderLine } from './useHistoryNavigation.ts'
import { parseCashPriceHistory, type CashPriceSource, type CashPriceHistoryPage } from '../api/cashPriceHistoryContracts.ts'
type Read = ReturnType<typeof createOrderingClient>['cashPriceHistory']
function Source({ read, subject, source, onInspectOrderLine }: { onInspectOrderLine?: InspectOrderLine; read: Read; subject: CashHistoryDetail; source: CashPriceSource }) {
  const [state, setState] = useState<{ owner: Read; page: CashPriceHistoryPage | null; error: string } | null>(null), [busy, setBusy] = useState(true)
  const alive = useRef(true), lock = useRef(false), continuation = useRef<AbortController | null>(null), seen = useRef(new Set<string>())
  useEffect(() => {
    alive.current = true; const abort = new AbortController()
    void historyRead(abort.signal, signal => read(subject, { source }, signal)).then(result => { if (abort.signal.aborted) return; if (result.kind !== 'ok') throw new Error(); seen.current.clear(); lock.current = false; setState({ owner: read, page: parseCashPriceHistory(result.value, subject, { source }), error: '' }); setBusy(false) }).catch(() => { if (!abort.signal.aborted) { setState({ owner: read, page: null, error: 'ยังอ่านหลักฐานส่วนลดหรือราคาไม่ได้ กรุณาอ่านใหม่' }); setBusy(false) } })
    return () => { alive.current = false; abort.abort(); continuation.current?.abort() }
  }, [read, subject, source])
  const current = state?.owner === read ? state : null, page = current?.page
  async function more() {
    const cursor = page?.nextCursor; if (!page || !cursor || lock.current) return
    lock.current = true; setBusy(true); const abort = new AbortController(); continuation.current = abort
    try {
      const result = await historyRead(abort.signal, signal => read(subject, { source, cursor }, signal)); if (!alive.current || abort.signal.aborted) return
      if (result.kind !== 'ok') throw new Error(); const next = parseCashPriceHistory(result.value, subject, { source })
      const items = appendHistoryRows(page, next, seen.current, item => item.actionRequestId)
      seen.current.add(cursor); setState({ owner: read, page: { ...next, items }, error: '' })
    } catch { if (!abort.signal.aborted) setState(old => old?.owner === read ? { ...old, error: 'อ่านหลักฐานส่วนลดหรือราคาเพิ่มเติมไม่ได้ คงผลเดิมไว้ กรุณาอ่านใหม่' } : old) }
    finally { if (continuation.current === abort) lock.current = false; if (!abort.signal.aborted) setBusy(false) }
  }
  if (!current) return <p role="status">กำลังอ่านหลักฐานส่วนลดหรือราคา</p>
  return <div aria-busy={busy}>
    {current.error && <p role="alert">{current.error}</p>}
    {page && <>
      {page.items.length === 0
        ? <p>ไม่พบหลักฐานของแหล่งที่เลือกในข้อมูลสาขาที่อ่านได้</p>
        : <ol className="cash-price-history-list">
          {page.items.map(item =>
            <HistoryAdjustmentRow key={item.actionRequestId} item={item} onInspectOrderLine={onInspectOrderLine} />
          )}
        </ol>}
      {page.nextCursor && <button type="button" disabled={busy || !!current.error} onClick={() => { void more() }}>อ่านหลักฐานส่วนลดหรือราคาเพิ่มเติม</button>}
    </>}
  </div>
}
export function CashPriceHistory({ read, subject, onInspectOrderLine }: { onInspectOrderLine?: InspectOrderLine; read: Read; subject: CashHistoryDetail }) {
  const [source, setSource] = useState<CashPriceSource>('Discount'), [revision, setRevision] = useState(0)
  return <section aria-label="ประวัติส่วนลดและราคาของธุรกรรมเงินสด"><h4>ส่วนลดและราคาที่บันทึก</h4><p>อ่านอย่างเดียว แยกแหล่งส่วนลด ราคาหลังส่ง และการอนุมัติราคาก่อนส่ง แสดงประวัติของรอบโต๊ะเดิม รวมรายการที่อาจไม่ได้คิดเงิน โดยไม่อนุมานการใช้สิทธิ์ราคา ค่าที่แสดงเป็นหลักฐานตอนทำรายการ ไม่ใช่ยอดปัจจุบันหรือยอดคืนเงิน</p><button type="button" aria-pressed={source === 'Discount'} onClick={() => setSource('Discount')}>หลักฐานส่วนลด</button><button type="button" aria-pressed={source === 'PriceOverride'} onClick={() => setSource('PriceOverride')}>หลักฐานเปลี่ยนราคาหลังส่ง</button><button type="button" aria-pressed={source === 'DraftPrice'} onClick={() => setSource('DraftPrice')}>หลักฐานอนุมัติราคาก่อนส่ง</button><button type="button" onClick={() => setRevision(v => v + 1)}>อ่านหลักฐานส่วนลดและราคาใหม่</button>
    <Source key={JSON.stringify([subject, source, revision])} read={read} subject={subject} source={source} onInspectOrderLine={onInspectOrderLine} />
  </section>
}

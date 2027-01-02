import { useOrderReaderRevision } from './useHistoryNavigation.ts'
import { HistoryOrders } from './HistoryOrders.tsx'
import { appendHistoryRows } from './historyContinuation.ts'
import { historyRead } from './historyRead.ts'
import { CancelledBillPrintEvidence, type CancelledBillPrintPort } from './CancelledBillPrintEvidence.tsx'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { createOrderingClient } from '../api/orderingClient.ts'
import type { CancelledBillDetail } from '../api/cancelledBillHistoryContracts.ts'
import { parseCancelledBillOrderPage, parseCancelledBillOrderDetail, type CancelledBillOrderPage, type CancelledBillOrderDetail, type CancelledBillOrderQuery } from '../api/cancelledBillOrderContracts.ts'
type Port = Pick<ReturnType<typeof createOrderingClient>, 'cancelledBillOrders' | 'cancelledBillOrderDetail'> & Partial<CancelledBillPrintPort>
function Source({ port, subject, query }: { port: Port; subject: CancelledBillDetail; query: CancelledBillOrderQuery }) {
  const [owner, setOwner] = useState<Port | null>(null)
  const [page, setPage] = useState<CancelledBillOrderPage | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(true)
  const [detail, setDetail] = useState<CancelledBillOrderDetail | null>(null), [selected, setSelected] = useState<CancelledBillOrderPage['items'][number] | null>(null), [detailError, setDetailError] = useState('')
  const alive = useRef(true), lock = useRef(false), nextAbort = useRef<AbortController | null>(null), detailAbort = useRef<AbortController | null>(null), generation = useRef(0), seen = useRef(new Set<string>())
  useEffect(() => {
    alive.current = true; const abort = new AbortController()
    void historyRead(abort.signal, signal => port.cancelledBillOrders(subject, query, signal)).then(result => { if (abort.signal.aborted) return; if (result.kind !== 'ok') throw new Error(); setPage(parseCancelledBillOrderPage(result.value, subject, query)); setError(''); seen.current.clear(); lock.current = false; setDetail(null); setSelected(null); setOwner(port); setBusy(false) }).catch(() => { if (!abort.signal.aborted) { setPage(null); setDetail(null); setSelected(null); setError('ยังอ่านออร์เดอร์ของบิลยกเลิกไม่ได้ กรุณาอ่านใหม่'); setOwner(port); setBusy(false) } })
    return () => { alive.current = false; abort.abort(); nextAbort.current?.abort(); detailAbort.current?.abort() }
  }, [port, subject, query])
  async function more() {
    const cursor = page?.nextCursor; if (!page || !cursor || lock.current) return
    lock.current = true; setBusy(true); const abort = new AbortController(); nextAbort.current = abort
    try {
      const result = await historyRead(abort.signal, signal => port.cancelledBillOrders(subject, { ...query, cursor }, signal)); if (!alive.current || abort.signal.aborted) return
      if (result.kind !== 'ok') throw new Error(); const next = parseCancelledBillOrderPage(result.value, subject, query)
      const items = appendHistoryRows(page, next, seen.current, item => item.snapshotId)
      seen.current.add(cursor); setPage({ ...page, nextCursor: next.nextCursor, items })
    } catch { if (alive.current && !abort.signal.aborted) setError('อ่านออร์เดอร์เพิ่มเติมไม่ได้ คงผลเดิมไว้ กรุณาอ่านใหม่') }
    finally { if (nextAbort.current === abort) lock.current = false; if (alive.current && !abort.signal.aborted) setBusy(false) }
  }
  async function inspect(item: NonNullable<CancelledBillOrderPage>['items'][number]) {
    detailAbort.current?.abort(); const abort = new AbortController(); detailAbort.current = abort; const current = ++generation.current
    setSelected(item); setDetail(null); setDetailError('')
    try {
      const result = await historyRead(abort.signal, signal => port.cancelledBillOrderDetail(subject, item.snapshotId, signal)); if (!alive.current || abort.signal.aborted || current !== generation.current) return
      if (result.kind !== 'ok') throw new Error(); const value = parseCancelledBillOrderDetail(result.value, subject, item.snapshotId)
      if (JSON.stringify(value.snapshot) !== JSON.stringify(item)) throw new Error(); setDetail(value)
    } catch { if (alive.current && !abort.signal.aborted && current === generation.current) setDetailError('ยังอ่านรายละเอียดออร์เดอร์นี้ไม่ได้ กรุณาเลือกใหม่') }
  }
  function close() {
    generation.current++
    detailAbort.current?.abort()
    setSelected(null)
    setDetail(null)
    setDetailError('')
  }
  return owner !== port ? <p role="status">กำลังอ่านออร์เดอร์ที่บันทึก</p> : <div aria-busy={busy}>
    {busy && <p role="status">กำลังอ่านออร์เดอร์ที่บันทึก</p>}
    {!page && error && <p role="alert">{error}</p>}
    {page && (page.items.length === 0 ? <p>ไม่พบออร์เดอร์ที่มีสถานีผลิตในหลักฐานสาขาที่อ่านได้ ไม่ได้ยืนยันว่าไม่มีการส่งออร์เดอร์</p> :
      <HistoryOrders cancelled items={page.items} selected={selected} onSelect={inspect} onClose={close}
        hasMore={!!page.nextCursor} loading={busy} error={error} onMore={more}>
        {(item, focusHeading) => detailError ? <>
          <p role="alert">{detailError}</p>
          <button type="button" onClick={() => { focusHeading(); void inspect(item) }}>อ่านรายละเอียดออร์เดอร์นี้ใหม่</button>
        </> : !detail ? <p role="status">กำลังอ่านรายละเอียดออร์เดอร์</p> : <>
          <p>ชุด {detail.snapshot.orderBatchId} · โต๊ะตอนส่ง {detail.snapshot.tableId} · สถานีเดิม {detail.snapshot.productionStationId}</p><p>คำขอเดิม {detail.snapshot.submittedRequestId} · <time dateTime={detail.snapshot.submittedAt}>{detail.snapshot.submittedAt}</time></p><ol>{detail.lines.map(line => <li key={line.orderLineId}><strong className="cash-history-recorded-text">{line.displayName}</strong><p>จำนวนตอนส่ง {line.quantity} · ลำดับเดิม {line.lineSequence} · {line.fulfillmentType === 'DineIn' ? 'ทานที่ร้าน' : 'กลับบ้าน'}</p>{line.options.length > 0 && <ul>{line.options.map((option, index) => <li key={index} className="cash-history-recorded-text">{option.displayName} ×{option.quantityPerItem} ต่อหน่วย</li>)}</ul>}{line.comment !== null && <p className="cash-history-recorded-text">หมายเหตุเดิม: {line.comment}</p>}</li>)}</ol>{port.cancelledBillPrintEvidence && port.cancelledBillPrintAttempts && <CancelledBillPrintEvidence port={port as CancelledBillPrintPort} subject={subject} order={detail} />}
        </>}
      </HistoryOrders>)}
  </div>
}
function Filters({ port, subject }: { port: Port; subject: CancelledBillDetail }) {
  const source = useOrderReaderRevision(port.cancelledBillOrders, port.cancelledBillOrderDetail)
  const [revision, setRevision] = useState(0), [batch, setBatch] = useState(''), [line, setLine] = useState(''), [station, setStation] = useState('')
  const [query, setQuery] = useState<CancelledBillOrderQuery>({})
  const draft: CancelledBillOrderQuery = { ...(batch.trim() ? { orderBatchId: batch.trim() } : {}), ...(line.trim() ? { orderLineId: line.trim() } : {}), ...(station.trim() ? { productionStationId: station.trim() } : {}) }
  const dirty = (['orderBatchId', 'orderLineId', 'productionStationId'] as const).some(key => draft[key] !== query[key])
  function apply(event: FormEvent) { event.preventDefault(); setQuery(draft); setRevision(v => v + 1) }
  return <section aria-label="ออร์เดอร์ต้นฉบับของบิลยกเลิก"><h4>ออร์เดอร์ต้นฉบับที่บันทึกตอนส่ง</h4><p>อ่านอย่างเดียว เฉพาะออร์เดอร์ที่มีสถานีผลิต ตัวเลือกและหมายเหตุเป็นข้อมูลตอนส่ง จำนวนตอนส่งไม่ใช่จำนวนคงเหลือ และไม่ยืนยันว่าพิมพ์หรือผลิตสำเร็จ</p><form onSubmit={apply}><label>ชุดออร์เดอร์เดิมของบิลยกเลิก<input maxLength={256} value={batch} onChange={e => setBatch(e.target.value)} /></label><label>รหัสรายการเดิมของบิลยกเลิก<input maxLength={256} value={line} onChange={e => setLine(e.target.value)} /></label><label>สถานีผลิตเดิมของบิลยกเลิก<input maxLength={256} value={station} onChange={e => setStation(e.target.value)} /></label><button type="submit">ค้นหาออร์เดอร์บิลยกเลิก</button><button type="button" onClick={() => { setBatch(''); setLine(''); setStation(''); setQuery({}); setRevision(v => v + 1) }}>ล้างตัวกรองออร์เดอร์บิลยกเลิก</button><button type="button" onClick={() => setRevision(v => v + 1)}>อ่านออร์เดอร์เดิมใหม่</button></form>{dirty && <p role="status">ตัวกรองออร์เดอร์ยังไม่ถูกใช้ ผลลัพธ์ยังเป็นเงื่อนไขเดิม</p>}<p>เงื่อนไขออร์เดอร์ที่ใช้: ชุด {query.orderBatchId ?? 'ทั้งหมด'} · รายการ {query.orderLineId ?? 'ทั้งหมด'} · สถานี {query.productionStationId ?? 'ทั้งหมด'}</p><Source key={JSON.stringify([source, subject, query, revision])} port={port} subject={subject} query={query} /></section>
}

export function CancelledBillOrders(props: { port: Port; subject: CancelledBillDetail }) { return <Filters key={JSON.stringify(props.subject)} {...props} /> }

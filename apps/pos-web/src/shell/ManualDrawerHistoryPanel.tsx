import { useEffect, useRef, useState } from 'react'
import { systemRead } from './systemReadDeadline.ts'
import type { createOrderingClient } from '../api/orderingClient.ts'
import { parseManualDrawerHistory, type ManualDrawerHistoryItem, type ManualDrawerHistoryPage, type ManualDrawerHistoryQuery, type ManualDrawerHistoryStatus, type ManualDrawerPublicationFilter } from '../api/manualDrawerHistoryContracts.ts'
import { ManualDrawerAuditRequestDeliveryPanel, type ManualDrawerAuditRequestDeliveryPort } from './ManualDrawerAuditRequestDeliveryPanel.tsx'

export type ManualDrawerHistoryPort = Partial<Pick<ReturnType<typeof createOrderingClient>, 'manualDrawerHistory' | 'manualDrawerHistoryScope'>> & ManualDrawerAuditRequestDeliveryPort
const labels = { Pending: 'รอดำเนินการ', Dispatching: 'กำลังส่งคำสั่ง', Dispatched: 'ส่งคำสั่งแล้ว', Failed: 'ไม่ส่งคำสั่ง', Unknown: 'ไม่ทราบผลการส่ง' }
const clock = new Intl.DateTimeFormat('th-TH', { dateStyle: 'short', timeStyle: 'medium', timeZone: 'Asia/Bangkok' })
function Row({ item, port }: { item: ManualDrawerHistoryItem; port: ManualDrawerHistoryPort }) {
  const [expanded, setExpanded] = useState(false)
  return <li data-testid="manual-drawer-history-item">
    <p>{labels[item.status]} ({item.status}) · จำนวนครั้งที่เริ่มส่ง {item.attemptCount}</p>
    <p>คำขอ {item.receipt.requestId} · รอบร้าน {item.receipt.storeSessionId} · กะ {item.receipt.shiftId}</p>
    <p>บันทึกเมื่อ <time dateTime={item.receipt.queuedAt}>{clock.format(new Date(item.receipt.queuedAt))}</time></p>
    {item.status === 'Unknown' && <p>อาจส่งคำสั่งแล้ว จึงไม่ส่งซ้ำอัตโนมัติ</p>}
    {item.status === 'Dispatched' && <p>ส่งคำสั่งแล้ว ไม่ยืนยันว่าลิ้นชักเปิดจริง</p>}
    {item.auditDelivery ? <section aria-label="การส่งประวัติรายการนี้" data-testid="drawer-history-publication">
      <p>ประวัติรายการนี้รอยืนยัน {item.auditDelivery.pendingCount} · ยืนยันแล้ว {item.auditDelivery.deliveredCount} · อยู่ระหว่างส่ง {item.auditDelivery.leasedCount}</p>
      <p>ยืนยันประวัติล่าสุด: {item.auditDelivery.lastAcknowledgedAt === null ? 'ยังไม่มีบันทึก' :
        <time dateTime={item.auditDelivery.lastAcknowledgedAt}>{clock.format(new Date(item.auditDelivery.lastAcknowledgedAt))}</time>}</p>
      <p>การยืนยันประวัติไม่ใช่การยืนยันว่าลิ้นชักเปิดจริง</p>
    </section> : <p>ยังไม่มีข้อมูลการส่งประวัติในรายการนี้</p>}
    <button type="button" aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>ดูลำดับสถานะคำขอนี้</button>
    {expanded && <><ol aria-label="ลำดับสถานะคำขอ">{item.transitions.map(entry => <li key={entry.status}>{entry.status} · จำนวนครั้งที่เริ่มส่ง {entry.attemptCount} · <time dateTime={entry.occurredAt}>{clock.format(new Date(entry.occurredAt))}</time></li>)}</ol>
      <ManualDrawerAuditRequestDeliveryPanel port={port} receipt={item.receipt} /></>}
  </li>
}
function Panel({ port }: { port: ManualDrawerHistoryPort }) {
  const [request, setRequest] = useState<ManualDrawerHistoryQuery & { revision: number }>({ revision: 0 })
  const [page, setPage] = useState<ManualDrawerHistoryPage | null>(null)
  const [pending, setPending] = useState(true)
  const [failed, setFailed] = useState(false)
  const busy = useRef(false)
  const generation = useRef(0)
  const accumulated = useRef<ManualDrawerHistoryPage | null>(null)
  const supported = !!port.manualDrawerHistory && !!port.manualDrawerHistoryScope
  useEffect(() => {
    if (!supported) return
    let active = true
    const epoch = ++generation.current
    const abort = new AbortController()
    busy.current = true
    void (async () => {
      let next: ManualDrawerHistoryPage | null = null
      try {
        const query = { limit: 20, ...(request.cursor ? { cursor: request.cursor } : {}),
          ...(request.publication ? { publication: request.publication } : {}), ...(request.status ? { status: request.status } : {}) }
        const result = await systemRead(abort, () => port.manualDrawerHistory!(query, abort.signal))
        if (!active || generation.current !== epoch) return
        if (result.kind === 'ok') {
          next = parseManualDrawerHistory(result.value, port.manualDrawerHistoryScope!.branchId, query)
          const old = request.cursor ? accumulated.current : null
          if (old) {
            const ids = new Set(old.items.map(item => item.receipt.requestId))
            if (next.items.some(item => ids.has(item.receipt.requestId)) || next.nextCursor === request.cursor) throw new Error('Repeated history page.')
            next = { ...next, items: [...old.items, ...next.items] }
          }
        }
      } catch { next = null }
      if (!active || generation.current !== epoch) return
      accumulated.current = next
      setPage(next); setFailed(!next); setPending(false); busy.current = false
    })()
    return () => { active = false; abort.abort() }
  }, [port, request, supported])
  function read(cursor?: string) {
    if (busy.current) return
    generation.current++
    busy.current = true; setPending(true); setFailed(false)
    if (!cursor) { accumulated.current = null; setPage(null) }
    setRequest(old => ({ ...old, revision: old.revision + 1, cursor }))
  }
  function filter(criteria: Pick<ManualDrawerHistoryQuery, 'publication' | 'status'>) {
    generation.current++
    busy.current = true; setPending(true); setFailed(false)
    accumulated.current = null; setPage(null)
    setRequest(old => ({ ...old, ...criteria, revision: old.revision + 1, cursor: undefined }))
  }
  return <section aria-label="ประวัติคำขอลิ้นชักของเครื่องนี้" className="panel" aria-busy={supported && pending}>
    <h3>ประวัติคำขอลิ้นชักของเครื่องนี้</h3><p>แต่ละหน้าอาจอ่านคนละเวลา อ่านประวัติใหม่เพื่อเริ่มตรวจข้อมูลล่าสุด</p>
    <p>แสดงเฉพาะคำขอของพนักงานที่เข้าสู่ระบบบนเครื่องนี้ เป็นประวัติที่บันทึก ไม่ใช่ผลตรวจลิ้นชักจริง และไม่มีการส่งซ้ำอัตโนมัติ</p>
    <label>การส่งประวัติ<select aria-label="การส่งประวัติ" value={request.publication ?? ''} disabled={!supported}
      onChange={event => filter({ publication: event.target.value === '' ? undefined : event.target.value as ManualDrawerPublicationFilter })}>
      <option value="">ทั้งหมด</option><option value="Pending">รอยืนยัน</option><option value="Delivered">ยืนยันครบ</option>
    </select></label>
    <label>สถานะคำสั่งลิ้นชัก<select aria-label="สถานะคำสั่งลิ้นชัก" value={request.status ?? ''} disabled={!supported}
      onChange={event => filter({ status: event.target.value === '' ? undefined : event.target.value as ManualDrawerHistoryStatus })}>
      <option value="">ทั้งหมด</option>{Object.entries(labels).map(([status, label]) => <option key={status} value={status}>{label} ({status})</option>)}
    </select></label>
    <button type="button" disabled={!supported || !request.publication && !request.status}
      onClick={() => filter({ publication: undefined, status: undefined })}>ล้างตัวกรองประวัติ</button>
    <p>การส่งประวัติแยกจากสถานะคำสั่งที่บันทึก สถานะเหล่านี้ไม่ยืนยันว่าลิ้นชักเปิดจริง และไม่ใช่ยอดรวมทั้งสาขา</p>
    <button type="button" disabled={!supported || pending} onClick={() => read()}>อ่านประวัติคำขอลิ้นชักใหม่</button>
    {!supported ? <p role="status">บริการสาขารุ่นนี้ยังไม่รองรับประวัติคำขอลิ้นชัก</p> : failed ? <p role="alert">ยังอ่านประวัติคำขอลิ้นชักไม่ได้ กรุณาอ่านใหม่{request.status ? ' หรือกดล้างตัวกรองประวัติหากบริการสาขายังไม่รองรับตัวกรอง' : request.publication ? ' หรือเลือกทั้งหมดหากบริการสาขายังไม่รองรับตัวกรอง' : ''}</p> : <>
      {pending && <p role="status">กำลังอ่านประวัติคำขอลิ้นชัก</p>}
      {page && <><p>อ่านเมื่อ <time dateTime={page.asOf}>{clock.format(new Date(page.asOf))}</time></p>{page.items.length === 0 ? <p>{request.status ? 'ยังไม่มีรายการตามสถานะคำสั่งและตัวกรองที่เลือก' : request.publication === 'Pending' ? 'ยังไม่มีรายการรอยืนยันในตัวกรองนี้' : request.publication === 'Delivered' ? 'ยังไม่มีรายการยืนยันครบในตัวกรองนี้' : 'ยังไม่มีคำขอลิ้นชักของพนักงานบนเครื่องนี้'}</p> : <ul>{page.items.map(item => <Row key={item.receipt.drawerEventId} item={item} port={port} />)}</ul>}
        {page.nextCursor && <button type="button" disabled={pending} onClick={() => read(page.nextCursor!)}>อ่านคำขอลิ้นชักเพิ่มเติม</button>}</>}
    </>}
  </section>
}
export function ManualDrawerHistoryPanel({ port }: { port: ManualDrawerHistoryPort }) {
  const [owner, setOwner] = useState({ port, revision: 0 })
  if (owner.port !== port) setOwner({ port, revision: owner.revision + 1 })
  return <Panel key={JSON.stringify([port.manualDrawerHistoryScope, owner.revision])} port={port} />
}

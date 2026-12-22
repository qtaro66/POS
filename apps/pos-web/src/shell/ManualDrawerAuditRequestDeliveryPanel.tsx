import { useEffect, useState } from 'react'
import { systemRead } from './systemReadDeadline.ts'
import type { createOrderingClient } from '../api/orderingClient.ts'
import type { ManualDrawerHistoryReceipt } from '../api/manualDrawerHistoryContracts.ts'
import { parseManualDrawerAuditRequestDelivery, type ManualDrawerAuditRequestDelivery } from '../api/manualDrawerAuditRequestDeliveryContracts.ts'

export type ManualDrawerAuditRequestDeliveryPort = Partial<Pick<ReturnType<typeof createOrderingClient>, 'manualDrawerAuditRequestDelivery' | 'manualDrawerAuditDeliveryScope'>>
const clock = new Intl.DateTimeFormat('th-TH', { dateStyle: 'short', timeStyle: 'medium', timeZone: 'Asia/Bangkok' })
const deliveryLabels = { Pending: 'ยังไม่ยืนยันจากส่วนกลาง', Leased: 'อยู่ระหว่างส่งประวัติ', Delivered: 'ส่วนกลางยืนยันบันทึกแล้ว' }
const failureLabels = { TransportUnavailable: 'ยังติดต่อบริการส่งประวัติไม่ได้', CentralRejected: 'ส่วนกลางยังไม่รับรายการนี้', AcknowledgmentUnavailable: 'ยังยืนยันคำตอบรับจากส่วนกลางไม่ได้' }
function Panel({ port, receipt }: { port: ManualDrawerAuditRequestDeliveryPort; receipt: ManualDrawerHistoryReceipt }) {
  const [revision, setRevision] = useState(0)
  const [state, setState] = useState<{ revision: number; value: ManualDrawerAuditRequestDelivery | null } | null>(null)
  const supported = !!port.manualDrawerAuditRequestDelivery && !!port.manualDrawerAuditDeliveryScope
  useEffect(() => {
    if (!supported) return
    let active = true
    const abort = new AbortController()
    void (async () => {
      let value: ManualDrawerAuditRequestDelivery | null = null
      try {
        const result = await systemRead(abort, () => port.manualDrawerAuditRequestDelivery!(receipt.requestId, abort.signal))
        if (!active) return
        if (result.kind === 'ok') value = parseManualDrawerAuditRequestDelivery(result.value, port.manualDrawerAuditDeliveryScope!.branchId, receipt.requestId, receipt)
      } catch { /* Private transport details are not display evidence. */ }
      if (active) setState({ revision, value })
    })()
    return () => { active = false; abort.abort() }
  }, [port, receipt, revision, supported])
  const current = state?.revision === revision ? state : null
  const value = current?.value
  return <section aria-label="การส่งประวัติคำขอนี้ไปส่วนกลาง" aria-busy={supported && !current}>
    <h4>การส่งประวัติคำขอนี้ไปส่วนกลาง</h4>
    <p>เป็นสำเนาประวัติ ไม่ใช่คำสั่งเปิดลิ้นชัก การยืนยันจากส่วนกลางไม่ยืนยันว่าลิ้นชักเปิดจริง และไม่ทำให้ส่งคำสั่งอุปกรณ์ซ้ำ</p>
    <button type="button" disabled={!supported} onClick={() => setRevision(v => v + 1)}>อ่านการส่งประวัติคำขอนี้ใหม่</button>
    {!supported ? <p role="status">บริการสาขารุ่นนี้ยังไม่รองรับรายละเอียดการส่งประวัติรายคำขอ</p> : !current ? <p role="status">กำลังอ่านการส่งประวัติคำขอนี้</p> : !value ? <p role="alert">ยังอ่านการส่งประวัติคำขอนี้ไม่ได้ กรุณาอ่านใหม่</p> : <>
      <p>อ่านเมื่อ <time dateTime={value.asOf}>{clock.format(new Date(value.asOf))}</time></p>
      <p>สถานะคำสั่งที่บันทึก: {value.eventStatus} · จำนวนครั้งที่เริ่มส่งคำสั่งอุปกรณ์ {value.eventAttemptCount}</p>
      {value.eventStatus === 'Unknown' && <p>ผลคำสั่งอุปกรณ์ยังไม่ทราบ แม้ส่วนกลางรับประวัติแล้วก็ไม่ส่งคำสั่งอุปกรณ์ซ้ำอัตโนมัติ</p>}
      <ol aria-label="รายการส่งประวัติรายสถานะ">{value.items.map(item => <li key={item.auditId}>
        <p>{item.eventStatus} · {deliveryLabels[item.deliveryStatus]} · จำนวนครั้งที่เริ่มส่งประวัติ {item.publicationAttemptCount}</p>
        <p>บันทึกสถานะเมื่อ <time dateTime={item.occurredAt}>{clock.format(new Date(item.occurredAt))}</time></p>
        {item.deliveryStatus !== 'Delivered' && <p>กำหนดให้เริ่มตรวจส่งได้ตั้งแต่ <time dateTime={item.availableAt}>{clock.format(new Date(item.availableAt))}</time> ไม่ใช่เวลารับประกันว่าจะเชื่อมต่อได้</p>}
        <p>ผลส่งประวัติล่าสุด: {item.lastFailure === null ? 'ไม่มีบันทึกข้อขัดข้อง' : failureLabels[item.lastFailure]}</p>
        <p>ส่วนกลางยืนยันเมื่อ: {item.acknowledgedAt === null ? 'ยังไม่มีบันทึก' : <time dateTime={item.acknowledgedAt}>{clock.format(new Date(item.acknowledgedAt))}</time>}</p>
      </li>)}</ol>
    </>}
  </section>
}
export function ManualDrawerAuditRequestDeliveryPanel({ port, receipt }: { port: ManualDrawerAuditRequestDeliveryPort; receipt: ManualDrawerHistoryReceipt }) {
  const [owner, setOwner] = useState({ port, revision: 0 })
  if (owner.port !== port) setOwner({ port, revision: owner.revision + 1 })
  return <Panel key={JSON.stringify([port.manualDrawerAuditDeliveryScope, receipt, owner.revision])} port={port} receipt={receipt} />
}

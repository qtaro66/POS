import { useEffect, useState } from 'react'
import { systemRead } from './systemReadDeadline.ts'
import type { createOrderingClient } from '../api/orderingClient.ts'
import { parseManualDrawerAuditDelivery, type ManualDrawerAuditDelivery } from '../api/manualDrawerAuditDeliveryContracts.ts'

export type ManualDrawerAuditDeliveryPort = Partial<Pick<ReturnType<typeof createOrderingClient>, 'manualDrawerAuditDelivery' | 'manualDrawerAuditDeliveryScope'>>
const clock = new Intl.DateTimeFormat('th-TH', { dateStyle: 'short', timeStyle: 'medium', timeZone: 'Asia/Bangkok' })
function Panel({ port }: { port: ManualDrawerAuditDeliveryPort }) {
  const [revision, setRevision] = useState(0)
  const [state, setState] = useState<{ revision: number; value: ManualDrawerAuditDelivery | null } | null>(null)
  const supported = !!port.manualDrawerAuditDelivery && !!port.manualDrawerAuditDeliveryScope
  useEffect(() => {
    if (!supported) return
    let active = true
    const abort = new AbortController()
    void (async () => {
      let value: ManualDrawerAuditDelivery | null = null
      try {
        const result = await systemRead(abort, () => port.manualDrawerAuditDelivery!(abort.signal))
        if (!active) return
        if (result.kind === 'ok') value = parseManualDrawerAuditDelivery(result.value, port.manualDrawerAuditDeliveryScope!.branchId)
      } catch { /* Unavailable evidence stays unavailable. */ }
      if (active) setState({ revision, value })
    })()
    return () => { active = false; abort.abort() }
  }, [port, revision, supported])
  const current = state?.revision === revision ? state : null
  const value = current?.value
  return <section aria-label="การส่งประวัติลิ้นชักไปส่วนกลาง" className="panel" aria-busy={supported && !current}>
    <h3>การส่งประวัติลิ้นชักไปส่วนกลาง</h3>
    <p>เฉพาะประวัติคำขอของพนักงานบนเครื่องนี้ นับรายการเปลี่ยนสถานะ จึงอาจมากกว่าจำนวนคำขอเปิดลิ้นชัก</p>
    <p>เป็นการส่งสำเนาประวัติ ไม่ใช่คำสั่งเปิดลิ้นชัก และไม่ยืนยันว่าอุปกรณ์เปิดจริง</p>
    <button type="button" disabled={!supported} onClick={() => setRevision(v => v + 1)}>อ่านสถานะส่งประวัติลิ้นชักใหม่</button>
    {!supported ? <p role="status">บริการสาขารุ่นนี้ยังไม่รองรับสถานะส่งประวัติลิ้นชัก</p> : !current ? <p role="status">กำลังอ่านสถานะส่งประวัติลิ้นชัก</p> : !value ? <p role="alert">ยังอ่านสถานะส่งประวัติลิ้นชักไม่ได้ กรุณาอ่านใหม่</p> : <>
      <p>อ่านเมื่อ <time dateTime={value.asOf}>{clock.format(new Date(value.asOf))}</time></p>
      <p>ยังไม่ยืนยันจากส่วนกลาง: {value.pendingCount} · อยู่ระหว่างส่ง (รวมในยอดยังไม่ยืนยัน): {value.leasedCount}</p>
      <p>ส่วนกลางยืนยันบันทึกแล้ว: {value.deliveredCount}</p>
      <p>ยืนยันล่าสุด: {value.lastDeliveredAt === null ? 'ยังไม่มีบันทึก' : <time dateTime={value.lastDeliveredAt}>{clock.format(new Date(value.lastDeliveredAt))}</time>}</p>
    </>}
  </section>
}
export function ManualDrawerAuditDeliveryPanel({ port }: { port: ManualDrawerAuditDeliveryPort }) {
  const [owner, setOwner] = useState({ port, revision: 0 })
  if (owner.port !== port) setOwner({ port, revision: owner.revision + 1 })
  return <Panel key={JSON.stringify([port.manualDrawerAuditDeliveryScope, owner.revision])} port={port} />
}

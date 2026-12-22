import { useEffect, useState } from 'react'
import { systemRead } from './systemReadDeadline.ts'
import type { createOrderingClient } from '../api/orderingClient.ts'
import { parseManualDrawerReadiness, type ManualDrawerBlocker, type ManualDrawerReadiness } from '../api/manualDrawerReadinessContracts.ts'

export type ManualDrawerReadinessPort = Partial<Pick<ReturnType<typeof createOrderingClient>, 'manualDrawerReadiness' | 'manualDrawerReadinessScope'>>
const labels: Record<ManualDrawerBlocker, string> = {
  StoreNotOpen: 'ร้านยังไม่เปิด', ShiftNotOpen: 'กะยังไม่เปิด', CashierPrinterMissing: 'ยังไม่มีเครื่องพิมพ์แคชเชียร์ที่เปิดใช้',
  PrinterUnsupported: 'รูปแบบเครื่องพิมพ์แคชเชียร์ยังไม่รองรับคำสั่งลิ้นชัก', DrawerUnsupported: 'ไม่ได้ตั้งค่าให้รองรับลิ้นชัก', PulseInvalid: 'รูปแบบ pulse ลิ้นชักที่ตั้งไว้ไม่ถูกต้อง',
}
const clock = new Intl.DateTimeFormat('th-TH', { dateStyle: 'short', timeStyle: 'medium', timeZone: 'Asia/Bangkok' })
function Panel({ port }: { port: ManualDrawerReadinessPort }) {
  const [revision, setRevision] = useState(0)
  const [state, setState] = useState<{ revision: number; value: ManualDrawerReadiness | null } | null>(null)
  const supported = !!port.manualDrawerReadiness && !!port.manualDrawerReadinessScope
  useEffect(() => {
    if (!supported) return
    let active = true
    const abort = new AbortController()
    void (async () => {
      try {
        const result = await systemRead(abort, () => port.manualDrawerReadiness!(abort.signal))
        if (!active) return
        let value: ManualDrawerReadiness | null = null
        try { if (result.kind === 'ok') value = parseManualDrawerReadiness(result.value, port.manualDrawerReadinessScope!.branchId) } catch { /* Invalid evidence stays unavailable. */ }
        setState({ revision, value })
      } catch { if (active) setState({ revision, value: null }) }
    })()
    return () => { active = false; abort.abort() }
  }, [port, revision, supported])
  const current = state?.revision === revision ? state : null
  const value = current?.value
  return <section aria-label="ความพร้อมลิ้นชักเงิน" className="panel" aria-busy={supported && !current}>
    <h3>ความพร้อมลิ้นชักเงิน</h3>
    <p>อ่านเงื่อนไขร้าน กะ และค่าที่ตั้งไว้เท่านั้น ไม่ตรวจอุปกรณ์ ไม่ส่ง pulse และไม่เปิดลิ้นชัก</p>
    <button type="button" disabled={!supported} onClick={() => setRevision(v => v + 1)}>อ่านความพร้อมลิ้นชักใหม่</button>
    {!supported ? <p role="status">ยังไม่เชื่อมต่อข้อมูลความพร้อมลิ้นชักจากบริการสาขารุ่นนี้</p> : !current ? <p role="status">กำลังอ่านความพร้อมลิ้นชัก</p> : !value ? <p role="alert">ยังอ่านความพร้อมลิ้นชักไม่ได้ กรุณาอ่านใหม่</p> : <>
      <p>อ่านเมื่อ <time dateTime={value.asOf}>{clock.format(new Date(value.asOf))}</time> · เป็นข้อมูลที่บันทึก ไม่ใช่ผลตรวจอุปกรณ์</p>
      <p>ร้าน: {value.storeOpen ? 'เปิด' : 'ไม่เปิด'} · กะ: {value.shiftOpen ? 'เปิด' : 'ไม่เปิด'}</p>
      <p>รอบร้าน {value.storeSessionId ?? 'ไม่มีข้อมูล'} · กะ {value.shiftId ?? 'ไม่มีข้อมูล'}</p>
      <p>เครื่องพิมพ์แคชเชียร์ที่ตั้งไว้: {value.cashierPrinterId ?? 'ไม่มีข้อมูล'}</p>
      <p>รองรับลิ้นชักตามค่า: {value.drawerSupported ? 'ตั้งค่าให้รองรับ' : 'ไม่ได้ตั้งค่าให้รองรับ'} · รูปแบบ pulse: {value.pulseConfigured ? 'ถูกต้องตามข้อมูล' : 'ยังไม่พร้อมตามข้อมูล'}</p>
      {value.configurationReady ? <p>เงื่อนไขจากข้อมูลที่บันทึกครบ แต่ยังไม่เปิดใช้คำสั่ง</p> : <ul aria-label="เงื่อนไขที่ยังไม่ครบ">{value.blockers.map(blocker => <li key={blocker}>{labels[blocker]}</li>)}</ul>}
    </>}
    <p>สถานะอุปกรณ์จริง: Unknown — ยังไม่ได้ตรวจลิ้นชักจริง</p>
    <button type="button" disabled aria-describedby="manual-drawer-command-disabled">🔒 เปิดลิ้นชักด้วยตนเอง</button>
    <p id="manual-drawer-command-disabled">ยังไม่เปิดใช้คำสั่งเปิดลิ้นชักด้วยตนเอง จึงยังไม่รับ PIN และไม่ส่งคำสั่งอุปกรณ์</p>
  </section>
}
export function ManualDrawerReadinessPanel({ port }: { port: ManualDrawerReadinessPort }) {
  const [owner, setOwner] = useState({ port, revision: 0 })
  if (owner.port !== port) setOwner({ port, revision: owner.revision + 1 })
  return <Panel key={JSON.stringify([port.manualDrawerReadinessScope, owner.revision])} port={port} />
}

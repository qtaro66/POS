import type { OrderingReadClient } from '../ordering/readController.ts'
import { currentOperator } from './currentOperator.ts'

export function CurrentOperator({ client, preview, compact = false }: {
  client: OrderingReadClient; preview: boolean; compact?: boolean
}) {
  const value = currentOperator(client, preview)
  const identity = value.kind === 'Known' ? <><span>พนักงานปัจจุบัน</span> <strong>{value.employeeId}</strong></>
    : value.kind === 'Preview' ? 'โหมดตัวอย่าง · ไม่มีพนักงานล็อกอิน' : 'ยังไม่ทราบพนักงานปัจจุบัน'
  if (compact) return <p className="current-operator" aria-label="พนักงานบนแถบหลัก">{identity}</p>
  return <section aria-label="พนักงานปัจจุบัน"><h3>ผู้ใช้งานหน้าจอ</h3><p>{identity}</p>
    {value.kind === 'Known' && <p>สาขาที่ล็อกอิน <strong>{value.branchId}</strong></p>}
    <p>การรับช่วงชำระเงินใช้ขั้นตอนเดิมที่โต๊ะ</p>
  </section>
}

import { useEffect, useState } from 'react'
import type { OrderingReadClient } from '../ordering/readController.ts'
import { isUtcTimestamp } from '../api/printAttentionContracts.ts'
import { systemRead } from './systemReadDeadline.ts'
const clock = new Intl.DateTimeFormat('th-TH', { dateStyle: 'short', timeStyle: 'medium', timeZone: 'Asia/Bangkok' })

export function BranchReadinessPanel({ read, observation: refreshObservation }: { read: OrderingReadClient['branchReadiness']; observation?: unknown }) {
  const [attempt, setAttempt] = useState(0)
  const [observation, setObservation] = useState<{ source: typeof read; refreshObservation: unknown; attempt: number; value: { checkedAt: string; orderingDatabaseReady: boolean } | null }>()
  const reading = observation && observation.source === read && observation.refreshObservation === refreshObservation && observation.attempt === attempt ? observation.value : undefined
  useEffect(() => {
    if (!read) return
    const controller = new AbortController()
    let active = true
    void (async () => {
      try {
        const result = await systemRead(controller, () => read(controller.signal))
        if (!active || controller.signal.aborted) return
        const value = result.kind === 'ok' && result.value && typeof result.value === 'object' && !Array.isArray(result.value) && isUtcTimestamp(result.value.checkedAt) && typeof result.value.orderingDatabaseReady === 'boolean'
          ? Object.freeze({ checkedAt: result.value.checkedAt, orderingDatabaseReady: result.value.orderingDatabaseReady }) : null
        setObservation({ source: read, refreshObservation, attempt, value })
      } catch {
        if (active) setObservation({ source: read, refreshObservation, attempt, value: null })
      }
    })()
    return () => { active = false; controller.abort() }
  }, [read, attempt, refreshObservation])

  return <section aria-label="Branch Service / Database">
    <h3>Branch Service / Database</h3>
    <button className="refresh-button" disabled={!read || reading === undefined} onClick={() => {
      setObservation(undefined)
      setAttempt(attempt + 1)
    }}>ตรวจสอบ Branch ใหม่</button>
    <div role="status">{!read ? 'ยังไม่เชื่อมต่อ' : reading === undefined ? 'กำลังตรวจสอบ' : reading === null ? 'อ่านสถานะไม่ได้' :
      <dl className="system-readings">
        <div><dt>Branch Service</dt><dd>ตอบกลับการตรวจสอบ</dd></div>
        <div><dt>Branch Database (Ordering)</dt><dd>{reading.orderingDatabaseReady ? 'พร้อมอ่านโครงสร้างข้อมูล' : 'ตรวจความพร้อมไม่ผ่าน'}</dd></div>
        <div><dt>เวลาตรวจล่าสุด</dt><dd><time dateTime={reading.checkedAt}>{clock.format(new Date(reading.checkedAt))}</time></dd></div>
      </dl>}</div>
  </section>
}

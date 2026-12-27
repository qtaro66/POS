import { historyRead } from './historyRead.ts'
import { useEffect, useRef, useState } from 'react'
import type { createOrderingClient } from '../api/orderingClient.ts'
import type { CancelledBillDetail } from '../api/cancelledBillHistoryContracts.ts'
import type { CancelledBillOrderDetail } from '../api/cancelledBillOrderContracts.ts'
import { parseCancelledBillPrintEvidence, parseCancelledBillPrintAttempts, type CancelledBillPrintEvidence as Evidence, type CancelledBillPrintAttempts } from '../api/cancelledBillPrintContracts.ts'
import type { CashHistoryPrintJob } from '../api/cashHistoryPrintContracts.ts'
export type CancelledBillPrintPort = Pick<ReturnType<typeof createOrderingClient>, 'cancelledBillPrintEvidence' | 'cancelledBillPrintAttempts'>
const statuses: Record<string, string> = { PrintQueued: 'รอส่งงานพิมพ์', Dispatching: 'กำลังส่ง', PrintDispatched: 'บันทึกว่าส่งแล้ว', Failed: 'ส่งไม่สำเร็จ', Unknown: 'ไม่ทราบผล (Unknown)', Completed: 'งานบันทึกว่าเสร็จ', Connecting: 'กำลังเชื่อมต่อ' }
function Attempts({ port, subject, order, job }: { port: CancelledBillPrintPort; subject: CancelledBillDetail; order: CancelledBillOrderDetail; job: CashHistoryPrintJob }) {
  const [page, setPage] = useState<CancelledBillPrintAttempts | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(true)
  const alive = useRef(true), lock = useRef(false), continuation = useRef<AbortController | null>(null), cursors = useRef(new Set<string>())
  useEffect(() => {
    alive.current = true; const abort = new AbortController()
    void historyRead(abort.signal, signal => port.cancelledBillPrintAttempts(subject, order, job, {}, signal)).then(result => { if (abort.signal.aborted) return; if (result.kind !== 'ok') throw new Error(); setPage(parseCancelledBillPrintAttempts(result.value, subject, order, job, {})); setBusy(false) }).catch(() => { if (!abort.signal.aborted) { setError('ยังอ่านประวัติการส่งงานนี้ไม่ได้ กรุณาอ่านหลักฐานใหม่'); setBusy(false) } })
    return () => { alive.current = false; abort.abort(); continuation.current?.abort() }
  }, [port, subject, order, job])
  async function more() {
    const cursor = page?.nextCursor; if (!page || !cursor || lock.current) return
    lock.current = true; setBusy(true); const abort = new AbortController(); continuation.current = abort
    try {
      const result = await historyRead(abort.signal, signal => port.cancelledBillPrintAttempts(subject, order, job, { cursor }, signal)); if (!alive.current || abort.signal.aborted) return
      if (result.kind !== 'ok') throw new Error(); const next = parseCancelledBillPrintAttempts(result.value, subject, order, job, {})
      if (cursors.current.has(cursor) || next.nextCursor === cursor || next.items.some(item => page.items.some(old => old.printAttemptId === item.printAttemptId || old.attemptNumber === item.attemptNumber))) throw new Error()
      cursors.current.add(cursor); setPage({ ...next, items: [...page.items, ...next.items] })
    } catch { if (alive.current && !abort.signal.aborted) setError('อ่านประวัติการส่งเพิ่มเติมไม่ได้ คงผลเดิมไว้ กรุณาอ่านหลักฐานใหม่') }
    finally { if (continuation.current === abort) lock.current = false; if (alive.current && !abort.signal.aborted) setBusy(false) }
  }
  return <section aria-label="ประวัติการส่งงานพิมพ์บิลยกเลิก" aria-busy={busy}>{busy && <p role="status">กำลังอ่านประวัติการส่งงาน</p>}{error && <p role="alert">{error}</p>}{page && <><p>สถานะงานที่อ่านพร้อมประวัติ: {statuses[page.job.status]} · จำนวนครั้งที่บันทึก {page.job.attemptCount} · อ่านเมื่อ {page.asOf}</p>{page.items.length === 0 ? <p>ไม่พบประวัติการส่งงานในข้อมูลที่อ่านได้</p> : <ol className="cancelled-print-attempts">{page.items.map(item => <li key={item.printAttemptId}><p>ครั้งที่ {item.attemptNumber} · {statuses[item.status]}</p><p>เริ่ม {item.startedAt} · เริ่มส่งไบต์ {item.firstByteAt ?? 'ไม่มีบันทึก'} · สิ้นสุด {item.finishedAt ?? 'ไม่มีบันทึก'}</p><p>สิทธิ์ retry ก่อนส่งที่บันทึก: {item.automaticRetryAllowed ? 'อนุญาต' : 'ไม่อนุญาต'} · การอ่านนี้ไม่สั่ง retry</p></li>)}</ol>}{page.nextCursor && <button type="button" disabled={busy || !!error} onClick={() => { void more() }}>อ่านประวัติการส่งเพิ่มเติม</button>}</>}</section>
}
function Source({ port, subject, order }: { port: CancelledBillPrintPort; subject: CancelledBillDetail; order: CancelledBillOrderDetail }) {
  const [state, setState] = useState<{ owner: CancelledBillPrintPort; evidence: Evidence | null } | null>(null)
  useEffect(() => {
    const abort = new AbortController()
    void historyRead(abort.signal, signal => port.cancelledBillPrintEvidence(subject, order, signal)).then(result => { if (abort.signal.aborted) return; if (result.kind !== 'ok') throw new Error(); setState({ owner: port, evidence: parseCancelledBillPrintEvidence(result.value, subject, order) }) }).catch(() => { if (!abort.signal.aborted) setState({ owner: port, evidence: null }) })
    return () => abort.abort()
  }, [port, subject, order])
  const current = state?.owner === port ? state : null, job = current?.evidence?.job
  return !current ? <p role="status">กำลังอ่านหลักฐานงานพิมพ์เดิม</p> : !current.evidence ? <p role="alert">ยังอ่านหลักฐานงานพิมพ์ของบิลยกเลิกไม่ได้ กรุณาอ่านใหม่</p> : !job ? <p>ไม่พบงานพิมพ์ต้นฉบับในหลักฐานที่อ่านได้ ไม่ได้ยืนยันว่าไม่เคยส่งหรือพิมพ์สำเร็จ</p> : <><p>งานต้นฉบับ {job.printJobId} · สถานีเดิม {job.productionStationId}</p><p>สถานะงานที่อ่าน: {statuses[job.status]} · จำนวนครั้งที่บันทึก {job.attemptCount} · อ่านเมื่อ {current.evidence.asOf}</p><Attempts key={JSON.stringify([job, current.evidence.asOf])} port={port} subject={subject} order={order} job={job} /></>
}
export function CancelledBillPrintEvidence({ port, subject, order }: { port: CancelledBillPrintPort; subject: CancelledBillDetail; order: CancelledBillOrderDetail }) {
  const [revision, setRevision] = useState(0)
  return <section aria-label="หลักฐานงานพิมพ์บิลยกเลิก"><h5>งานพิมพ์ต้นฉบับและประวัติการส่งที่บันทึก</h5><p>อ่านอย่างเดียว ไม่สั่งพิมพ์ พิมพ์ซ้ำ หรือ retry สถานะที่บันทึกไม่ยืนยันว่ากระดาษออกจริง และ Unknown ไม่ใช่หลักฐานว่าส่งไม่สำเร็จ</p><button type="button" onClick={() => setRevision(v => v + 1)}>อ่านหลักฐานงานพิมพ์เดิมใหม่</button><Source key={JSON.stringify([subject, order, revision])} port={port} subject={subject} order={order} /></section>
}

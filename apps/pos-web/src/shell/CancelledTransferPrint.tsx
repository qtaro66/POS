import { historyRead } from './historyRead.ts'
import { appendRecordedNoticeRows } from '../api/recordedNoticePagination.ts'
import { CancelledTransferCopies } from './CancelledTransferCopies.tsx'
import { useEffect, useRef, useState } from 'react'
import type { createOrderingClient } from '../api/orderingClient.ts'
import type { CancelledBillDetail } from '../api/cancelledBillHistoryContracts.ts'
import type { CancelledTransferItem } from '../api/cancelledBillTransferContracts.ts'
import { parseCancelledTransferPrint, parseCancelledTransferPrintAttempts, type CancelledTransferPrintEvidence, type CancelledTransferPrintAttempts } from '../api/cancelledTransferPrintContracts.ts'

type Client = ReturnType<typeof createOrderingClient>
type Props = { subject: CancelledBillDetail; transfer: CancelledTransferItem; read: Client['cancelledTransferPrint']; attempts: Client['cancelledTransferPrintAttempts']; copies?: Client['cancelledTransferCopies']; copyAttempts?: Client['cancelledTransferCopyAttempts'] }
const labels = { PrintQueued: 'รอส่งพิมพ์', Connecting: 'กำลังเชื่อมต่อ', Dispatching: 'เริ่มส่งแล้ว', PrintDispatched: 'ส่งงานแล้ว ยังไม่ยืนยันใบพิมพ์', Failed: 'ส่งไม่สำเร็จ', Unknown: 'ไม่ทราบผล ห้ามส่งซ้ำเอง', Completed: 'งานเสร็จตามสถานะที่บันทึก' }
function Attempts({ subject, transfer, read, proof, job }: { subject: CancelledBillDetail; transfer: CancelledTransferItem; read: Props['attempts']; proof: CancelledTransferPrintEvidence; job: string }) {
  const [state, setState] = useState<{ owner: typeof read; page: CancelledTransferPrintAttempts | null; error: boolean } | null>(null), [busy, setBusy] = useState(true)
  const alive = useRef(true), pending = useRef<AbortController | null>(null), lock = useRef(false), seen = useRef(new Set<string>())
  useEffect(() => {
    alive.current = true; const abort = new AbortController()
    void historyRead(abort.signal, signal => read(subject, transfer, proof, job, {}, signal)).then(result => { if (abort.signal.aborted) return; if (result.kind !== 'ok') throw new Error(); seen.current.clear(); lock.current = false; setState({ owner: read, page: parseCancelledTransferPrintAttempts(result.value, subject, transfer, proof, job), error: false }); setBusy(false) }).catch(() => { if (!abort.signal.aborted) { setState({ owner: read, page: null, error: true }); setBusy(false) } })
    return () => { alive.current = false; abort.abort(); pending.current?.abort() }
  }, [subject, transfer, proof, job, read])
  const current = state?.owner === read ? state : null, page = current?.page
  async function more() {
    const cursor = page?.history.nextCursor; if (!page || !cursor || lock.current) return
    lock.current = true; setBusy(true); const abort = new AbortController(); pending.current = abort
    try {
      const result = await historyRead(abort.signal, signal => read(subject, transfer, proof, job, { cursor }, signal)); if (!alive.current || abort.signal.aborted) return
      if (result.kind !== 'ok') throw new Error(); const next = parseCancelledTransferPrintAttempts(result.value, subject, transfer, proof, job, { cursor })
      const items = appendRecordedNoticeRows(page.history, next.history, cursor, seen.current, item => [item.printAttemptId])
      seen.current.add(cursor); setState({ owner: read, page: { ...next, history: { ...next.history, items } }, error: false })
    } catch { if (!abort.signal.aborted) setState(old => old?.owner === read ? { ...old, error: true } : old) }
    finally { if (pending.current === abort) lock.current = false; if (!abort.signal.aborted) setBusy(false) }
  }
  return <div aria-busy={busy}>{!current && <p role="status">กำลังอ่านประวัติการส่งใบแจ้งย้าย</p>}{current?.error && <p role="alert">อ่านประวัติการส่งไม่ได้ คงผลเดิมไว้ กรุณาอ่านใหม่</p>}{page && <><p>จำนวนครั้งในชุดประวัตินี้: {page.history.totalCount}</p><p>เรียงตามการบันทึกล่าสุด อ่านใหม่เพื่อรวมข้อมูลที่เพิ่มภายหลัง</p>{page.history.items.length === 0 ? <p>ยังไม่มีความพยายามส่งที่บันทึก</p> : <ol className="cash-transfer-attempts">{page.history.items.map(item => <li key={item.printAttemptId}><p>{labels[item.status]} · {item.printAttemptId}</p><p>เริ่ม {item.startedAt} · เริ่มส่ง {item.firstByteAt ?? 'ยังไม่มีหลักฐานเริ่มส่ง'} · บันทึกผล {item.finishedAt ?? 'ยังไม่สิ้นสุด'}</p>{item.automaticRetryAllowed && <p>ครั้งนั้นอนุญาตส่งใหม่ตามนโยบาย ไม่ใช่การอนุมัติให้ส่งซ้ำตอนนี้</p>}</li>)}</ol>}{page.history.nextCursor && <button type="button" disabled={busy || current?.error} onClick={() => { void more() }}>อ่านประวัติการส่งใบแจ้งย้ายเพิ่มเติม</button>}</>}</div>
}
function JobAttempts(props: { subject: CancelledBillDetail; transfer: CancelledTransferItem; read: Props['attempts']; proof: CancelledTransferPrintEvidence; job: string }) {
  const [revision, setRevision] = useState(0)
  return <section aria-label={`ประวัติการส่งงาน ${props.job}`}><button type="button" onClick={() => setRevision(n => n + 1)}>อ่านประวัติการส่งงานนี้</button>{revision > 0 && <Attempts key={JSON.stringify([props.subject, props.transfer, props.proof, props.job, revision])} {...props} />}</section>
}
function Source({ subject, transfer, read, attempts, copies, copyAttempts }: Props) {
  const [state, setState] = useState<{ owner: typeof read; proof: CancelledTransferPrintEvidence | null } | null>(null)
  useEffect(() => {
    const abort = new AbortController()
    void historyRead(abort.signal, signal => read(subject, transfer, signal)).then(result => { if (abort.signal.aborted) return; if (result.kind !== 'ok') throw new Error(); setState({ owner: read, proof: parseCancelledTransferPrint(result.value, subject, transfer) }) }).catch(() => { if (!abort.signal.aborted) setState({ owner: read, proof: null }) })
    return () => abort.abort()
  }, [subject, transfer, read])
  const current = state?.owner === read ? state : null
  return !current ? <p role="status">กำลังอ่านหลักฐานใบแจ้งย้าย</p> : !current.proof ? <p role="alert">ยังอ่านหลักฐานใบแจ้งย้ายไม่ได้ กรุณาอ่านใหม่</p> : <><p>Transfer {current.proof.transferEventId}</p><p>อ่านจากสาขา ณ {current.proof.asOf}</p><ul className="cash-transfer-print-jobs">{current.proof.jobs.map(job => <li key={job.printJobId}><p>{job.targetStationId === null ? 'แคชเชียร์' : job.targetStationId} · {labels[job.status]}</p><p>งาน {job.printJobId} · บันทึกความพยายาม {job.attemptCount} ครั้ง</p>{job.latestAttempt && <p>ความพยายามล่าสุด {labels[job.latestAttempt.status]} · {job.latestAttempt.startedAt}</p>}<JobAttempts subject={subject} transfer={transfer} read={attempts} proof={current.proof!} job={job.printJobId} />{copies && copyAttempts && <CancelledTransferCopies subject={subject} transfer={transfer} proof={current.proof!} job={job.printJobId} read={copies} attempts={copyAttempts} />}</li>)}</ul></>
}
export function CancelledTransferPrint(props: Props) {
  const [revision, setRevision] = useState(0)
  return <section aria-label={`หลักฐานใบแจ้งย้ายของบิลยกเลิก ${props.transfer.transferRequestId}`}><p>อ่านอย่างเดียว สถานะส่งงานไม่ยืนยันว่ามีใบพิมพ์จริง หากไม่ทราบผลห้ามส่งซ้ำเอง</p><button type="button" onClick={() => setRevision(n => n + 1)}>อ่านหลักฐานใบแจ้งย้าย</button>{revision > 0 && <Source key={JSON.stringify([props.subject, props.transfer, revision])} {...props} />}</section>
}

import { useEffect, useRef, useState } from 'react'
import type { createOrderingClient } from '../api/orderingClient.ts'
import type { TableChangeSubject, TableChangeItem } from '../api/tableChangeHistoryContracts.ts'
import type { TableChangePrintEvidence } from '../api/tableChangePrintContracts.ts'
import { parseTableChangeCopies, parseTableChangeCopyAttempts, type TableChangeCopiesPage, type TableChangeCopyAttempts, type TableChangeCopyItem } from '../api/tableChangeCopyContracts.ts'

type Client = ReturnType<typeof createOrderingClient>
type Context = { subject: TableChangeSubject; transfer: TableChangeItem; proof: TableChangePrintEvidence; job: string }
type Props = Context & { read: Client['tableChangeCopies']; attempts: Client['tableChangeCopyAttempts'] }
type AttemptProps = Context & { selected: TableChangeCopyItem; read: Props['attempts'] }
const labels = { PrintQueued: 'รอส่งพิมพ์', Connecting: 'กำลังเชื่อมต่อ', Dispatching: 'เริ่มส่งแล้ว', PrintDispatched: 'ส่งงานแล้ว ยังไม่ยืนยันใบพิมพ์', Failed: 'ส่งไม่สำเร็จ', Unknown: 'ไม่ทราบผล ห้ามส่งซ้ำเอง', Completed: 'งานเสร็จตามสถานะที่บันทึก' }
function Attempts({ subject, transfer, proof, job, selected, read }: AttemptProps) {
  const [state, setState] = useState<{ owner: typeof read; page: TableChangeCopyAttempts | null; error: boolean } | null>(null), [busy, setBusy] = useState(true)
  const alive = useRef(true), pending = useRef<AbortController | null>(null), lock = useRef(false), seen = useRef(new Set<string>())
  useEffect(() => {
    alive.current = true; pending.current = null; const abort = new AbortController()
    void read(subject, transfer, proof, job, selected, {}, abort.signal).then(result => { if (abort.signal.aborted) return; if (result.kind !== 'ok') throw new Error(); const page = parseTableChangeCopyAttempts(result.value, subject, transfer, proof, job, selected); seen.current.clear(); lock.current = false; setState({ owner: read, page, error: false }); setBusy(false) }).catch(() => { if (!abort.signal.aborted) { setState({ owner: read, page: null, error: true }); setBusy(false) } })
    return () => { alive.current = false; abort.abort(); pending.current?.abort() }
  }, [subject, transfer, proof, job, selected, read])
  const current = state?.owner === read ? state : null, page = current?.page
  async function more() {
    const cursor = page?.history.nextCursor; if (!page || !cursor || lock.current) return
    lock.current = true; setBusy(true); const abort = new AbortController(); pending.current = abort
    try {
      const result = await read(subject, transfer, proof, job, selected, { cursor }, abort.signal); if (!alive.current || abort.signal.aborted) return
      if (result.kind !== 'ok') throw new Error(); const next = parseTableChangeCopyAttempts(result.value, subject, transfer, proof, job, selected, { cursor })
      if (seen.current.has(cursor) || next.history.nextCursor === cursor || next.history.totalCount !== page.history.totalCount || next.history.items.some(item => page.history.items.some(old => old.printAttemptId === item.printAttemptId))) throw new Error()
      if (page.history.items.length + next.history.items.length > next.history.totalCount || next.history.nextCursor === null && page.history.items.length + next.history.items.length !== next.history.totalCount) throw new Error()
      seen.current.add(cursor); setState({ owner: read, page: { ...next, history: { ...next.history, items: [...page.history.items, ...next.history.items] } }, error: false })
    } catch { if (!abort.signal.aborted) setState(old => old?.owner === read ? { ...old, error: true } : old) }
    finally { if (pending.current === abort) lock.current = false; if (!abort.signal.aborted) setBusy(false) }
  }
  return <div aria-busy={busy}>{!current && <p role="status">กำลังอ่านประวัติการส่งของสำเนา</p>}{current?.error && <p role="alert">อ่านประวัติการส่งของสำเนาไม่ได้ คงผลเดิมไว้ กรุณาอ่านใหม่</p>}{page && <><p>สำเนาตอนอ่านประวัติ: {labels[page.copy.status]} · อ่าน ณ {page.asOf}</p><p>จำนวนครั้งในชุดประวัติสำเนา: {page.history.totalCount}</p>{page.history.items.length === 0 ? <p>ยังไม่มีความพยายามส่งสำเนาที่บันทึก</p> : <ol className="cash-copy-attempts">{page.history.items.map(item => <li key={item.printAttemptId}><p>{labels[item.status]} · {item.printAttemptId}</p><p>เริ่ม {item.startedAt} · เริ่มส่ง {item.firstByteAt ?? 'ยังไม่มีหลักฐานเริ่มส่ง'} · บันทึกผล {item.finishedAt ?? 'ยังไม่สิ้นสุด'}</p>{item.automaticRetryAllowed && <p>ครั้งนั้นอนุญาตส่งใหม่ตามนโยบาย ไม่ใช่การอนุมัติให้ส่งซ้ำตอนนี้</p>}</li>)}</ol>}{page.history.nextCursor && <button type="button" disabled={busy || current?.error} onClick={() => { void more() }}>อ่านประวัติการส่งสำเนาเพิ่มเติม</button>}</>}</div>
}
function CopyAttempts(props: AttemptProps) {
  const [revision, setRevision] = useState(0)
  return <section aria-label={`การส่งสำเนา ${props.selected.reprintPrintJobId}`}><button type="button" onClick={() => setRevision(n => n + 1)}>อ่านประวัติการส่งของสำเนานี้</button>{revision > 0 && <Attempts key={JSON.stringify([props.subject, props.transfer, props.proof, props.job, props.selected, revision])} {...props} />}</section>
}
function Source({ subject, transfer, proof, job, read, attempts }: Props) {
  const [state, setState] = useState<{ owner: typeof read; page: TableChangeCopiesPage | null; error: boolean } | null>(null), [busy, setBusy] = useState(true)
  const alive = useRef(true), pending = useRef<AbortController | null>(null), lock = useRef(false), seen = useRef(new Set<string>())
  useEffect(() => {
    alive.current = true; pending.current = null; const abort = new AbortController()
    void read(subject, transfer, proof, job, {}, abort.signal).then(result => { if (abort.signal.aborted) return; if (result.kind !== 'ok') throw new Error(); const page = parseTableChangeCopies(result.value, subject, transfer, proof, job); seen.current.clear(); lock.current = false; setState({ owner: read, page, error: false }); setBusy(false) }).catch(() => { if (!abort.signal.aborted) { setState({ owner: read, page: null, error: true }); setBusy(false) } })
    return () => { alive.current = false; abort.abort(); pending.current?.abort() }
  }, [subject, transfer, proof, job, read])
  const current = state?.owner === read ? state : null, page = current?.page
  async function more() {
    const cursor = page?.nextCursor; if (!page || !cursor || lock.current) return
    lock.current = true; setBusy(true); const abort = new AbortController(); pending.current = abort
    try {
      const result = await read(subject, transfer, proof, job, { cursor }, abort.signal); if (!alive.current || abort.signal.aborted) return
      if (result.kind !== 'ok') throw new Error(); const next = parseTableChangeCopies(result.value, subject, transfer, proof, job, { cursor })
      if (seen.current.has(cursor) || next.nextCursor === cursor || next.totalCount !== page.totalCount || next.items.some(item => page.items.some(old => old.reprintPrintJobId === item.reprintPrintJobId || old.commandRequestId === item.commandRequestId))) throw new Error()
      if (page.items.length + next.items.length > next.totalCount || next.nextCursor === null && page.items.length + next.items.length !== next.totalCount) throw new Error()
      seen.current.add(cursor); setState({ owner: read, page: { ...next, items: [...page.items, ...next.items] }, error: false })
    } catch { if (!abort.signal.aborted) setState(old => old?.owner === read ? { ...old, error: true } : old) }
    finally { if (pending.current === abort) lock.current = false; if (!abort.signal.aborted) setBusy(false) }
  }
  return <div aria-busy={busy}>{!current && <p role="status">กำลังอ่านประวัติสำเนาใบแจ้งย้ายโต๊ะ</p>}{current?.error && <p role="alert">อ่านประวัติสำเนาใบแจ้งย้ายโต๊ะไม่ได้ คงผลเดิมไว้ กรุณาอ่านใหม่</p>}{page && <><p>จำนวนสำเนาในชุดประวัติ: {page.totalCount} · อ่าน ณ {page.asOf}</p><p>รอบใบแจ้งเดิม {page.tableSessionId}</p>{page.items.length === 0 ? <p>ยังไม่มีสำเนาใบแจ้งย้ายที่บันทึกสำหรับงานต้นฉบับนี้</p> : <ol className="cash-transfer-copies">{page.items.map(copy => <li key={copy.reprintPrintJobId}><p>สำเนา {copy.reprintPrintJobId} · {labels[copy.status]}</p><p>สั่งเมื่อ {copy.queuedAt} · ผู้สั่ง {copy.employeeId} · เครื่อง {copy.deviceId}</p><p>คำขอสำเนา {copy.commandRequestId} · งานต้นฉบับ {page.originalPrintJobId}</p><p className="cash-history-recorded-text">เหตุผลเดิม: {copy.reason}</p><p>หลักฐานตอนสั่งสำเนา: ตรวจเครื่องและยอมรับความเสี่ยงพิมพ์ซ้ำ</p><p>บันทึกความพยายามส่งสำเนา {copy.attemptCount} ครั้ง</p><CopyAttempts subject={subject} transfer={transfer} proof={proof} job={job} selected={copy} read={attempts} /></li>)}</ol>}{page.nextCursor && <button type="button" disabled={busy || current?.error} onClick={() => { void more() }}>อ่านประวัติสำเนาเพิ่มเติม</button>}</>}</div>
}
export function TableChangeCopies(props: Props) {
  const [revision, setRevision] = useState(0)
  return <section aria-label={`ประวัติสำเนางาน ${props.job}`}><p>อ่านอย่างเดียว แสดงหลักฐานเดิม สถานะส่งงานไม่ยืนยันใบพิมพ์จริง</p><button type="button" onClick={() => setRevision(n => n + 1)}>อ่านประวัติสำเนาใบแจ้งย้ายโต๊ะ</button>{revision > 0 && <Source key={JSON.stringify([props.subject, props.transfer, props.proof, props.job, revision])} {...props} />}</section>
}

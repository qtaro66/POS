import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { boundedRead } from '../shell/systemReadDeadline.ts'
import type { createOrderingClient } from '../api/orderingClient.ts'
import { validateNoticeCopyIntent, type NoticeCopyIntent, type NoticeCopyReceipt, type NoticeCopyTarget } from '../api/noticeReprintContracts.ts'
import { createNoticeCopyJournal } from './noticeReprintJournal.ts'

type Client = ReturnType<typeof createOrderingClient>
export function NoticeReprint({ client, target, factory }: { client: Client; target: NoticeCopyTarget; factory?: IDBFactory }) {
  return <NoticeReprintForm key={JSON.stringify([client.noticeReprintScope, target])} client={client} target={target} factory={factory} />
}
function NoticeReprintForm({ client, target, factory }: { client: Client; target: NoticeCopyTarget; factory?: IDBFactory }) {
  const key = JSON.stringify(target), journal = useMemo(() => createNoticeCopyJournal(client.noticeReprintScope, JSON.parse(key) as NoticeCopyTarget, factory), [client.noticeReprintScope, key, factory])
  const [view, setView] = useState<{ owner: Client; key: string; loaded: boolean; pending: NoticeCopyIntent | null; receipt?: NoticeCopyReceipt; status?: string; error?: string; busy?: boolean }>()
  const [reload, setReload] = useState(0)
  const [reason, setReason] = useState(''), [inspected, setInspected] = useState(false), [risk, setRisk] = useState(false)
  const generation = useRef(0), abort = useRef<AbortController | null>(null), inFlight = useRef(false)
  const current = view?.owner === client && view.key === key ? view : undefined
  useEffect(() => () => { generation.current++; abort.current?.abort() }, [client, key, journal])
  useEffect(() => {
    const owner = new AbortController()
    void boundedRead(owner.signal, journal.load).then(pending => {
      if (!owner.signal.aborted) setView({ owner: client, key, loaded: true, pending })
    }).catch(() => {
      if (!owner.signal.aborted) setView({ owner: client, key, loaded: false, pending: null, error: 'บันทึกกู้สถานะไม่พร้อม จึงยังส่งคำสั่งไม่ได้' })
    })
    return () => owner.abort()
  }, [client, key, journal, reload])
  async function execute(kind: 'new' | 'retry' | 'read') {
    if (inFlight.current || !current?.loaded) return
    inFlight.current = true; const token = ++generation.current, controller = new AbortController(); abort.current = controller
    let pending = current.pending
    const active = () => token === generation.current && !controller.signal.aborted
    try {
      setView({ ...current, busy: true, error: undefined })
      if (kind === 'new') {
        const intent = validateNoticeCopyIntent({ schemaVersion: 1, commandRequestId: crypto.randomUUID(), reason, printerInspected: inspected, duplicateRiskAccepted: risk })
        await journal.add(intent); pending = intent
        if (!active()) return
        setView({ owner: client, key, loaded: true, pending, busy: true })
      }
      if (!pending) throw new Error('Missing command')
      let receipt: NoticeCopyReceipt; let status: string
      if (kind === 'read') {
        const { commandRequestId } = pending
        const result = await boundedRead(controller.signal, signal => client.noticeReprintStatus(commandRequestId, target, signal))
        if (!active()) return
        if (result.kind === 'notFound') { setView({ owner: client, key, loaded: true, pending, error: 'ยังไม่พบคำสั่งเดิม ตรวจสถานะหรือส่งคำสั่งเดิมอีกครั้งโดยยืนยันเอง' }); return }
        receipt = result.value.receipt; status = result.value.status
      } else { receipt = await client.queueNoticeReprint(target, pending, controller.signal); status = 'PrintQueued' }
      if (!active()) return
      await journal.clear(pending.commandRequestId)
      if (active()) setView({ owner: client, key, loaded: true, pending: null, receipt, status })
    } catch {
      if (active()) setView({ owner: client, key, loaded: pending !== null, pending, error: pending ? 'ยังยืนยันผลคำสั่งไม่ได้ กรุณาตรวจคำสั่งเดิมก่อนทำรายการใหม่' : 'บันทึกกู้สถานะไม่พร้อม กรุณาโหลดหน้าใหม่ก่อนส่งคำสั่ง' })
    } finally { inFlight.current = false; if (active()) setView(previous => previous ? { ...previous, busy: false } : previous) }
  }
  function submit(event: FormEvent) { event.preventDefault(); void execute('new') }
  return <section aria-label="พิมพ์สำเนาใบแจ้งย้ายที่ไม่ทราบผล">
    <h4>พิมพ์สำเนาใบแจ้งย้าย</h4><p>ตรวจเครื่องจริงก่อนยืนยัน สำเนาเป็นงานใหม่และอาจซ้ำกับกระดาษเดิม ใช้ผู้ล็อกอินปัจจุบันโดยไม่ต้องกรอก PIN เพิ่ม</p>
    {current?.error && <p role="alert">{current.error}</p>}
    {current?.receipt && <p role="status">บันทึกงานสำเนาแล้ว: {current.status} — ยังไม่ยืนยันว่ากระดาษออก</p>}
    {current && !current.loaded && <button onClick={() => { setView(undefined); setReload(value => value + 1) }}>อ่านคำขอสำเนาอีกครั้ง</button>}
    {current?.pending && <>
      <p>มีคำสั่งสำเนาเดิมรอยืนยันผล</p>
      <button disabled={current.busy} onClick={() => { void execute('read') }}>ตรวจสถานะคำสั่งสำเนาเดิม</button>
      {!current.receipt && <button disabled={current.busy} onClick={() => { void execute('retry') }}>ส่งคำสั่งสำเนาเดิมอีกครั้ง</button>}
    </>}
    {!current?.pending && !current?.receipt && <form onSubmit={submit}>
      <label>เหตุผลพิมพ์สำเนาใบแจ้งย้าย<textarea maxLength={4096} required value={reason} disabled={current?.busy} onChange={event => setReason(event.target.value)} /></label>
      <label><input type="checkbox" checked={inspected} disabled={current?.busy} onChange={event => setInspected(event.target.checked)} />ตรวจเครื่องพิมพ์จริงแล้ว</label>
      <label><input type="checkbox" checked={risk} disabled={current?.busy} onChange={event => setRisk(event.target.checked)} />ยอมรับความเสี่ยงที่กระดาษอาจพิมพ์ซ้ำ</label>
      <button disabled={!current?.loaded || current.busy || !reason.trim() || !inspected || !risk}>ยืนยันสร้างงานสำเนาใหม่</button>
    </form>}
  </section>
}

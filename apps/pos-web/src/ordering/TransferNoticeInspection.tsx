import { useEffect, useRef, useState } from 'react'
import type { createOrderingClient } from '../api/orderingClient.ts'
import type { TransferNoticeReference } from './transferNoticeReference.ts'
import { TransferNoticeAttempts } from './TransferNoticeAttempts.tsx'
import { NoticeReprint } from './NoticeReprint.tsx'
import { TransferNoticeCopies } from './TransferNoticeCopies.tsx'

type Client = ReturnType<typeof createOrderingClient>
type Result = Awaited<ReturnType<Client['transferNoticeInspection']>>
const states = { Connecting: 'กำลังเชื่อมต่อ ยังไม่มีหลักฐานเริ่มส่ง', Dispatching: 'เริ่มส่งแล้ว', PrintDispatched: 'ส่งงานแล้ว ยังไม่ยืนยันใบพิมพ์', Failed: 'ส่งไม่สำเร็จก่อนเริ่มส่ง', Unknown: 'ไม่ทราบผล ห้ามส่งซ้ำเอง' }
export function TransferNoticeInspection({ client, reference, printJobId, station, copy = false }: { client: Client; reference: TransferNoticeReference; printJobId: string; station: string; copy?: boolean }) {
  const key = JSON.stringify([reference.requestId, reference.tableSessionId, printJobId])
  const [view, setView] = useState<{ owner: Client; key: string; loading: boolean; failed?: boolean; result?: Result }>()
  const generation = useRef(0), pending = useRef<AbortController | null>(null)
  useEffect(() => () => { generation.current++; pending.current?.abort() }, [client, key])
  const current = view?.owner === client && view.key === key ? view : undefined
  async function inspect() {
    pending.current?.abort()
    const controller = new AbortController(), token = ++generation.current
    pending.current = controller; setView({ owner: client, key, loading: true })
    try {
      const result = await client.transferNoticeInspection(reference.requestId, reference.tableSessionId, printJobId, controller.signal)
      if (!controller.signal.aborted && token === generation.current) setView({ owner: client, key, loading: false, result })
    } catch { if (!controller.signal.aborted && token === generation.current) setView({ owner: client, key, loading: false, failed: true }) }
  }
  const detail = current?.result?.kind === 'ok' ? current.result.value : undefined
  const attempt = detail?.latestAttempt
  return <div>
    <button disabled={current?.loading} onClick={() => { void inspect() }}>ดูรายละเอียดการส่ง {station}</button>
    {current?.loading && <p role="status">กำลังอ่านรายละเอียดการส่ง…</p>}
    {current?.failed && <p role="status">อ่านรายละเอียดการส่งไม่ได้ กรุณาตรวจใหม่</p>}
    {current?.result?.kind === 'notFound' && <p role="status">ไม่มีรายละเอียดการส่งของงานนี้</p>}
    {detail && <section aria-label={`รายละเอียดการส่ง ${station}`}>
      <p>จำนวนครั้งที่บันทึก: {detail.attemptCount}</p>
      {!attempt && <p>ยังไม่มีบันทึกความพยายามส่ง</p>}
      {attempt && <>
        <p>{states[attempt.status]}</p>
        {detail.status === 'PrintQueued' && attempt.status === 'Failed' && attempt.automaticRetryAllowed && <p>งานรอส่งอีกครั้งตามนโยบาย ความพยายามก่อนหน้ายังไม่เริ่มส่ง</p>}
        <p>เริ่มความพยายาม: <time dateTime={attempt.startedAt}>{new Date(attempt.startedAt).toLocaleString('th-TH')}</time></p>
        {attempt.firstByteAt && <p>บันทึกเริ่มส่ง: <time dateTime={attempt.firstByteAt}>{new Date(attempt.firstByteAt).toLocaleString('th-TH')}</time></p>}
        {attempt.finishedAt && <p>บันทึกผล: <time dateTime={attempt.finishedAt}>{new Date(attempt.finishedAt).toLocaleString('th-TH')}</time></p>}
        {attempt.automaticRetryAllowed && <p>มีหลักฐานว่ายังไม่เริ่มส่ง แต่ข้อมูลนี้ไม่ได้สั่งส่งซ้ำ</p>}
      </>}
      <p>ข้อมูลนี้ไม่ยืนยันว่ากระดาษออกแล้ว</p>
      <TransferNoticeAttempts client={client} reference={reference} printJobId={printJobId} station={station} />
      {!copy && detail.status === 'Unknown' && <NoticeReprint client={client} target={{ requestId: reference.requestId, tableSessionId: reference.tableSessionId, printJobId }} />}
      {!copy && <TransferNoticeCopies client={client} reference={reference} printJobId={printJobId} station={station} />}
    </section>}
  </div>
}

import { useEffect, useRef, useState } from 'react'
import type { createOrderingClient } from '../api/orderingClient.ts'
import type { TransferNoticeReference } from './transferNoticeReference.ts'

type Client = ReturnType<typeof createOrderingClient>
type Result = Awaited<ReturnType<Client['transferNoticeAttempts']>>
const labels = { Connecting: 'กำลังเชื่อมต่อ', Dispatching: 'เริ่มส่งแล้ว', PrintDispatched: 'ส่งงานแล้ว ยังไม่ยืนยันใบพิมพ์', Failed: 'ส่งไม่สำเร็จก่อนเริ่มส่ง', Unknown: 'ไม่ทราบผล ห้ามส่งซ้ำเอง' }
export function TransferNoticeAttempts({ client, reference, printJobId, station }: { client: Client; reference: TransferNoticeReference; printJobId: string; station: string }) {
  const key = JSON.stringify([reference.requestId, reference.tableSessionId, printJobId])
  const [view, setView] = useState<{ owner: Client; key: string; loading: boolean; cursor?: string; failed?: boolean; result?: Result }>()
  const generation = useRef(0), pending = useRef<AbortController | null>(null)
  useEffect(() => () => { generation.current++; pending.current?.abort() }, [client, key])
  const current = view?.owner === client && view.key === key ? view : undefined
  async function load(cursor?: string) {
    pending.current?.abort(); const controller = new AbortController(), token = ++generation.current
    pending.current = controller; setView({ owner: client, key, loading: true, cursor })
    try {
      const result = await client.transferNoticeAttempts(reference.requestId, reference.tableSessionId, printJobId, { limit: 20, ...(cursor === undefined ? {} : { cursor }) }, controller.signal)
      if (!controller.signal.aborted && token === generation.current) setView({ owner: client, key, loading: false, cursor, result })
    } catch { if (!controller.signal.aborted && token === generation.current) setView({ owner: client, key, loading: false, cursor, failed: true }) }
  }
  const page = current?.result?.kind === 'ok' ? current.result.value : undefined
  return <section aria-label={`ประวัติการส่ง ${station}`}>
    <button disabled={current?.loading} onClick={() => { void load() }}>ตรวจประวัติการส่ง {station}</button>
    {current?.loading && <p role="status">กำลังอ่านประวัติการส่ง…</p>}
    {current?.failed && <><p role="status">อ่านประวัติการส่งไม่ได้ กรุณาตรวจใหม่</p><button onClick={() => { void load(current.cursor) }}>ลองอ่านหน้าประวัติเดิมอีกครั้ง</button></>}
    {current?.result?.kind === 'notFound' && <p role="status">ไม่มีประวัติสำหรับงานนี้</p>}
    {page && <>
      <p>จำนวนครั้งในชุดประวัตินี้: {page.totalCount}</p>
      <p>เรียงตามการบันทึกล่าสุด การตรวจใหม่จะรวมความพยายามที่เพิ่มภายหลัง</p>
      {page.items.length === 0 && <p>ไม่มีรายการในหน้าประวัตินี้</p>}
      <ol>{page.items.map(attempt => <li key={attempt.printAttemptId}>
        <p>{labels[attempt.status]}</p>
        <p>เริ่ม: <time dateTime={attempt.startedAt}>{new Date(attempt.startedAt).toLocaleString('th-TH')}</time></p>
        {attempt.firstByteAt && <p>เริ่มส่ง: <time dateTime={attempt.firstByteAt}>{new Date(attempt.firstByteAt).toLocaleString('th-TH')}</time></p>}
        {attempt.finishedAt && <p>บันทึกผล: <time dateTime={attempt.finishedAt}>{new Date(attempt.finishedAt).toLocaleString('th-TH')}</time></p>}
        {attempt.automaticRetryAllowed && <p>ครั้งนั้นมีหลักฐานว่าส่งใหม่ได้ตามนโยบาย ข้อมูลนี้ไม่ได้สั่งส่งซ้ำ</p>}
      </li>)}</ol>
      {page.nextCursor !== null && <button onClick={() => { void load(page.nextCursor!) }}>ดูความพยายามก่อนหน้า</button>}
      <p>ประวัติการส่งไม่ยืนยันว่ากระดาษออกแล้ว</p>
    </>}
  </section>
}

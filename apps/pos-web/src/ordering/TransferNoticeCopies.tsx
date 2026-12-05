import { useEffect, useRef, useState } from 'react'
import type { createOrderingClient } from '../api/orderingClient.ts'
import type { TransferNoticeReference } from './transferNoticeReference.ts'
import { TransferNoticeInspection } from './TransferNoticeInspection.tsx'

type Client = ReturnType<typeof createOrderingClient>
type Result = Awaited<ReturnType<Client['noticeCopies']>>
const labels = { PrintQueued: 'รอส่ง', Dispatching: 'กำลังส่ง', PrintDispatched: 'ส่งงานแล้ว ยังไม่ยืนยันใบพิมพ์', Failed: 'ส่งไม่สำเร็จก่อนเริ่มส่ง', Unknown: 'ไม่ทราบผล ห้ามส่งซ้ำเอง', Completed: 'มีบันทึกสำเร็จ' }
export function TransferNoticeCopies({ client, reference, printJobId, station }: { client: Client; reference: TransferNoticeReference; printJobId: string; station: string }) {
  const key = JSON.stringify([reference.requestId, reference.tableSessionId, printJobId])
  const [view, setView] = useState<{ owner: Client; key: string; loading: boolean; cursor?: string; failed?: boolean; result?: Result }>()
  const generation = useRef(0), pending = useRef<AbortController | null>(null)
  useEffect(() => () => { generation.current++; pending.current?.abort() }, [client, key])
  const current = view?.owner === client && view.key === key ? view : undefined
  async function load(cursor?: string) {
    pending.current?.abort(); const controller = new AbortController(), token = ++generation.current
    pending.current = controller; setView({ owner: client, key, loading: true, cursor })
    try {
      const result = await client.noticeCopies({ requestId: reference.requestId, tableSessionId: reference.tableSessionId, printJobId }, { limit: 20, ...(cursor === undefined ? {} : { cursor }) }, controller.signal)
      if (!controller.signal.aborted && token === generation.current) setView({ owner: client, key, loading: false, cursor, result })
    } catch { if (!controller.signal.aborted && token === generation.current) setView({ owner: client, key, loading: false, cursor, failed: true }) }
  }
  const page = current?.result?.kind === 'ok' ? current.result.value : undefined
  return <section aria-label={`ประวัติสำเนา ${station}`}>
    <button disabled={current?.loading} onClick={() => { void load() }}>ตรวจประวัติสำเนา {station}</button>
    {current?.loading && <p role="status">กำลังอ่านประวัติสำเนา…</p>}
    {current?.failed && <><p role="status">อ่านประวัติสำเนาไม่ได้ กรุณาตรวจใหม่</p><button onClick={() => { void load(current.cursor) }}>ลองอ่านหน้าสำเนาเดิมอีกครั้ง</button></>}
    {current?.result?.kind === 'notFound' && <p role="status">ไม่พบงานต้นฉบับสำหรับประวัติสำเนานี้</p>}
    {page && <>
      <p>จำนวนสำเนาในชุดประวัตินี้: {page.totalCount}</p>
      <p>เรียงตามการบันทึกล่าสุด ตรวจใหม่เพื่อรวมสำเนาที่เพิ่มภายหลัง สถานะเป็นข้อมูลขณะอ่าน</p>
      {page.items.length === 0 && <p>ยังไม่มีงานสำเนา</p>}
      <ol>{page.items.map((item, index) => <li key={item.printJobId}>
        <p>งานสำเนา: {item.printJobId}</p><p>{labels[item.status]}</p>
        <p>สร้าง: <time dateTime={item.queuedAt}>{new Date(item.queuedAt).toLocaleString('th-TH')}</time></p>
        <p>จำนวนครั้งที่บันทึก: {item.attemptCount}</p>
        <TransferNoticeInspection client={client} reference={reference} printJobId={item.printJobId} station={`${station} สำเนา ${index + 1}`} copy />
      </li>)}</ol>
      {page.nextCursor !== null && <button onClick={() => { void load(page.nextCursor!) }}>ดูสำเนาก่อนหน้า</button>}
      <p>ประวัตินี้ไม่สั่งพิมพ์และไม่ยืนยันว่ากระดาษออกแล้ว</p>
    </>}
  </section>
}

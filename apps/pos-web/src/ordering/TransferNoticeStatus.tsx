import { useEffect, useRef, useState } from 'react'
import type { createOrderingClient } from '../api/orderingClient.ts'
import type { TransferNoticeJobState } from '../api/transferNoticeContracts.ts'
import type { TransferNoticeReference } from './transferNoticeReference.ts'
import { TransferNoticeInspection } from './TransferNoticeInspection.tsx'

type Client = ReturnType<typeof createOrderingClient>
type Result = Awaited<ReturnType<Client['transferNoticeStatus']>>
const labels: Record<TransferNoticeJobState, string> = {
  PrintQueued: 'รอส่งพิมพ์', Dispatching: 'กำลังส่งงาน', PrintDispatched: 'ส่งงานแล้ว ยังไม่ยืนยันใบพิมพ์',
  Failed: 'ส่งไม่สำเร็จ', Unknown: 'ไม่ทราบผล ห้ามส่งซ้ำเอง', Completed: 'งานเสร็จตามสถานะที่บันทึก',
}
export function TransferNoticeStatus({ client, reference }: { client: Client; reference: TransferNoticeReference }) {
  const [view, setView] = useState<{ owner: Client; key: string; kind: 'loading' | 'failed' | 'ready'; result?: Result }>()
  const generation = useRef(0), pending = useRef<AbortController | null>(null)
  const key = JSON.stringify([reference.requestId, reference.tableSessionId])
  const current = view?.owner === client && view.key === key ? view : undefined
  useEffect(() => () => { generation.current++; pending.current?.abort() }, [client, key])
  async function read() {
    pending.current?.abort()
    const controller = new AbortController(), token = ++generation.current
    pending.current = controller; setView({ owner: client, key, kind: 'loading' })
    try {
      const result = await client.transferNoticeStatus(reference.requestId, reference.tableSessionId, controller.signal)
      if (!controller.signal.aborted && token === generation.current) setView({ owner: client, key, kind: 'ready', result })
    } catch { if (!controller.signal.aborted && token === generation.current) setView({ owner: client, key, kind: 'failed' }) }
  }
  const status = current?.result?.kind === 'ok' ? current.result.value : undefined
  return <section aria-label="สถานะใบแจ้งย้ายล่าสุด">
    <h3>ใบแจ้งของการย้ายที่ยืนยันล่าสุด</h3>
    <button disabled={current?.kind === 'loading'} onClick={() => { void read() }}>ตรวจสถานะใบแจ้งย้ายล่าสุด</button>
    {current?.kind === 'loading' && <p role="status">กำลังอ่านสถานะใบแจ้งย้าย…</p>}
    {current?.kind === 'failed' && <p role="status">อ่านสถานะใบแจ้งย้ายไม่ได้ กรุณาลองตรวจอีกครั้ง</p>}
    {current?.result?.kind === 'notFound' && <p role="status">ไม่มีข้อมูลใบแจ้งสำหรับการย้ายนี้</p>}
    {status && <>
      <p>{status.sourceTableId} → {status.destinationTableId} · {status.transferEventId}</p>
      {!status.dispatchEnabled && <p role="status">ระบบส่งพิมพ์ใบแจ้งย้ายยังไม่เปิดใช้งาน งานที่รอส่งยังไม่ได้พิมพ์</p>}
      <ul>{status.jobs.map(job => <li key={job.printJobId}><span>{job.targetStationId === null ? 'แคชเชียร์' : job.targetStationId}: {labels[job.status]}</span>
        <TransferNoticeInspection client={client} reference={reference} printJobId={job.printJobId} station={job.targetStationId ?? 'แคชเชียร์'} />
      </li>)}</ul>
    </>}
  </section>
}

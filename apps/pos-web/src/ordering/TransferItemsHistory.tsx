import { useEffect, useRef, useState } from 'react'
import type { createOrderingClient } from '../api/orderingClient.ts'
import { validateTransferHistoryQuery, type TransferHistoryPage, type TransferHistoryQuery } from '../api/transferItemsHistoryContracts.ts'
import { TransferItemDetails } from './TransferItemDetails.tsx'

type Client = Pick<ReturnType<typeof createOrderingClient>, 'transferItemsHistory' | 'transferNoticeStatus' | 'noticeReprintScope' | 'transferItemDetails'>
const money = (value: number) => value.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const statusLabels = { PrintQueued: 'รอส่งพิมพ์', Dispatching: 'กำลังส่งงาน', PrintDispatched: 'ส่งงานแล้ว ยังไม่ยืนยันใบพิมพ์', Failed: 'ส่งไม่สำเร็จ', Unknown: 'ไม่ทราบผล ห้ามส่งซ้ำเอง', Completed: 'งานเสร็จตามสถานะที่บันทึก' }
function NoticeObservation({ client, requestId, sessionId }: { client: Client; requestId: string; sessionId: string }) {
  type Result = Awaited<ReturnType<Client['transferNoticeStatus']>>
  const [view, setView] = useState<{ owner: Client; loading: boolean; result?: Result; failed?: boolean }>()
  const generation = useRef(0), pending = useRef<AbortController | null>(null)
  useEffect(() => () => { generation.current++; pending.current?.abort() }, [client, requestId, sessionId])
  const current = view?.owner === client ? view : undefined
  async function read() {
    pending.current?.abort(); const controller = new AbortController(), epoch = ++generation.current; pending.current = controller
    setView({ owner: client, loading: true })
    try {
      const result = await client.transferNoticeStatus(requestId, sessionId, controller.signal)
      if (!controller.signal.aborted && epoch === generation.current) setView({ owner: client, loading: false, result })
    } catch { if (!controller.signal.aborted && epoch === generation.current) setView({ owner: client, loading: false, failed: true }) }
  }
  const observation = current?.result?.kind === 'ok' ? current.result.value : undefined
  return <section aria-label="ใบแจ้งจากประวัติย้าย">
    <button disabled={current?.loading} onClick={() => { void read() }}>ตรวจใบแจ้งของประวัตินี้</button>
    {current?.loading && <p role="status">กำลังอ่านใบแจ้ง…</p>}
    {current?.failed && <p role="alert">อ่านใบแจ้งไม่ได้ กรุณาตรวจอีกครั้ง</p>}
    {current?.result?.kind === 'notFound' && <p>ไม่พบใบแจ้งของประวัตินี้</p>}
    {observation && <><p>{observation.sourceTableId} → {observation.destinationTableId}</p>
      {!observation.dispatchEnabled && <p>ระบบส่งพิมพ์ยังไม่เปิด งานที่รอยังไม่ได้พิมพ์</p>}
      <ul>{observation.jobs.map(job => <li key={job.printJobId}>{job.targetStationId ?? 'แคชเชียร์'}: {statusLabels[job.status]}</li>)}</ul>
      <p>ข้อมูลสถานะขณะอ่าน ไม่ยืนยันว่ากระดาษออกแล้ว</p></>}
  </section>
}
export function TransferItemsHistory({ client, selectedSessionId }: { client: Client; selectedSessionId?: string }) {
  const scope = JSON.stringify(client.noticeReprintScope)
  return <HistoryFilters key={scope} client={client} selectedSessionId={selectedSessionId} />
}
function HistoryFilters({ client, selectedSessionId }: { client: Client; selectedSessionId?: string }) {
  const [session, setSession] = useState(''), [command, setCommand] = useState('')
  let criteria: TransferHistoryQuery | undefined
  try { criteria = validateTransferHistoryQuery({ ...(session === '' ? {} : { tableSessionId: session }), ...(command === '' ? {} : { commandRequestId: command }) }) } catch { /* Invalid criteria never reach transport. */ }
  return <section aria-label="ประวัติย้ายรายการของฉันบนเครื่องนี้">
    <h3>ประวัติย้ายรายการของฉันบนเครื่องนี้</h3>
    <p>เฉพาะรายการที่พนักงานนี้ยืนยันจากเครื่องนี้ รวมโต๊ะที่ปิดแล้ว ประวัตินี้ไม่ส่งคำสั่งซ้ำและไม่สั่งพิมพ์</p>
    <label>กรองตาม Session<input maxLength={128} value={session} onChange={event => setSession(event.target.value)} /></label>
    <label>กรองตามเลขคำสั่งย้าย<input maxLength={36} value={command} onChange={event => setCommand(event.target.value)} /></label>
    {selectedSessionId && <button onClick={() => setSession(selectedSessionId)}>ใช้ Session โต๊ะที่เลือก</button>}
    <button disabled={!session && !command} onClick={() => { setSession(''); setCommand('') }}>ล้างตัวกรองประวัติ</button>
    <p>Session ตรงกับต้นทางหรือปลายทาง เลขคำสั่งต้องตรงทั้งหมด ใช้ทั้งสองตัวกรองพร้อมกันได้</p>
    {criteria ? <HistoryScope key={JSON.stringify(criteria)} client={client} criteria={criteria} /> : <><p role="alert">ตัวกรองประวัติไม่ถูกต้อง กรุณาตรวจ Session หรือ UUID เลขคำสั่ง</p><button disabled>ตรวจประวัติย้ายรายการ</button></>}
  </section>
}
function HistoryScope({ client, criteria }: { client: Client; criteria: TransferHistoryQuery }) {
  type Anchor = { high: number; total: number; before: number }
  const [view, setView] = useState<{ owner: Client; loading: boolean; cursor?: string; anchor?: Anchor; page?: TransferHistoryPage; failed?: boolean }>()
  const generation = useRef(0), pending = useRef<AbortController | null>(null)
  useEffect(() => () => { generation.current++; pending.current?.abort() }, [client])
  const current = view?.owner === client ? view : undefined
  async function read(cursor?: string) {
    const previous = current?.page
    const anchor = cursor === undefined ? undefined : previous ? { high: previous.highWatermark, total: previous.totalCount, before: previous.items[previous.items.length - 1]!.sequence } : current?.anchor
    pending.current?.abort(); const controller = new AbortController(), epoch = ++generation.current; pending.current = controller
    setView({ owner: client, loading: true, cursor, anchor })
    try {
      const page = await client.transferItemsHistory({ ...criteria, limit: 10, ...(cursor === undefined ? {} : { cursor }) }, controller.signal)
      if (anchor && (page.highWatermark !== anchor.high || page.totalCount !== anchor.total || page.items.some(item => item.sequence >= anchor.before))) throw new Error('History snapshot changed.')
      if (!controller.signal.aborted && epoch === generation.current) setView({ owner: client, loading: false, cursor, anchor, page })
    } catch { if (!controller.signal.aborted && epoch === generation.current) setView({ owner: client, loading: false, cursor, anchor, failed: true }) }
  }
  return <>
    <button disabled={current?.loading} onClick={() => { void read() }}>ตรวจประวัติย้ายรายการ</button>
    {current?.loading && <p role="status">กำลังอ่านประวัติย้ายรายการ…</p>}
    {current?.failed && <><p role="alert">อ่านประวัติย้ายรายการไม่ได้ กรุณาตรวจใหม่</p><button onClick={() => { void read(current.cursor) }}>ลองอ่านหน้าประวัติเดิมอีกครั้ง</button></>}
    {current?.page && <>
      <p>จำนวนคำสั่งในชุดประวัตินี้: {current.page.totalCount}</p>
      <p>เรียงตามการบันทึกล่าสุด ตรวจใหม่เพื่อรวมคำสั่งที่เพิ่มภายหลัง</p>
      {current.page.items.length === 0 && <p>{criteria.tableSessionId !== undefined || criteria.commandRequestId !== undefined ? 'ไม่พบประวัติตรงกับตัวกรองนี้' : 'ยังไม่มีประวัติย้ายรายการของฉันบนเครื่องนี้'}</p>}
      <ol>{current.page.items.map(entry => { const { sequence, request, receipt } = entry; return <li key={request.commandRequestId}>
        <article aria-label={'การย้าย ' + request.commandRequestId}>
          <h4>{receipt.preview.sourceTableId} → {receipt.preview.destinationTableId}</h4>
          <p>คำสั่ง: {request.commandRequestId} · ลำดับบันทึก {sequence}</p><p>เหตุผล: {request.reason}</p>
          <p>บันทึก: <time dateTime={receipt.committedAt}>{new Date(receipt.committedAt).toLocaleString('th-TH')}</time></p>
          <p>Session ต้นทาง: {request.sourceSessionId} · ปลายทาง: {request.destinationSessionId}</p>
          <p>รุ่นหลังย้าย: ต้นทาง {receipt.sourceVersion} · ปลายทาง {receipt.destinationVersion}</p>
          <ul>{receipt.preview.lines.map((line, index) => <li key={line.sourceOrderLineId}>{line.displayName}: ย้าย {line.movedQuantity} · เหลือ {line.remainingQuantity} · แจ้งสถานี {request.items[index]!.notifyQuantity}</li>)}</ul>
          <table><caption>ยอดที่ยืนยันในคำสั่งนี้</caption><thead><tr><th>รายการ</th><th>ต้นทางก่อน</th><th>ต้นทางหลัง</th><th>ปลายทางก่อน</th><th>ปลายทางหลัง</th></tr></thead><tbody>
            {([['itemGrossAmount', 'ยอดสินค้า'], ['lineDiscountAmount', 'ส่วนลดรายการ'], ['billDiscountAmount', 'ส่วนลดท้ายบิล'], ['serviceChargeAmount', 'Service Charge'], ['vatInclusiveAmount', 'VAT รวมในยอด'], ['roundingAdjustment', 'เศษปัดลง'], ['amountDue', 'ยอดชำระ']] as const).map(([key, label]) => <tr key={key}><th scope="row">{label}</th>{[receipt.preview.sourceBefore, receipt.preview.sourceAfter, receipt.preview.destinationBefore, receipt.preview.destinationAfter].map((totals, index) => <td key={index}>{money(totals[key])}</td>)}</tr>)}
          </tbody></table>
          <p>ยอด ณ เวลาย้าย ไม่ใช่ยอดปัจจุบันของโต๊ะ</p>
          <TransferItemDetails client={client} entry={entry} />
          <NoticeObservation key={request.commandRequestId} client={client} requestId={request.commandRequestId} sessionId={request.sourceSessionId} />
        </article>
      </li> })}</ol>
      {current.page.nextCursor !== null && <button onClick={() => { void read(current.page!.nextCursor!) }}>ดูการย้ายก่อนหน้า</button>}
    </>}
  </>
}

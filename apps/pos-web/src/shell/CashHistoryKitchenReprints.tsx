import { historyRead } from './historyRead.ts'
import { useEffect, useRef, useState } from 'react'
import type { OrderingReadClient } from '../ordering/readController.ts'
import type { CashHistoryProductionItem, CashHistoryProductionLine } from '../api/cashHistoryProductionContracts.ts'
import type { CashHistoryPrintJob } from '../api/cashHistoryPrintContracts.ts'
import { parseCashHistoryKitchenReprintPage, parseCashHistoryKitchenReprintAttempts, sameKitchenReprintHistoryEntry, type CashHistoryKitchenReprintItem, type CashHistoryKitchenReprintPage, type CashHistoryKitchenReprintAttemptsPage } from '../api/cashHistoryKitchenReprintContracts.ts'

type Read = OrderingReadClient['cashHistoryKitchenReprints']
interface Props { read: Read; attemptsRead?: OrderingReadClient['cashHistoryKitchenReprintAttempts']; branchId: string; requestId: string; snapshot: CashHistoryProductionItem; originalJob?: CashHistoryPrintJob; lines?: readonly CashHistoryProductionLine[] }
const dates = new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Bangkok' })
const labels = { PrintQueued: 'รอส่งงานพิมพ์', Connecting: 'กำลังเชื่อมต่อ', Dispatching: 'กำลังส่ง', PrintDispatched: 'ส่งข้อมูลแล้ว', Failed: 'ล้มเหลวก่อนเริ่มส่ง', Unknown: 'ไม่ทราบผล', Completed: 'Completed ตามข้อมูลที่บันทึก' }
function AttemptPanel({ attemptsRead: read, branchId, requestId, snapshot, originalJob, lines, entry }: Props & { entry: CashHistoryKitchenReprintItem }) {
  const [revision, setRevision] = useState(0)
  const [state, setState] = useState<{ owner: typeof read; revision: number; page: CashHistoryKitchenReprintAttemptsPage | null } | null>(null)
  const [busyState, setBusyState] = useState<{ owner: typeof read; revision: number; value: boolean } | null>(null)
  const active = useRef<AbortController | null>(null), inFlight = useRef(false)
  const busy = busyState?.owner === read && busyState?.revision === revision && busyState.value
  const current = state !== null && state.owner === read && state.revision === revision ? state : null, page = current?.page
  useEffect(() => {
    const abort = new AbortController(); active.current = abort; inFlight.current = false
    if (read) void historyRead(abort.signal, signal => read(requestId, snapshot.snapshotId, entry.receipt.requestId, { limit: 20 }, signal)).then(result => {
      if (abort.signal.aborted) return
      let parsed: CashHistoryKitchenReprintAttemptsPage | null = null
      try { if (result.kind === 'ok') parsed = parseCashHistoryKitchenReprintAttempts(result.value, branchId, requestId, snapshot.snapshotId, entry.receipt.requestId, { limit: 20 }, snapshot, originalJob, lines, entry) } catch { /* Invalid recorded attempts remain unavailable. */ }
      setState({ owner: read, revision, page: parsed })
    }).catch(() => { if (!abort.signal.aborted) setState({ owner: read, revision, page: null }) })
    return () => { abort.abort(); active.current?.abort() }
  }, [read, branchId, requestId, snapshot, originalJob, lines, entry, revision])
  async function more() {
    if (!read || !page?.nextCursor || inFlight.current) return
    const cursor = page.nextCursor
    const abort = new AbortController(); active.current?.abort(); active.current = abort; inFlight.current = true; setBusyState({ owner: read, revision, value: true })
    try {
      const result = await historyRead(abort.signal, signal => read(requestId, snapshot.snapshotId, entry.receipt.requestId, { limit: 20, cursor }, signal))
      if (abort.signal.aborted) return
      if (result.kind !== 'ok') throw new Error('Unavailable')
      const next = parseCashHistoryKitchenReprintAttempts(result.value, branchId, requestId, snapshot.snapshotId, entry.receipt.requestId, { limit: 20 }, snapshot, originalJob, lines, entry)
      if (!sameKitchenReprintHistoryEntry(next.entry, page.entry) || next.nextCursor !== null && next.nextCursor === cursor ||
        next.items.some(item => page.items.some(old => old.printAttemptId === item.printAttemptId || old.attemptNumber === item.attemptNumber))) throw new Error('Invalid continuation')
      setState({ owner: read, revision, page: { ...next, items: [...page.items, ...next.items] } })
    } catch { if (!abort.signal.aborted) setState({ owner: read, revision, page: null }) }
    finally { if (!abort.signal.aborted) { inFlight.current = false; setBusyState({ owner: read, revision, value: false }) } }
  }
  return <section aria-label="ครั้งที่พยายามส่งสำเนาครัว"><h6>ครั้งที่พยายามส่งสำเนาครัว</h6>
    {!read ? <p>ยังไม่เชื่อมต่อครั้งที่พยายามส่งสำเนาจากบริการสาขารุ่นนี้</p> : <><button type="button" onClick={() => { active.current?.abort(); setRevision(value => value + 1) }}>อ่านครั้งที่พยายามส่งสำเนาใหม่</button>
      {!current ? <p role="status">กำลังอ่านครั้งที่พยายามส่งสำเนา</p> : !page ? <p role="alert">ยังอ่านครั้งที่พยายามส่งสำเนาไม่ได้ กรุณาอ่านใหม่</p> : <>
        <p>งานสำเนา {page.entry.receipt.reprintPrintJobId} · สถานะที่อ่าน: {labels[page.entry.status]} · จำนวนครั้งที่งานบันทึก {page.entry.attemptCount}</p>
        <p>อ่านเมื่อ <time dateTime={page.asOf}>{dates.format(new Date(page.asOf))}</time></p>
        {page.items.length === 0 ? <p>ไม่พบครั้งที่พยายามส่งสำเนาที่บันทึกไว้ ไม่ใช่หลักฐานว่ากระดาษออก</p> : <ol>{page.items.map(item => <li key={item.printAttemptId}>
          <p>ครั้งที่ {item.attemptNumber} · {labels[item.status]} · รหัส {item.printAttemptId}</p>
          <p>เริ่ม <time dateTime={item.startedAt}>{dates.format(new Date(item.startedAt))}</time> · เริ่มส่ง {item.firstByteAt === null ? 'ไม่ได้บันทึก' : dates.format(new Date(item.firstByteAt))} · จบ {item.finishedAt === null ? 'ไม่ได้บันทึก' : dates.format(new Date(item.finishedAt))}</p>
          <p>ค่าการส่งซ้ำอัตโนมัติที่บันทึก: {item.automaticRetryAllowed ? 'อนุญาตก่อนเริ่มส่ง' : 'ไม่อนุญาต'}</p>
          {item.status === 'Unknown' && <strong>ไม่ทราบผล อาจมีกระดาษออกแล้ว ห้ามส่งซ้ำอัตโนมัติ</strong>}
        </li>)}</ol>}
        {page.nextCursor && <button type="button" disabled={busy} onClick={() => { void more() }}>{busy ? 'กำลังอ่านครั้งที่พยายามส่งสำเนาเพิ่มเติม' : 'อ่านครั้งที่พยายามส่งสำเนาเพิ่มเติม'}</button>}
      </>}
    </>}
    <p>เป็นหลักฐานที่บันทึก ไม่ใช่สิทธิ์ส่งซ้ำหรือยืนยันว่ากระดาษออก การอ่านไม่สั่งพิมพ์</p>
  </section>
}
function Panel({ read, attemptsRead, branchId, requestId, snapshot, originalJob, lines }: Props) {
  const [revision, setRevision] = useState(0)
  const [state, setState] = useState<{ owner: Read; revision: number; page: CashHistoryKitchenReprintPage | null } | null>(null)
  const [moreState, setMoreState] = useState<{ owner: Read; revision: number; value: boolean } | null>(null)
  const [selection, setSelection] = useState<{ owner: Read; revision: number; entry: CashHistoryKitchenReprintItem } | null>(null)
  const loadingMore = moreState?.owner === read && moreState?.revision === revision && moreState.value
  const selected = selection?.owner === read && selection?.revision === revision ? selection.entry : null
  const active = useRef<AbortController | null>(null), continuation = useRef(false)
  const current = state !== null && state.owner === read && state.revision === revision ? state : null, page = current?.page
  useEffect(() => {
    const abort = new AbortController(); active.current = abort; continuation.current = false
    if (read) void historyRead(abort.signal, signal => read(requestId, snapshot.snapshotId, { limit: 20 }, signal)).then(result => {
      if (abort.signal.aborted) return
      let parsed: CashHistoryKitchenReprintPage | null = null
      try { if (result.kind === 'ok') parsed = parseCashHistoryKitchenReprintPage(result.value, branchId, requestId, snapshot.snapshotId, { limit: 20 }, snapshot, originalJob, lines) } catch { /* Saved evidence remains unavailable. */ }
      setState({ owner: read, revision, page: parsed })
    }).catch(() => { if (!abort.signal.aborted) setState({ owner: read, revision, page: null }) })
    return () => { abort.abort(); active.current?.abort() }
  }, [read, branchId, requestId, snapshot, originalJob, lines, revision])
  async function more() {
    if (!read || !page?.nextCursor || continuation.current) return
    const cursor = page.nextCursor
    continuation.current = true; setMoreState({ owner: read, revision, value: true })
    const abort = new AbortController(); active.current?.abort(); active.current = abort
    try {
      const result = await historyRead(abort.signal, signal => read(requestId, snapshot.snapshotId, { limit: 20, cursor }, signal))
      if (abort.signal.aborted) return
      if (result.kind !== 'ok') throw new Error('Unavailable')
      const parsed = parseCashHistoryKitchenReprintPage(result.value, branchId, requestId, snapshot.snapshotId, { limit: 20 }, snapshot, originalJob, lines)
      if (parsed.nextCursor !== null && parsed.nextCursor === cursor || parsed.items.some(item => page.items.some(old => old.receipt.requestId === item.receipt.requestId || old.receipt.reprintPrintJobId === item.receipt.reprintPrintJobId))) throw new Error('Invalid continuation')
      setState({ owner: read, revision, page: { ...parsed, items: [...page.items, ...parsed.items] } })
    } catch { if (!abort.signal.aborted) setState({ owner: read, revision, page: null }) }
    finally { if (!abort.signal.aborted) { continuation.current = false; setMoreState({ owner: read, revision, value: false }) } }
  }
  return <section aria-label="ประวัติสำเนาครัว"><h5>ประวัติสำเนาครัว</h5>
    {!read ? <p>ยังไม่เชื่อมต่อประวัติสำเนาครัวจากบริการสาขารุ่นนี้</p> : <><button type="button" onClick={() => { active.current?.abort(); setRevision(value => value + 1) }}>อ่านประวัติสำเนาครัวใหม่</button>
      {!current ? <p role="status">กำลังอ่านประวัติสำเนาครัว</p> : !page ? <p role="alert">ยังอ่านประวัติสำเนาครัวไม่ได้ กรุณาอ่านใหม่ ข้อมูลเดิมและยอดชำระยังคงเดิม</p> : <>
        <p>อ่านสถานะสำเนาเมื่อ <time dateTime={page.asOf}>{dates.format(new Date(page.asOf))}</time></p>
        {page.items.length === 0 ? <p>ไม่พบสำเนาครัวที่บันทึกไว้ในข้อมูลที่อ่านได้ ไม่ได้ยืนยันว่าไม่เคยพิมพ์</p> : <ol>{page.items.map(item => <li key={item.receipt.requestId}>
          <p>สำเนา / พิมพ์ซ้ำ · รายการ {item.receipt.orderLineId} · สถานีเดิม {item.receipt.productionStationId}</p>
          <p>ผู้ขอ {item.requesterEmployeeId} · ผู้ยืนยัน PIN {item.approverEmployeeId} · เครื่อง {item.deviceId}</p>
          <p className="cash-history-recorded-text">เหตุผล: {item.reason}</p>
          <p>รับคำขอเมื่อ <time dateTime={item.receipt.queuedAt}>{dates.format(new Date(item.receipt.queuedAt))}</time> · คำขอสำเนา {item.receipt.requestId}</p>
          <p>งานต้นฉบับ {item.receipt.originalPrintJobId} · งานสำเนา {item.receipt.reprintPrintJobId}</p>
          <p>ภาพข้อมูลสำเนา {item.receipt.reprintSnapshotId} · ชุดออเดอร์ {item.receipt.orderBatchId} · โต๊ะที่บันทึก {snapshot.tableId}</p>
          <p>สถานะสำเนา: {labels[item.status]} · จำนวนครั้งที่งานบันทึก {item.attemptCount}</p>
          {item.status === 'Unknown' && <strong>ไม่ทราบผล อาจมีกระดาษออกแล้ว ห้ามส่งซ้ำอัตโนมัติ</strong>}
          <button type="button" aria-pressed={selected?.receipt.requestId === item.receipt.requestId} onClick={() => setSelection({ owner: read, revision, entry: item })}>ดูครั้งที่พยายามส่งสำเนานี้</button>
        </li>)}</ol>}
        {page.nextCursor && <button type="button" disabled={loadingMore} onClick={() => { void more() }}>{loadingMore ? 'กำลังอ่านสำเนาครัวเพิ่มเติม' : 'อ่านสำเนาครัวเพิ่มเติม'}</button>}
        {selected && page.items.some(item => item.receipt.requestId === selected.receipt.requestId) && <AttemptPanel key={selected.receipt.requestId} read={read} attemptsRead={attemptsRead} branchId={branchId} requestId={requestId} snapshot={snapshot} originalJob={originalJob} lines={lines} entry={selected} />}
      </>}
    </>}
    <p>การอ่านประวัติไม่ขอ PIN ไม่สั่งพิมพ์ และไม่สร้าง audit เพิ่ม สถานะส่งข้อมูลหรือ Completed ไม่ยืนยันว่ากระดาษออกจริง</p>
  </section>
}
export function CashHistoryKitchenReprints(props: Props) { return <Panel key={JSON.stringify([props.branchId, props.requestId, props.snapshot, props.originalJob?.printJobId, props.lines?.map(line => line.orderLineId)])} {...props} /> }

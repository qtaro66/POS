import { historyRead } from './historyRead.ts'
import { TableChangePrint } from './TableChangePrint.tsx'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { createOrderingClient } from '../api/orderingClient.ts'
import { parseTableChangeHistory, type TableChangeSubject, type TableChangePage } from '../api/tableChangeHistoryContracts.ts'

type Props = TableChangeSubject & { read: ReturnType<typeof createOrderingClient>['tableChangeHistory']; print?: ReturnType<typeof createOrderingClient>['tableChangePrint']; attempts?: ReturnType<typeof createOrderingClient>['tableChangePrintAttempts']; copies?: ReturnType<typeof createOrderingClient>['tableChangeCopies']; copyAttempts?: ReturnType<typeof createOrderingClient>['tableChangeCopyAttempts'] }
type SourceProps = { subject: TableChangeSubject; read: Props['read']; print?: Props['print']; attempts?: Props['attempts']; copies?: Props['copies']; copyAttempts?: Props['copyAttempts'] }
function Source({ subject, read, print, attempts, copies, copyAttempts }: SourceProps) {
  const [state, setState] = useState<{ owner: typeof read; page: TableChangePage | null; error: boolean } | null>(null), [busy, setBusy] = useState(true)
  const alive = useRef(true), lock = useRef(false), continuation = useRef<AbortController | null>(null), seen = useRef(new Set<string>())
  useEffect(() => {
    alive.current = true; const abort = new AbortController()
    void historyRead(abort.signal, signal => read(subject, {}, signal)).then(result => { if (abort.signal.aborted) return; if (result.kind !== 'ok') throw new Error(); seen.current.clear(); lock.current = false; setState({ owner: read, page: parseTableChangeHistory(result.value, subject), error: false }); setBusy(false) }).catch(() => { if (!abort.signal.aborted) { setState({ owner: read, page: null, error: true }); setBusy(false) } })
    return () => { alive.current = false; abort.abort(); continuation.current?.abort() }
  }, [read, subject])
  const current = state?.owner === read ? state : null, page = current?.page
  async function more() {
    const cursor = page?.nextCursor; if (!page || !cursor || lock.current) return
    lock.current = true; setBusy(true); const abort = new AbortController(); continuation.current = abort
    try {
      const result = await historyRead(abort.signal, signal => read(subject, { cursor }, signal)); if (!alive.current || abort.signal.aborted) return
      if (result.kind !== 'ok') throw new Error(); const next = parseTableChangeHistory(result.value, subject, { cursor }), prior = page.items.at(-1), first = next.items[0]
      if (seen.current.has(cursor) || next.nextCursor === cursor || next.boundaryVersion !== page.boundaryVersion || next.items.some(item => page.items.some(old => old.requestId === item.requestId || old.transferEventId === item.transferEventId)) || prior && first && (first.tableVersion >= prior.tableVersion || first.destinationTableId !== prior.sourceTableId)) throw new Error()
      seen.current.add(cursor); setState({ owner: read, page: { ...next, items: [...page.items, ...next.items] }, error: false })
    } catch { if (!abort.signal.aborted) setState(old => old?.owner === read ? { ...old, error: true } : old) }
    finally { if (continuation.current === abort) lock.current = false; if (!abort.signal.aborted) setBusy(false) }
  }
  return !current ? <p role="status">กำลังอ่านประวัติเปลี่ยนโต๊ะ</p> : <div aria-busy={busy}>{current.error && <p role="alert">{page ? 'อ่านเพิ่มเติมไม่ได้ คงผลเดิมไว้ กรุณาอ่านใหม่' : 'ยังอ่านประวัติเปลี่ยนโต๊ะไม่ได้ กรุณาอ่านใหม่'}</p>}{page && <><p>อ่านข้อมูลสาขา ณ {page.asOf} · รอบ {page.tableSessionId}</p><p>เรียงตามลำดับบันทึกล่าสุด อ่านใหม่เพื่อรวมข้อมูลที่เพิ่มภายหลัง</p>{page.items.length === 0 ? <p>ไม่พบการเปลี่ยนโต๊ะที่บันทึกสำหรับบิลนี้</p> : <ol className="table-change-history-list">{page.items.map(item => <li key={item.requestId}><h5>โต๊ะ {item.sourceTableId} → {item.destinationTableId}</h5><p>{item.committedAt} · Transfer {item.transferEventId} · คำขอ {item.requestId}</p><p>ผู้ทำรายการ {item.employeeId} · เครื่อง {item.deviceId}</p><p className="cash-history-recorded-text">เหตุผลเดิม: {item.reason}</p><details><summary>ดูรายการตอนเปลี่ยนโต๊ะ {item.lines.length} รายการ</summary>{item.lines.length === 0 ? <p>ตอนเปลี่ยนโต๊ะยังไม่มีรายการที่บันทึก</p> : <ul>{item.lines.map(line => <li key={line.orderLineId}><strong className="cash-history-recorded-text">{line.displayName}</strong><p>จำนวนตอนย้าย {line.quantity} · เลือกแจ้ง {line.productionStationName ?? 'ไม่มีสถานี'} {line.notifyQuantity}</p>{line.comment !== null && <p className="cash-history-recorded-text">หมายเหตุเดิม: {line.comment}</p>}{line.options.map((o, i) => <p key={i} className="cash-history-recorded-text">{o.displayName} ×{o.quantityPerItem} ต่อหน่วย</p>)}</li>)}</ul>}</details>{print && attempts && <TableChangePrint subject={subject} transfer={item} read={print} attempts={attempts} copies={copies} copyAttempts={copyAttempts} />}</li>)}</ol>}{page.nextCursor && <button type="button" disabled={busy || !!current.error} onClick={() => { void more() }}>อ่านประวัติเปลี่ยนโต๊ะเพิ่มเติม</button>}</>}</div>
}
export function TableChangeHistory(props: Props) {
  const subject = useMemo((): TableChangeSubject => props.kind === 'CashSale' ? { kind: 'CashSale', detail: props.detail } : { kind: 'CancelledBill', detail: props.detail }, [props.kind, props.detail])
  const [revision, setRevision] = useState(0)
  return <section aria-label={`ประวัติเปลี่ยนโต๊ะ${props.kind === 'CashSale' ? 'ของบิลเงินสด' : 'ของบิลยกเลิก'}`}><h4>เปลี่ยนโต๊ะในรอบเดิม</h4><p>อ่านอย่างเดียว แสดงรายการที่บันทึกตอนเปลี่ยนโต๊ะ ไม่ใช่รายการหรือยอดเงินปัจจุบัน และไม่ยืนยันผลพิมพ์</p><button type="button" onClick={() => setRevision(n => n + 1)}>อ่านประวัติเปลี่ยนโต๊ะใหม่</button><Source key={JSON.stringify([subject, revision])} subject={subject} read={props.read} print={props.print} attempts={props.attempts} copies={props.copies} copyAttempts={props.copyAttempts} /></section>
}

import { historyRead } from './historyRead.ts'
import { CashTransferPrint } from './CashTransferPrint.tsx'
import { useEffect, useRef, useState } from 'react'
import type { createOrderingClient } from '../api/orderingClient.ts'
import type { CashHistoryDetail } from '../api/cashHistoryContracts.ts'
import { parseCashTransfers, type CashTransferPage } from '../api/cashTransferContracts.ts'
function Source({ read, subject, printRead, attemptsRead, copiesRead, copyAttemptsRead }: { read: ReturnType<typeof createOrderingClient>['cashTransfers']; subject: CashHistoryDetail; printRead?: ReturnType<typeof createOrderingClient>['cashTransferPrint']; attemptsRead?: ReturnType<typeof createOrderingClient>['cashTransferPrintAttempts']; copiesRead?: ReturnType<typeof createOrderingClient>['cashTransferCopies']; copyAttemptsRead?: ReturnType<typeof createOrderingClient>['cashTransferCopyAttempts'] }) {
  const [state, setState] = useState<{ owner: typeof read; page: CashTransferPage | null; error: string } | null>(null), [busy, setBusy] = useState(true)
  const alive = useRef(true), lock = useRef(false), continuation = useRef<AbortController | null>(null), seen = useRef(new Set<string>())
  useEffect(() => {
    alive.current = true; const abort = new AbortController()
    void historyRead(abort.signal, signal => read(subject, {}, signal)).then(result => { if (abort.signal.aborted) return; if (result.kind !== 'ok') throw new Error(); seen.current.clear(); lock.current = false; setState({ owner: read, page: parseCashTransfers(result.value, subject, {}), error: '' }); setBusy(false) }).catch(() => { if (!abort.signal.aborted) { setState({ owner: read, page: null, error: 'ยังอ่านหลักฐานการย้ายของธุรกรรมเงินสดไม่ได้ กรุณาอ่านใหม่' }); setBusy(false) } })
    return () => { alive.current = false; abort.abort(); continuation.current?.abort() }
  }, [read, subject])
  const current = state?.owner === read ? state : null, page = current?.page
  async function more() {
    const cursor = page?.nextCursor; if (!page || !cursor || lock.current) return
    lock.current = true; setBusy(true); const abort = new AbortController(); continuation.current = abort
    try {
      const result = await historyRead(abort.signal, signal => read(subject, { cursor }, signal)); if (!alive.current || abort.signal.aborted) return
      if (result.kind !== 'ok') throw new Error(); const next = parseCashTransfers(result.value, subject, {})
      if (next.paymentPendingVersion !== page.paymentPendingVersion || seen.current.has(cursor) || next.nextCursor === cursor || next.items.some(item => page.items.some(old => old.transferRequestId === item.transferRequestId))) throw new Error()
      seen.current.add(cursor); setState({ owner: read, page: { ...next, items: [...page.items, ...next.items] }, error: '' })
    } catch { if (!abort.signal.aborted) setState(old => old?.owner === read ? { ...old, error: 'อ่านหลักฐานการย้ายเพิ่มเติมไม่ได้ คงผลเดิมไว้ กรุณาอ่านใหม่' } : old) }
    finally { if (continuation.current === abort) lock.current = false; if (!abort.signal.aborted) setBusy(false) }
  }
  return !current ? <p role="status">กำลังอ่านหลักฐานการย้าย</p> : <div aria-busy={busy}>{current.error && <p role="alert">{current.error}</p>}{page && <>{page.items.length === 0 ? <p>ไม่พบหลักฐานการย้ายที่เกี่ยวข้องในข้อมูลสาขาที่อ่านได้</p> : <ol className="cancelled-transfers-list">{page.items.map(item => <li key={item.transferRequestId}><p>{item.direction === 'Outgoing' ? 'ย้ายออก' : 'ย้ายเข้า'} · โต๊ะเดิม {item.sourceTableId} → {item.destinationTableId} · {item.committedAt}</p><p>รอบต้นทาง {item.sourceSessionId} · รอบปลายทาง {item.destinationSessionId}</p><p>ผู้ทำรายการ {item.employeeId} · เครื่อง {item.deviceId} · คำขอย้าย {item.transferRequestId}</p><p className="cash-history-recorded-text">เหตุผลเดิม: {item.reason}</p><details><summary>ดูรายการที่ย้าย {item.lines.length} รายการ</summary><ul>{item.lines.map(line => <li key={line.sourceOrderLineId}><strong className="cash-history-recorded-text">{line.displayName}</strong><p>จำนวนก่อนย้าย {line.availableQuantity} · ย้าย {line.movedQuantity} · เหลือต้นทาง {line.remainingQuantity} · แจ้งครัว {line.notifyQuantity}</p><p>รหัสต้นทาง {line.sourceOrderLineId} → {line.destinationOrderLineId} · {line.fulfillmentType === 'DineIn' ? 'ทานที่ร้าน' : 'กลับบ้าน'}</p>{line.comment !== null && <p className="cash-history-recorded-text">หมายเหตุเดิม: {line.comment}</p>}{line.options.map((option, index) => <p key={index} className="cash-history-recorded-text">{option.displayName} ×{option.quantityPerItem} ต่อหน่วย</p>)}</li>)}</ul></details>{printRead && attemptsRead && <CashTransferPrint subject={subject} transfer={item} read={printRead} attempts={attemptsRead} copies={copiesRead} copyAttempts={copyAttemptsRead} />}</li>)}</ol>}{page.nextCursor && <button type="button" disabled={busy || !!current.error} onClick={() => { void more() }}>อ่านหลักฐานการย้ายเพิ่มเติม</button>}</>}</div>
}
export function CashTransfers({ read, subject, printRead, attemptsRead, copiesRead, copyAttemptsRead }: { read: ReturnType<typeof createOrderingClient>['cashTransfers']; subject: CashHistoryDetail; printRead?: ReturnType<typeof createOrderingClient>['cashTransferPrint']; attemptsRead?: ReturnType<typeof createOrderingClient>['cashTransferPrintAttempts']; copiesRead?: ReturnType<typeof createOrderingClient>['cashTransferCopies']; copyAttemptsRead?: ReturnType<typeof createOrderingClient>['cashTransferCopyAttempts'] }) {
  const [revision, setRevision] = useState(0)
  return <section aria-label="ประวัติการย้ายของธุรกรรมเงินสด"><h4>หลักฐานการย้ายรายการที่บันทึก</h4><p>อ่านอย่างเดียว แสดงข้อมูลตอนย้าย ไม่ใช่จำนวนคงเหลือหรือยอดเงินปัจจุบัน และไม่ยืนยันผลพิมพ์ใบแจ้งย้าย</p><button type="button" onClick={() => setRevision(v => v + 1)}>อ่านหลักฐานการย้ายใหม่</button><Source key={JSON.stringify([subject, revision])} read={read} subject={subject} printRead={printRead} attemptsRead={attemptsRead} copiesRead={copiesRead} copyAttemptsRead={copyAttemptsRead} /></section>
}

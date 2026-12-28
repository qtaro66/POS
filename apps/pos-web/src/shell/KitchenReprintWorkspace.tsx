import { useKitchenReprintRecovery, type KitchenReprintPort } from './useKitchenReprintRecovery.ts'
import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { KitchenReprintTarget } from '../api/kitchenReprintContracts.ts'
import { createKitchenReprintJournal } from '../ordering/kitchenReprintRecovery.ts'
import type { CashHistoryProductionItem, CashHistoryProductionLine } from '../api/cashHistoryProductionContracts.ts'
import type { CashHistoryPrintJob } from '../api/cashHistoryPrintContracts.ts'

export type { KitchenReprintPort } from './useKitchenReprintRecovery.ts'

type Journal = ReturnType<typeof createKitchenReprintJournal>
interface Selection { target: KitchenReprintTarget; snapshot: CashHistoryProductionItem; line: CashHistoryProductionLine }
interface Actions { blocked: boolean; select(value: Selection): void; cancel(target: KitchenReprintTarget): void }
const ReprintActions = createContext<Actions | null>(null)
const messages = { PrintQueued: 'รอส่งงานพิมพ์', Dispatching: 'กำลังส่ง', PrintDispatched: 'ส่งข้อมูลแล้ว ไม่ใช่การยืนยันว่ากระดาษออก', Failed: 'ล้มเหลวก่อนเริ่มส่ง', Unknown: 'ไม่ทราบผล อาจมีกระดาษออกแล้ว ห้ามส่งซ้ำอัตโนมัติ', Completed: 'Completed ตามข้อมูลที่บันทึก' }

function Confirmation({ selection, busy, blocked, error, submit, close }: {
  selection: Selection; busy: boolean; blocked: boolean; error: string
  submit(reason: string, pin: string): void; close(): void
}) {
  const [pin, setPin] = useState(''), [reason, setReason] = useState('')
  const reasonId = useId(), pinId = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [])
  const { snapshot, line } = selection
  function send(event: FormEvent) { event.preventDefault(); if (blocked) return; const entered = pin; setPin(''); submit(reason, entered) }
  return <form aria-label="ยืนยันสำเนาครัวทีละรายการ" onSubmit={send} className="cash-history-reprint-confirmation">
    <h4 ref={heading} tabIndex={-1}>สำเนา / พิมพ์ซ้ำ</h4><p>พิมพ์เฉพาะรายการเดิมนี้ไปสถานีเดิม ไม่เปลี่ยนออเดอร์หรือยอดชำระ</p>
    <p className="cash-history-recorded-text">{line.displayName} · จำนวนตอนส่ง {line.quantity} · {line.fulfillmentType === 'DineIn' ? 'ทานที่ร้าน' : 'กลับบ้าน'}</p>
    <p>โต๊ะตอนส่ง {snapshot.tableId} · สถานีเดิม {snapshot.productionStationId}</p>
    {line.options.map((option, index) => <p key={index} className="cash-history-recorded-text">+ {option.displayName} ×{option.quantityPerItem} ต่อหน่วย</p>)}
    {line.comment !== null && <p className="cash-history-recorded-text">หมายเหตุเดิม: {line.comment}</p>}
    <label htmlFor={reasonId}>เหตุผลพิมพ์ครัวซ้ำ</label><textarea id={reasonId} required maxLength={4096} disabled={blocked} value={reason} onChange={e => setReason(e.target.value)} />
    <label htmlFor={pinId}>PIN ผู้มีสิทธิ์พิมพ์ครัวซ้ำ</label><input id={pinId} type="password" autoComplete="off" inputMode="numeric" required maxLength={128} disabled={blocked} value={pin} onChange={e => setPin(e.target.value)} />
    <p>ยืนยันสิทธิ์เฉพาะรายการนี้ทุกครั้ง โดยไม่เปลี่ยนพนักงานที่เข้าสู่ระบบ</p>
    {error && <p role="alert">{error}</p>}
    <button type="submit" disabled={blocked || !pin || !reason.trim()}>ยืนยันพิมพ์สำเนารายการนี้</button>
    <button type="button" disabled={busy} onClick={() => { setPin(''); close() }}>ปิดการยืนยันพิมพ์ซ้ำ</button>
  </form>
}

function Connected({ port, children, journal: suppliedJournal }: { port: KitchenReprintPort; children: ReactNode; journal?: Journal }) {
  const journal = useMemo(() => suppliedJournal ?? createKitchenReprintJournal(port.kitchenReprintScope), [suppliedJournal, port.kitchenReprintScope])
  const [selection, setSelection] = useState<Selection | null>(null)
  const recovery = useKitchenReprintRecovery(port, journal)
  const { view, busy, blocked, cleanup, action } = recovery
  const pending = view.kind === 'pending' ? view.entry : null
  const receipt = view.kind === 'accepted' ? view.receipt : null
  const status = view.kind === 'accepted' ? view.status : null
  const actions: Actions = {
    blocked,
    select(value) { if (!blocked) { recovery.dismiss(); setSelection(value) } },
    cancel(target) {
      recovery.cancelPreparation(target)
      setSelection(value => value?.target === target ? null : value)
    },
  }
  return <ReprintActions.Provider value={actions}>
    <section aria-label="สถานะพิมพ์ครัวซ้ำ" className="cash-history-reprint-status" aria-busy={busy}>
      {action === 'local' && <p role="status">กำลังอ่านคำขอพิมพ์ซ้ำที่ค้างอยู่</p>}
      {action === 'status' && <p role="status">กำลังตรวจสถานะพิมพ์ครัวซ้ำ</p>}
      {receipt && <><h3>สาขารับคำขอพิมพ์สำเนาแล้ว</h3><p>รายการ {receipt.orderLineId} · สถานีเดิม {receipt.productionStationId}</p><p>คำขอพิมพ์ซ้ำ {receipt.requestId}</p><p>งานสำเนา {receipt.reprintPrintJobId}</p><p>ข้อมูลนี้ไม่ยืนยันว่ากระดาษออกจริง</p></>}
      {status && <p role="status">{messages[status.status]} · จำนวนครั้งที่งานบันทึก {status.attemptCount}</p>}
      {pending && <p>มีคำขอพิมพ์ซ้ำรอตรวจผล {pending.commandRequestId} · รายการ {pending.target.orderLineId}</p>}
      {!busy && view.error && !selection && <p role="alert">{view.error}</p>}
      {action === 'cleanup' && <p role="status">กำลังปรับข้อมูลคำขอพิมพ์ครัวซ้ำในเครื่อง</p>}
      {cleanup && !busy && <p role="alert">ยังปรับข้อมูลกู้สถานะในเครื่องไม่ได้ กรุณาตรวจสถานะเดิมก่อนทำรายการใหม่</p>}
      {(view.kind === 'blocked' || cleanup) && <button type="button" disabled={busy} onClick={() => {
        setSelection(null); recovery.reread()
      }}>อ่านคำขอพิมพ์ครัวซ้ำในเครื่องอีกครั้ง</button>}
      {(pending || receipt) && <button type="button" disabled={busy} onClick={recovery.inspect}>ตรวจสถานะพิมพ์ครัวซ้ำ</button>}
      {receipt && !cleanup && <button type="button" disabled={busy} onClick={recovery.dismiss}>ปิดสถานะสำเนา</button>}
      {selection && <Confirmation key={JSON.stringify(selection.target)} selection={selection} busy={busy} blocked={blocked} error={busy ? '' : view.error ?? ''}
        submit={(reason, pin) => recovery.submit(selection.target, reason, pin, () => setSelection(null))}
        close={() => { setSelection(null); recovery.dismiss() }} />}
    </section>
    {children}
  </ReprintActions.Provider>
}

export function KitchenReprintWorkspace({ port, children, journal }: { port?: KitchenReprintPort; children: ReactNode; journal?: Journal }) {
  const [owner, setOwner] = useState({ port, journal, revision: 0 })
  if (owner.port !== port || owner.journal !== journal) setOwner({ port, journal, revision: owner.revision + 1 })
  return port ? <Connected key={JSON.stringify([port.kitchenReprintScope, owner.revision])} port={port} journal={journal}>{children}</Connected> : <>{children}</>
}

export function KitchenReprintAction({ requestId, snapshot, line, job }: { requestId: string; snapshot: CashHistoryProductionItem; line: CashHistoryProductionLine; job: CashHistoryPrintJob }) {
  const actions = useContext(ReprintActions)
  const target = useMemo<KitchenReprintTarget>(() => ({ cashRequestId: requestId, snapshotId: snapshot.snapshotId, orderLineId: line.orderLineId, originalPrintJobId: job.printJobId,
    tableSessionId: snapshot.tableSessionId, orderBatchId: snapshot.orderBatchId, productionStationId: snapshot.productionStationId }), [requestId, snapshot, line.orderLineId, job.printJobId])
  const cancel = useRef(actions?.cancel)
  useEffect(() => { cancel.current = actions?.cancel }, [actions?.cancel])
  useEffect(() => () => cancel.current?.(target), [target])
  if (!actions) return null
  return <div><p className="cash-history-recorded-text">{line.displayName} · จำนวนตอนส่ง {line.quantity}</p><button type="button" disabled={actions.blocked} onClick={() => actions.select({ target, snapshot, line })}>🔒 พิมพ์ครัวซ้ำรายการนี้</button>{actions.blocked && <p>ตรวจผลหรือปิดสถานะคำขอเดิมก่อนเริ่มรายการใหม่</p>}</div>
}

import { ClosingReportWorkspace, type ClosingReportFocus } from './ClosingReportWorkspace.tsx'
import { StoreShiftTimeline } from './StoreShiftTimeline.tsx'
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { parseStoreLifecycleRecovery, readClosingBlockedTables, type StoreLifecycleState, type StoreOperation } from '../api/storeLifecycleContracts.ts'
import type { OrderingReadClient } from '../ordering/readController.ts'
import { boundedRead } from './systemReadDeadline.ts'
import { useStoreCurrent } from './useStoreCurrent.ts'
import { useStorePending } from './useStorePending.ts'
import './StoreShiftWorkspace.css'

type Port = Required<Pick<OrderingReadClient, 'storeLifecycleCurrent' | 'storeLifecycleCommand'>> & Pick<OrderingReadClient, 'storeLifecycleRequestStatus' | 'retireStoreLifecycleRequest' | 'storeLifecycleWorkspace' | 'storeShiftClosing' | 'closingReportQueueStatus' | 'closingReports' | 'closingReportDetail' | 'closingReportDelivery'>
const labels: Record<StoreOperation, string> = { OpenStore: 'เปิดร้าน', OpenShift: 'เปิดกะ', CloseShift: 'ปิดกะ', CloseStore: 'ปิดร้าน' }
const money = (amount: number) => amount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

type Props = { port: Port; storageKey: string; onAccepted?: () => void; onLock?: () => void }

export function StoreShiftWorkspace(props: Props) {
  const { port, storageKey } = props
  const [owner, setOwner] = useState({ port, storageKey, revision: 0 })
  // The shell rebuilds the port object on render. Only a new lifecycle client or storage scope owns a new visit.
  if (owner.storageKey !== storageKey || owner.port.storeLifecycleCurrent !== port.storeLifecycleCurrent ||
      owner.port.storeLifecycleRequestStatus !== port.storeLifecycleRequestStatus ||
      owner.port.storeLifecycleCommand !== port.storeLifecycleCommand ||
      owner.port.retireStoreLifecycleRequest !== port.retireStoreLifecycleRequest) {
    setOwner({ port, storageKey, revision: owner.revision + 1 })
  }
  return <StoreShiftVisit key={owner.revision} {...props} />
}

function StoreShiftVisit({ port, storageKey, onAccepted, onLock }: Props) {
  function notifyAccepted() { try { onAccepted?.() } catch { /* Status refresh must not change the accepted command outcome. */ } }
  const { state, phase, refreshing, refreshCurrent, acceptCurrent } = useStoreCurrent(port.storeLifecycleCurrent)
  const [operation, setOperation] = useState<StoreOperation | null>(null)
  const [cash, setCash] = useState('')
  const [retirement, setRetirement] = useState(false)
  const [message, setMessage] = useState('')
  const journal = useStorePending(storageKey)
  const { pending, storageError } = journal
  const [reportRefreshKey, setReportRefreshKey] = useState(0)
  const [reportFocus, setReportFocus] = useState<ClosingReportFocus | null>(null)
  const [action, setAction] = useState<'lookup' | 'write' | null>(null)
  const busy = action !== null || refreshing
  const inFlight = useRef(false)
  const owner = useRef<AbortController | null>(null)
  const reportBrowser = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (reportFocus) reportBrowser.current?.querySelector<HTMLElement>('#closing-report-workspace-title')?.focus()
  }, [reportFocus])
  const dialog = useRef<HTMLDialogElement>(null)
  const retirementDialog = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const visit = new AbortController()
    owner.current = visit
    return () => visit.abort()
  }, [])

  useEffect(() => {
    if (operation && dialog.current && !dialog.current.open) dialog.current.showModal()
  }, [operation])

  useEffect(() => {
    if (retirement && retirementDialog.current && !retirementDialog.current.open) retirementDialog.current.showModal()
  }, [retirement])

  function resolveRecovery(body: unknown) {
    if (!pending) return
    const recovery = parseStoreLifecycleRecovery(body, pending)
    if (recovery.status === 'NotFound') {
      if (!journal.stillPending()) return
      setMessage('ยังไม่พบผลคำขอ คำขอเดิมยังคงอยู่ กรุณาตรวจสอบอีกครั้งหรือยกเลิกผ่านสาขา')
      return
    }
    journal.finish(pending)
    setOperation(null)
    setRetirement(false)
    const recoveredClose = recovery.status === 'Completed' &&
      (pending.operation === 'CloseShift' || pending.operation === 'CloseStore') ? recovery.result?.closing : null
    const closeSummary = recoveredClose ? ' · ยอดนับจริง ' +
      (recoveredClose.actualCashAmount === null ? 'ไม่ได้กระทบยอด' : money(recoveredClose.actualCashAmount) + ' บาท') +
      ' · ผลต่าง ' + (recoveredClose.cashDifference === null ? 'ไม่ได้กระทบยอด' : money(recoveredClose.cashDifference) + ' บาท') : ''
    setMessage(recovery.status === 'Completed' ? 'สาขาบันทึกคำขอเดิมแล้ว' + closeSummary : 'สาขายืนยันยกเลิกคำขอที่ยังไม่บันทึกแล้ว')
    if (recovery.status === 'Completed') { setReportRefreshKey(previous => previous + 1); notifyAccepted() }
    refreshCurrent()
  }

  async function inspectPending() {
    const signal = owner.current?.signal
    const inspect = port.storeLifecycleRequestStatus
    if (!signal || signal.aborted || !pending || !inspect || busy || inFlight.current || storageError || !journal.stillPending()) return
    inFlight.current = true
    setAction('lookup')
    setMessage('')
    try {
      const result = await boundedRead(signal, request => inspect(pending, request))
      if (signal.aborted) return
      if ('status' in result && result.status === 200) resolveRecovery(result.body)
      else setMessage('ยังตรวจสอบผลคำขอไม่ได้ คำขอเดิมยังคงอยู่')
    } catch { if (!signal.aborted) setMessage('ยังตรวจสอบผลคำขอไม่ได้ คำขอเดิมยังคงอยู่') }
    finally { inFlight.current = false; if (!signal.aborted) setAction(null) }
  }

  async function retirePending(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const signal = owner.current?.signal
    if (!signal || signal.aborted || !pending || !port.retireStoreLifecycleRequest || busy || inFlight.current || storageError) return
    const pinInput = event.currentTarget.elements.namedItem('pin') as HTMLInputElement
    const pin = pinInput.value
    pinInput.value = ''
    if (!journal.stillPending()) return
    inFlight.current = true
    setAction('write')
    try {
      const result = await port.retireStoreLifecycleRequest(pending, pin)
      if (signal.aborted) return
      if ('status' in result && result.status === 200) resolveRecovery(result.body)
      else setMessage('สาขายังไม่ยืนยันการยกเลิก คำขอเดิมยังคงอยู่ กรุณาตรวจสอบ PIN หรือเชื่อมต่ออีกครั้ง')
    } catch { if (!signal.aborted) setMessage('สาขายังไม่ยืนยันการยกเลิก คำขอเดิมยังคงอยู่') }
    finally { inFlight.current = false; if (!signal.aborted) setAction(null) }
  }
  function refresh() {
    if (busy || inFlight.current) return
    setReportRefreshKey(previous => previous + 1)
    refreshCurrent()
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const signal = owner.current?.signal
    if (!signal || signal.aborted || !operation || busy || inFlight.current || storageError) return
    const form = event.currentTarget
    const pinInput = form.elements.namedItem('pin') as HTMLInputElement
    const pin = pinInput.value
    pinInput.value = ''
    const amount = cash.trim() === '' ? null : Number(cash)
    if (!pending && (amount !== null && (!Number.isFinite(amount) || amount < 0 || Math.round(amount * 100) / 100 !== amount) ||
        (operation === 'OpenStore' || operation === 'CloseStore') && amount === null)) return
    const wasPending = pending !== null
    const command = pending ?? {
      requestId: crypto.randomUUID(),
      storeSessionId: operation === 'OpenStore' ? crypto.randomUUID() : state!.storeSessionId,
      shiftId: operation === 'OpenStore' || operation === 'OpenShift' ? crypto.randomUUID() : state!.activeShiftId!,
      operation, cashAmount: amount,
    }
    if (!journal.stage(command)) return
    inFlight.current = true
    setAction('write')
    try {
      const result = await port.storeLifecycleCommand(command, pin)
      if (signal.aborted) return
      if ('status' in result && result.status === 200) {
        notifyAccepted()
        setReportRefreshKey(previous => previous + 1)
        if (wasPending) refreshCurrent()
        else acceptCurrent(result.body as StoreLifecycleState)
        journal.finish(command)
        setMessage(labels[command.operation] + 'สำเร็จ')
        setOperation(null)
      } else {
        if (!wasPending && 'status' in result && [400, 401, 403, 409].includes(result.status)) {
          journal.finish(command)
        }
        const blocked = 'status' in result && result.status === 409 ? readClosingBlockedTables(result.body) : null
        setMessage(blocked ? 'ยังปิดกะหรือร้านไม่ได้ มีรายการชำระบางส่วนที่โต๊ะ ' + blocked.map(table => table.tableId).join(', ') + ' กรุณาแก้รายการจากเมนูโต๊ะก่อนยืนยันอีกครั้ง' :
          'status' in result && result.status === 401 ? 'PIN ไม่ถูกต้องหรือพนักงานไม่ Active กรุณายืนยันคำขอเดิมอีกครั้ง' :
          'status' in result && result.status === 403 ? 'พนักงานหรือเครื่องไม่มีสิทธิ์ดำเนินการ กรุณายืนยันคำขอเดิม' :
          'status' in result && result.status === 409 ? 'คำขอขัดแย้งกับสถานะสาขา กรุณาตรวจสอบสถานะและใช้ PIN ผู้ยืนยันเดิม' :
          'ยังยืนยันผลจากสาขาไม่ได้ กรุณาส่งคำขอเดิมซ้ำด้วย PIN ผู้ยืนยันเดิม')
      }
    } catch {
      if (!signal.aborted) setMessage('ยังยืนยันผลจากสาขาไม่ได้ กรุณาส่งคำขอเดิมซ้ำด้วย PIN ผู้ยืนยันเดิม')
    } finally {
      inFlight.current = false
      if (!signal.aborted) setAction(null)
    }
  }

  function rereadPending() {
    if (busy || inFlight.current || !storageError) return
    const next = journal.reread()
    if (next.blocked) return
    setOperation(null); setRetirement(false); setCash('')
    if (!journal.resolved || next.pending) setMessage('')
    refresh()
  }

  function open(next: StoreOperation) { setCash(''); setMessage(''); setOperation(next) }
  const active = state && !state.isClosed && state.activeShiftId
  const closing = state?.closing
  return <section className="store-workspace" aria-labelledby="store-title" aria-busy={busy || phase === 'loading'}>
    <header className="page-header"><h2 id="store-title">ร้านและกะ</h2><button className="refresh-button" onClick={refresh} disabled={busy}>ตรวจสอบสถานะร้าน</button></header>
    {phase === 'loading' && <p role="status">กำลังอ่านสถานะร้าน</p>}
    {phase === 'unavailable' && <p role="alert">ยังอ่านสถานะร้านไม่ได้ กรุณาตรวจสอบสถานะอีกครั้ง</p>}
    {phase === 'ready' && <section className="panel store-state">
      <h3>{!state || state.isClosed ? 'ร้านปิด' : active ? 'ร้านเปิด · มีกะเปิดอยู่' : 'ร้านเปิด · ระหว่างกะ'}</h3>
      {state && <dl><div><dt>Business Date</dt><dd>{state.businessDate}</dd></div><div><dt>เงินสดตั้งต้นร้าน</dt><dd>{money(state.openingCashAmount)} บาท</dd></div>
        <div><dt>กะปัจจุบัน</dt><dd>{state.activeShiftId ?? 'ไม่มีกะเปิดอยู่'}</dd></div></dl>}
      {closing && <div className="store-closing"><h3>{closing.closesStore ? 'ผลปิดร้านล่าสุด' : 'ผลปิดกะล่าสุด'}</h3>
        <dl><div><dt>ยอดที่ควรมี</dt><dd>{money(closing.expectedCashAmount)} บาท</dd></div>
          <div><dt>ยอดนับจริง</dt><dd>{closing.actualCashAmount === null ? 'ไม่ได้กระทบยอด' : money(closing.actualCashAmount) + ' บาท'}</dd></div>
          <div><dt>ผลต่าง</dt><dd>{closing.cashDifference === null ? 'ไม่ได้กระทบยอด' : money(closing.cashDifference) + ' บาท'}</dd></div>
          <div><dt>ผู้ยืนยัน</dt><dd>{closing.context.employeeId}</dd></div></dl></div>}
    </section>}
    <div ref={reportBrowser}><ClosingReportWorkspace port={port} scopeKey={storageKey} refreshKey={reportRefreshKey} focus={reportFocus} /></div>
    {phase === 'ready' && <StoreShiftTimeline port={port} sourceState={state} onLock={onLock}
      onOpenReport={port.closingReports ? (source, trigger) => {
        setReportFocus(previous => ({
          storeSessionId: source.store.storeSessionId, shiftId: source.shift.shiftId, revision: (previous?.revision ?? 0) + 1,
          timeline: source,
          returnToShift: () => {
            if (trigger.isConnected) trigger.focus()
            else document.getElementById('store-timeline-title')?.focus()
          },
        }))
      } : undefined} />}
    {message && <p role="status">{message}</p>}
    {action === 'lookup' && <p role="status">กำลังตรวจสอบผลคำขอร้านและกะ</p>}
    {storageError && <div className="store-pending"><p role="alert">ข้อมูลคำขอในเครื่องยังไม่พร้อม กรุณาตรวจสอบก่อนดำเนินการต่อ</p>
      <button disabled={busy} onClick={rereadPending}>อ่านคำขอร้านและกะในเครื่องอีกครั้ง</button></div>}
    {pending && <div className="store-pending"><p>มีคำขอ{labels[pending.operation]}ที่ต้องตรวจสอบผล ใช้ PIN ผู้ยืนยันเดิมเพื่อส่งคำขอเดิมซ้ำ</p>
      <button disabled={busy || storageError} onClick={() => { setCash(pending.cashAmount === null ? '' : String(pending.cashAmount)); setOperation(pending.operation) }}>ยืนยันคำขอเดิม</button>
      {port.storeLifecycleRequestStatus && <button disabled={busy || storageError} onClick={() => { void inspectPending() }}>ตรวจสอบผลคำขอ</button>}
      {port.retireStoreLifecycleRequest && <button disabled={busy || storageError} onClick={() => { setMessage(''); setRetirement(true) }}>ยกเลิกคำขอที่ยังไม่บันทึก</button>}
    </div>}
    {phase === 'ready' && !pending && !storageError && <footer className="store-actions">
      {!state || state.isClosed ? <button disabled={busy} onClick={() => open('OpenStore')}>เปิดร้าน</button> :
        active ? <><button disabled={busy} onClick={() => open('CloseShift')}>ปิดกะ</button><button disabled={busy} onClick={() => open('CloseStore')}>ปิดร้าน</button></> :
          <button disabled={busy} onClick={() => open('OpenShift')}>เปิดกะ</button>}
    </footer>}
    {operation && !storageError && <dialog ref={dialog} className="store-dialog" aria-labelledby="store-operation-title" onCancel={event => { if (busy) event.preventDefault(); else setOperation(null) }}>
      <form onSubmit={event => { void submit(event) }}>
        <h2 id="store-operation-title">{labels[operation]}</h2>
        {onLock && <button type="button" className="refresh-button" aria-label="ล็อกหน้าจอจากหน้าต่างร้านและกะ" onClick={onLock}>ล็อกหน้าจอ</button>}
        <p>{operation === 'CloseShift' ? 'ปิดกะนี้โดยร้านยังเปิดอยู่ ยอดนับจริงเว้นว่างได้' : operation === 'CloseStore' ? 'ปิดกะสุดท้ายและปิดร้าน ต้องระบุยอดนับจริงแม้เป็น 0' :
          operation === 'OpenStore' ? 'เปิดร้านพร้อมกะแรก ระบุเงินสดตั้งต้นร้าน' : 'เปิดกะถัดไป เงินตั้งต้นกะเป็นข้อมูลส่งมอบและไม่เปลี่ยนยอดสะสมของร้าน'}</p>
        <label>{operation === 'CloseShift' || operation === 'CloseStore' ? 'ยอดเงินสดนับจริง' : 'เงินสดตั้งต้น'}
          <input type="number" min="0" step="0.01" value={cash} onChange={event => setCash(event.target.value)} readOnly={!!pending} required={operation === 'OpenStore' || operation === 'CloseStore'} /></label>
        {(operation === 'CloseShift' || operation === 'CloseStore') && <p>ตรวจสอบยอดนับจริง {cash === '' ? 'ไม่ได้กระทบยอด' : cash + ' บาท'} เมื่อยืนยันแล้วจะแก้ไขไม่ได้</p>}
        <label>ยืนยัน PIN<input name="pin" type="password" autoComplete="off" inputMode="numeric" required disabled={busy} /></label>
    {message && <p role="status">{message}</p>}
        <div className="store-dialog-actions"><button type="button" disabled={busy} onClick={() => setOperation(null)}>กลับ</button><button disabled={busy}>ยืนยัน{labels[operation]}</button></div>
      </form>
    </dialog>}
    {retirement && pending && <dialog ref={retirementDialog} className="store-dialog" aria-labelledby="store-retirement-title"
      onCancel={event => { if (busy) event.preventDefault(); else setRetirement(false) }}>
      <form onSubmit={event => { void retirePending(event) }}>
        <h2 id="store-retirement-title">ยกเลิกคำขอที่ยังไม่บันทึก</h2>
        {onLock && <button type="button" className="refresh-button" aria-label="ล็อกหน้าจอจากหน้าต่างยกเลิกคำขอ" onClick={onLock}>ล็อกหน้าจอ</button>}
        <p>สาขาจะตรวจผลคำขอเดิมก่อน หากบันทึกแล้วจะแสดงผลเดิม หากยังไม่บันทึกจะยกเลิกและป้องกันการส่งคำขอเดิมซ้ำ</p>
        <p>คำขอ{labels[pending.operation]} · จำนวนเงิน {pending.cashAmount === null ? 'ไม่ได้ระบุ' : money(pending.cashAmount) + ' บาท'}</p>
        <label>ยืนยัน PIN<input name="pin" type="password" autoComplete="off" inputMode="numeric" required disabled={busy} /></label>
    {message && <p role="status">{message}</p>}
        <div className="store-dialog-actions"><button type="button" disabled={busy} onClick={() => setRetirement(false)}>กลับ</button><button disabled={busy}>ยืนยันยกเลิกคำขอ</button></div>
      </form>
    </dialog>}  </section>
}

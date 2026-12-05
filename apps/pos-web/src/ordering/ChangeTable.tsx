import { useEffect, useMemo, useRef, useState } from 'react'
import { isCloseTableReason } from '../api/orderingClient.ts'
import type { SessionDetail } from '../api/orderingContracts.ts'
import { createCommandJournal, type JournalEntry } from './commandJournal.ts'
import { createCommandRecovery } from './commandRecovery.ts'
import type { OrderingEntryPort } from './OrderEntryWorkspace.tsx'
import { TransferNoticeStatus } from './TransferNoticeStatus.tsx'
import { createTransferNoticeReferenceStore, type TransferNoticeReference } from './transferNoticeReference.ts'

/** Global recovery keeps the original session/command binding after a move or reload. */
export function ChangeTable({ port, detail, refresh, refreshVersion = 0 }: { port: OrderingEntryPort; detail: SessionDetail | null; refresh: () => void; refreshVersion?: number }) {
  const { client, factory } = port
  const recovery = useMemo(() => createCommandRecovery(client, createCommandJournal(factory)), [client, factory])
  const [entries, setEntries] = useState<readonly JournalEntry[]>([])
  const [loaded, setLoaded] = useState(false), [busy, setBusy] = useState(false)
  const [floor, setFloor] = useState<{ key: string; tables: Awaited<ReturnType<typeof client.availableTables>> }>()
  const [destination, setDestination] = useState(''), [reason, setReason] = useState('')
  const [confirm, setConfirm] = useState<string>(), [message, setMessage] = useState(''), [retry, setRetry] = useState<string>()
  const owner = useRef<typeof recovery | null>(recovery), lock = useRef(false)
  const references = useMemo(() => createTransferNoticeReferenceStore({ ...client.scope, employeeId: client.employeeId }), [client])
  const [lastMove, setLastMove] = useState<{ key: string; value: TransferNoticeReference | null }>(() => ({ key: references.key, value: references.load() }))
  const [referenceWarning, setReferenceWarning] = useState(false)
  const reference = lastMove.key === references.key ? lastMove.value : null
  const activeLines = detail?.batches.flatMap(batch => batch.lines).filter(line => line.status === 'Active' && line.activeQuantity > 0) ?? []
  const selectionKey = JSON.stringify([detail?.session.tableSessionId, detail?.session.tableVersion,
    activeLines.map(line => [line.orderLineId, line.activeQuantity, line.productionStationId, line.displayName, line.options, line.comment])])
  const [choiceState, setChoiceState] = useState<{ key: string; values: Map<string, string> }>()
  const choices = choiceState?.key === selectionKey ? choiceState.values : new Map(activeLines.filter(line => typeof line.productionStationId === 'string').map(line => [line.orderLineId, String(line.activeQuantity)]))
  const stationLines = activeLines.filter(line => typeof line.productionStationId === 'string')
  const metadataReady = activeLines.every(line => line.productionStationId !== undefined)
  const quantitiesValid = stationLines.every(line => { const value = choices.get(line.orderLineId) ?? ''; return /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value) >= 0 && Number(value) <= line.activeQuantity })
  const selections = stationLines.map(line => ({ orderLineId: line.orderLineId, quantity: Number(choices.get(line.orderLineId)) }))
  function choose(lineId: string, value: string) {
    setChoiceState(current => { const next = new Map(current?.key === selectionKey ? current.values : choices); next.set(lineId, value); return { key: selectionKey, values: next } })
    setConfirm(undefined)
  }
  useEffect(() => {
    owner.current = recovery
    let active = true
    void recovery.list().then(rows => {
      if (active) { setEntries(rows.filter(row => row.command.action === 'ChangeTable')); setLoaded(true) }
    }).catch(() => { if (active) setMessage('อ่านคำขอย้ายโต๊ะค้างไม่ได้ กรุณาเปิดหน้านี้ใหม่') })
    return () => { active = false; owner.current = null }
  }, [recovery])
  const floorKey = JSON.stringify([client.scope, client.employeeId, detail?.session.tableSessionId, detail?.session.tableVersion, detail?.session.status, refreshVersion])
  const tables = floor?.key === floorKey ? floor.tables : []
  useEffect(() => {
    const cancel = new AbortController()
    if (detail?.session.status === 'Ordering') void client.availableTables(cancel.signal).then(rows => {
      if (!cancel.signal.aborted) setFloor({ key: floorKey, tables: rows })
    }).catch(() => { if (!cancel.signal.aborted) { setFloor({ key: floorKey, tables: [] }); setMessage('อ่านโต๊ะปลายทางไม่ได้ กรุณารีเฟรชข้อมูล') } })
    return () => cancel.abort()
  }, [client, floorKey, detail?.session.status])
  const eligible = detail?.session.status === 'Ordering' && destination !== detail.session.tableId && tables.some(table => table.tableId === destination)
  const confirmationKey = JSON.stringify([floorKey, destination, reason.trim(), selectionKey, selections])
  async function run(mode: 'send' | 'check' | 'retry', row?: JournalEntry) {
    if (lock.current || !loaded || row && row.command.employeeId !== client.employeeId) return
    if (mode === 'send' && (!eligible || !detail || !metadataReady || !quantitiesValid || confirm !== confirmationKey || entries.length || !isCloseTableReason(reason.trim()))) return
    lock.current = true; setBusy(true); setRetry(undefined); setMessage('')
    try {
      const command = mode === 'send' ? client.prepareChangeTable(detail!.session.tableSessionId, detail!.session.tableVersion, destination, reason.trim(), selections) : undefined
      const requestId = command?.requestId ?? row!.command.requestId
      if (command) { setEntries([{ command: client.snapshot(command), state: 'pending' }]); setConfirm(undefined) }
      const outcome = command ? await recovery.send(command) : mode === 'check' ? await recovery.recover(requestId) : await recovery.retry(requestId)
      if (owner.current !== recovery) return
      if (outcome.result.kind === 'durable' && outcome.recoveryRecorded) {
        const accepted = outcome.result.response.result.status === 'BranchAccepted'
        if (accepted) {
          const value = { requestId, tableSessionId: command?.tableSessionId ?? row!.command.tableSessionId }
          setLastMove({ key: references.key, value }); setReferenceWarning(!references.save(value))
        }
        await recovery.finalize(requestId)
        if (owner.current !== recovery) return
        setEntries(previous => previous.filter(entry => entry.command.requestId !== requestId))
        setReason(''); setConfirm(undefined)
        setMessage(accepted ? 'ย้ายโต๊ะแล้ว' : 'Branch ไม่รับคำขอย้ายโต๊ะ กรุณาตรวจสถานะล่าสุด')
        refresh()
      } else if (outcome.result.kind === 'noDurableResult') {
        setRetry(requestId); setMessage('ยังไม่พบผลย้ายโต๊ะที่ Branch ยืนยันส่งคำขอเดิมซ้ำได้')
      } else setMessage('ยังยืนยันผลย้ายโต๊ะไม่ได้ ตรวจคำขอเดิมก่อนทำรายการใหม่')
    } catch { if (owner.current === recovery) setMessage('ยังยืนยันผลย้ายโต๊ะไม่ได้ ตรวจคำขอเดิมก่อนทำรายการใหม่') }
    finally { lock.current = false; if (owner.current === recovery) setBusy(false) }
  }
  return <section className="change-table-panel" aria-label="ย้ายโต๊ะ">
    {loaded && !entries.length && detail?.session.status === 'Ordering' && <>
      <label>โต๊ะปลายทาง<select value={destination} disabled={busy} onChange={event => { setDestination(event.target.value); setConfirm(undefined) }}>
        <option value="">เลือกโต๊ะว่าง</option>
        {tables.filter(table => table.tableId !== detail.session.tableId).map(table => <option key={table.tableId} value={table.tableId}>{table.displayName}</option>)}
      </select></label>
      <label>เหตุผลย้ายโต๊ะ<input value={reason} maxLength={500} disabled={busy} onChange={event => { setReason(event.target.value); setConfirm(undefined) }} /></label>
      {!metadataReady && <p role="status">ข้อมูลสถานีของรายการไม่ครบ กรุณารีเฟรชข้อมูลก่อนย้ายโต๊ะ</p>}
      {activeLines.map((line, index) => <fieldset key={line.orderLineId} disabled={busy}>
        <legend>รายการ {index + 1}: {line.displayName} · {line.activeQuantity}</legend>
        {line.options.map((option, optionIndex) => <p key={optionIndex}>+ {option.displayName} × {option.quantityPerItem}</p>)}
        {line.comment && <p>หมายเหตุ: {line.comment}</p>}
        {typeof line.productionStationId === 'string' ? <>
          <label><input type="checkbox" checked={Number(choices.get(line.orderLineId)) > 0} onChange={event => choose(line.orderLineId, event.target.checked ? String(line.activeQuantity) : '0')} />แจ้ง {line.productionStationId}</label>
          <label>จำนวนแจ้งรายการ {index + 1}<input type="number" min={0} max={line.activeQuantity} step={1} value={choices.get(line.orderLineId) ?? ''} onChange={event => choose(line.orderLineId, event.target.value)} /></label>
        </> : line.productionStationId === null ? <p>พนักงานเช็คอาหารดำเนินการ</p> : null}
      </fieldset>)}
      {!quantitiesValid && <p role="status">จำนวนแจ้งต้องเป็นจำนวนเต็มตั้งแต่ศูนย์ถึงจำนวนรายการ</p>}
      {confirm === confirmationKey ? <><p>ยืนยันย้ายโต๊ะ {detail.session.tableId} ไป {destination} โดยคงรายการเดิม?</p>
        <button disabled={busy || !eligible || !metadataReady || !quantitiesValid} onClick={() => { void run('send') }}>ยืนยันย้ายโต๊ะ</button>
        <button disabled={busy} onClick={() => setConfirm(undefined)}>กลับจากย้ายโต๊ะ</button></>
        : <button disabled={busy || !eligible || !metadataReady || !quantitiesValid || !isCloseTableReason(reason.trim())} onClick={() => setConfirm(confirmationKey)}>ย้ายโต๊ะ</button>}
    </>}
    {entries.map(row => <div key={row.command.requestId}>
      <p>คำขอย้ายโต๊ะเดิม: {row.command.tableSessionId} · {row.command.requestId}</p>
      {row.command.employeeId === client.employeeId ? <>
        <button disabled={busy} onClick={() => { void run('check', row) }}>ตรวจผลย้ายโต๊ะ {row.command.requestId}</button>
        {retry === row.command.requestId && <button disabled={busy} onClick={() => { void run('retry', row) }}>ยืนยันส่งคำขอย้ายโต๊ะเดิมซ้ำ</button>}
      </> : <p>ให้พนักงานเดิมเข้าสู่ระบบเพื่อตรวจผลย้ายโต๊ะ</p>}
    </div>)}
    {message && <p role="status">{message}</p>}
    {reference && referenceWarning && <p role="status">ย้ายโต๊ะแล้ว แต่บันทึกลิงก์สถานะในเครื่องไม่ได้</p>}
    {reference && <TransferNoticeStatus client={client} reference={reference} />}
  </section>
}

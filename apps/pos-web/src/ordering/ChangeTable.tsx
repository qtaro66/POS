import { useMemo, useState } from 'react'
import { isCloseTableReason } from '../api/orderingClient.ts'
import type { SessionDetail } from '../api/orderingContracts.ts'
import { useOrderingOwnerKey } from './useAdjustmentJournal.ts'
import { useTableChoices } from './useTableChoices.ts'
import { useTableOperation } from './useTableOperation.tsx'
import type { OrderingEntryPort } from './OrderEntryWorkspace.tsx'
import { TransferNoticeStatus } from './TransferNoticeStatus.tsx'
import { createTransferNoticeReferenceStore, type TransferNoticeReference } from './transferNoticeReference.ts'

type Props = { port: OrderingEntryPort; detail: SessionDetail | null; refresh: () => void; refreshVersion?: number }

/** Global recovery keeps the original session/command binding after a move or reload. */
export function ChangeTable(props: Props) {
  const owner = useOrderingOwnerKey(props.port)
  return <ChangeTableForm key={owner} {...props} />
}

function ChangeTableForm({ port, detail, refresh, refreshVersion = 0 }: Props) {
  const { client } = port
  const [reason, setReason] = useState('')
  const [confirm, setConfirm] = useState<string>()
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
  const floorKey = JSON.stringify([client.scope, client.employeeId, detail?.session.tableSessionId, detail?.session.tableVersion, detail?.session.status, refreshVersion])
  const { busy, entries, loaded, failed, reload, send, check, retry, feedback } = useTableOperation(port, {
    action: 'ChangeTable', selection: JSON.stringify([floorKey, selectionKey]),
    accepted: 'ย้ายโต๊ะแล้ว', rejected: 'Branch ไม่รับคำขอย้ายโต๊ะ กรุณาตรวจสถานะล่าสุด',
    uncertain: 'ยังยืนยันผลย้ายโต๊ะไม่ได้ ตรวจคำขอเดิมก่อนทำรายการใหม่',
    absent: 'ยังไม่พบผลย้ายโต๊ะที่ Branch ยืนยันส่งคำขอเดิมซ้ำได้',
    confirmed({ original, accepted }) {
      setReason(''); setConfirm(undefined)
      if (accepted) {
        const value = { requestId: original.requestId, tableSessionId: original.tableSessionId }
        setLastMove({ key: references.key, value }); setReferenceWarning(!references.save(value))
      }
    },
    refresh: () => refresh(),
  })
  const floor = useTableChoices(client.availableTables, loaded && !entries.length && detail?.session.status === 'Ordering' ? floorKey : null)
  const { destination } = floor
  const tables = floor.value ?? []
  const eligible = detail?.session.status === 'Ordering' && destination !== detail.session.tableId && tables.some(table => table.tableId === destination)
  const confirmationKey = JSON.stringify([floorKey, destination, reason.trim(), selectionKey, selections])
  if (confirm !== undefined && confirm !== confirmationKey) setConfirm(undefined)
  function move() {
    if (!eligible || !detail || !metadataReady || !quantitiesValid || confirm !== confirmationKey || !isCloseTableReason(reason.trim())) return
    send(() => {
      setConfirm(undefined)
      return client.prepareChangeTable(detail.session.tableSessionId, detail.session.tableVersion, destination, reason.trim(), selections)
    })
  }
  return <section className="change-table-panel" aria-label="ย้ายโต๊ะ">
    {loaded && !entries.length && detail?.session.status === 'Ordering' && <>
      {floor.value === null && <><p role="status">อ่านโต๊ะปลายทางไม่ได้ กรุณารีเฟรชข้อมูล</p>
        <button onClick={floor.refresh}>อ่านโต๊ะปลายทางอีกครั้ง</button></>}
      <label>โต๊ะปลายทาง<select value={destination} disabled={busy || !floor.value} onChange={event => { floor.select(event.target.value); setConfirm(undefined) }}>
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
        <button disabled={busy || !eligible || !metadataReady || !quantitiesValid} onClick={move}>ยืนยันย้ายโต๊ะ</button>
        <button disabled={busy} onClick={() => setConfirm(undefined)}>กลับจากย้ายโต๊ะ</button></>
        : <button disabled={busy || !eligible || !metadataReady || !quantitiesValid || !isCloseTableReason(reason.trim())} onClick={() => setConfirm(confirmationKey)}>ย้ายโต๊ะ</button>}
    </>}
    {entries.map(row => <div key={row.command.requestId}>
      <p>คำขอย้ายโต๊ะเดิม: {row.command.tableSessionId} · {row.command.requestId}</p>
      {row.command.employeeId === client.employeeId ? <>
        <button disabled={busy} onClick={() => check(row)}>ตรวจผลย้ายโต๊ะ {row.command.requestId}</button>
        {retry === row.command && <button disabled={busy} onClick={() => check(row, true)}>ยืนยันส่งคำขอย้ายโต๊ะเดิมซ้ำ</button>}
      </> : <p>ให้พนักงานเดิมเข้าสู่ระบบเพื่อตรวจผลย้ายโต๊ะ</p>}
    </div>)}
    {failed && <><p role="status">อ่านคำขอย้ายโต๊ะค้างไม่ได้ กรุณาลองอ่านอีกครั้ง</p>
      <button onClick={reload}>อ่านคำขอย้ายโต๊ะอีกครั้ง</button></>}
    {feedback}
    {reference && referenceWarning && <p role="status">ย้ายโต๊ะแล้ว แต่บันทึกลิงก์สถานะในเครื่องไม่ได้</p>}
    {reference && <TransferNoticeStatus client={client} reference={reference} />}
  </section>
}

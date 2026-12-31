import { useMemo, useState } from 'react'
import { isCloseTableReason } from '../api/orderingClient.ts'
import { MoveLineDetails } from './MoveLineDetails.tsx'
import type { AcceptedLine, SessionDetail } from '../api/orderingContracts.ts'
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
  const references = useMemo(() => createTransferNoticeReferenceStore({ ...client.scope, employeeId: client.employeeId }), [client])
  const [lastMove, setLastMove] = useState<{ key: string; value: TransferNoticeReference | null }>(() => ({ key: references.key, value: references.load() }))
  const [referenceWarning, setReferenceWarning] = useState(false)
  const reference = lastMove.key === references.key ? lastMove.value : null
  const activeLines = detail?.batches.flatMap(batch => batch.lines).filter(line => line.status === 'Active' && line.activeQuantity > 0) ?? []
  // A changed source starts a new form. The employee's command journal outlives that form.
  const sourceKey = JSON.stringify([detail?.session, activeLines])
  const operationKey = JSON.stringify([sourceKey, refreshVersion])
  const { busy, entries, loaded, failed, reload, send, check, retry, feedback } = useTableOperation(port, {
    action: 'ChangeTable', selection: operationKey,
    accepted: 'ย้ายโต๊ะแล้ว', rejected: 'Branch ไม่รับคำขอย้ายโต๊ะ กรุณาตรวจสถานะล่าสุด',
    uncertain: 'ยังยืนยันผลย้ายโต๊ะไม่ได้ ตรวจคำขอเดิมก่อนทำรายการใหม่',
    absent: 'ยังไม่พบผลย้ายโต๊ะที่ Branch ยืนยันส่งคำขอเดิมซ้ำได้',
    confirmed({ original, accepted }) {
      if (accepted) {
        const value = { requestId: original.requestId, tableSessionId: original.tableSessionId }
        setLastMove({ key: references.key, value }); setReferenceWarning(!references.save(value))
      }
    },
    refresh: () => refresh(),
  })
  return <section className="change-table-panel" aria-label="ย้ายโต๊ะ">
    {loaded && !entries.length && detail?.session.status === 'Ordering' &&
      <MoveChoices key={sourceKey} client={client} session={detail.session} activeLines={activeLines}
        refreshVersion={refreshVersion} busy={busy} send={send} />}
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

function MoveChoices({ client, session, activeLines, refreshVersion, busy, send }: {
  client: OrderingEntryPort['client']; session: SessionDetail['session']; activeLines: readonly AcceptedLine[]
  refreshVersion: number; busy: boolean; send: ReturnType<typeof useTableOperation>['send']
}) {
  const [reason, setReason] = useState('')
  const [confirm, setConfirm] = useState<string>()
  const stationLines = activeLines.filter(line => typeof line.productionStationId === 'string')
  const [choices, setChoices] = useState(() => new Map(stationLines.map(line => [line.orderLineId, String(line.activeQuantity)])))
  const metadataReady = activeLines.every(line => line.productionStationId !== undefined)
  const quantitiesValid = stationLines.every(line => { const value = choices.get(line.orderLineId) ?? ''; return /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value) >= 0 && Number(value) <= line.activeQuantity })
  const selections = stationLines.map(line => ({ orderLineId: line.orderLineId, quantity: Number(choices.get(line.orderLineId)) }))
  function choose(lineId: string, value: string) {
    setChoices(current => new Map(current).set(lineId, value))
    setConfirm(undefined)
  }
  const floor = useTableChoices(client.availableTables, refreshVersion)
  const { destination } = floor
  const tables = floor.value ?? []
  const eligible = destination !== session.tableId && tables.some(table => table.tableId === destination)
  const canReview = !busy && eligible && metadataReady && quantitiesValid && isCloseTableReason(reason.trim())
  const confirmationKey = JSON.stringify([refreshVersion, destination, reason.trim(), selections])
  if (confirm !== undefined && confirm !== confirmationKey) setConfirm(undefined)
  function move() {
    if (!canReview || confirm !== confirmationKey) return
    send(() => {
      setConfirm(undefined)
      return client.prepareChangeTable(session.tableSessionId, session.tableVersion, destination, reason.trim(), selections)
    })
  }
  return <>
    {floor.value === null && <><p role="status">อ่านโต๊ะปลายทางไม่ได้ กรุณารีเฟรชข้อมูล</p>
      <button onClick={floor.refresh}>อ่านโต๊ะปลายทางอีกครั้ง</button></>}
    <label>โต๊ะปลายทาง<select value={destination} disabled={busy || !floor.value} onChange={event => { floor.select(event.target.value); setConfirm(undefined) }}>
      <option value="">เลือกโต๊ะว่าง</option>
      {tables.filter(table => table.tableId !== session.tableId).map(table => <option key={table.tableId} value={table.tableId}>{table.displayName}</option>)}
    </select></label>
    <label>เหตุผลย้ายโต๊ะ<input value={reason} maxLength={500} disabled={busy} onChange={event => { setReason(event.target.value); setConfirm(undefined) }} /></label>
    {!metadataReady && <p role="status">ข้อมูลสถานีของรายการไม่ครบ กรุณารีเฟรชข้อมูลก่อนย้ายโต๊ะ</p>}
    {activeLines.map((line, index) => <fieldset key={line.orderLineId} disabled={busy}>
      <legend>รายการ {index + 1}: {line.displayName} · {line.activeQuantity}</legend>
      <MoveLineDetails line={line} />
      {typeof line.productionStationId === 'string' ? <>
        <label><input type="checkbox" checked={Number(choices.get(line.orderLineId)) > 0} onChange={event => choose(line.orderLineId, event.target.checked ? String(line.activeQuantity) : '0')} />แจ้ง {line.productionStationId}</label>
        <label>จำนวนแจ้งรายการ {index + 1}<input type="number" min={0} max={line.activeQuantity} step={1} value={choices.get(line.orderLineId) ?? ''} onChange={event => choose(line.orderLineId, event.target.value)} /></label>
      </> : line.productionStationId === null ? <p>พนักงานเช็คอาหารดำเนินการ</p> : null}
    </fieldset>)}
    {!quantitiesValid && <p role="status">จำนวนแจ้งต้องเป็นจำนวนเต็มตั้งแต่ศูนย์ถึงจำนวนรายการ</p>}
    {confirm === confirmationKey ? <section className="transfer-review" aria-label="ตรวจสอบรายการย้ายโต๊ะ">
      <strong>ยืนยันย้ายโต๊ะ {session.tableId} ไป {destination} โดยคงรายการเดิม?</strong>
      <p>เหตุผล: {reason.trim()}</p>
      {activeLines.length === 0 ? <p>ไม่มีรายการที่ต้องย้าย</p> : <ul>
        {activeLines.map((line, index) => {
          const count = Number(choices.get(line.orderLineId) ?? 0)
          return <li className="transfer-review-line" key={line.orderLineId}>
            <strong>รายการ {index + 1}: {line.displayName} ×{line.activeQuantity}</strong>
            <MoveLineDetails line={line} />
            <p>{line.productionStationId === null ? 'ไม่มีสถานี · พนักงานเช็คอาหารดำเนินการ'
              : count === 0 ? 'ไม่แจ้ง ' + line.productionStationId + ' · พนักงานเช็คอาหารดำเนินการ'
              : 'แจ้ง ' + line.productionStationId + ' ' + count + ' จาก ' + line.activeQuantity}</p>
          </li>
        })}
      </ul>}
      <button disabled={!canReview} onClick={move}>ยืนยันย้ายโต๊ะ</button>
      <button disabled={busy} onClick={() => setConfirm(undefined)}>กลับจากย้ายโต๊ะ</button>
    </section>
      : <button disabled={!canReview} onClick={() => setConfirm(confirmationKey)}>ย้ายโต๊ะ</button>}
  </>
}

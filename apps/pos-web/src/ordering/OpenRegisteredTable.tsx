import { useRef, useState } from 'react'
import type { OrderingEntryPort } from './OrderEntryWorkspace.tsx'
import { useTableChoices } from './useTableChoices.ts'
import { useTableCommands } from './useTableCommands.ts'

export function OpenRegisteredTable({ port, onOpened, refreshVersion }: {
  port: OrderingEntryPort
  refreshVersion: number
  onOpened: (sessionId: string) => Promise<void>
}) {
  const { client } = port
  const [message, setMessage] = useState('')
  const [busyVersion, setBusyVersion] = useState<number>()
  const locked = useRef(false)
  // A floor refresh must never replace an in-flight command with an earlier journal snapshot.
  const version = busyVersion ?? refreshVersion
  const { recovery, entries, signal, loaded, failed, reload, remember, forget } = useTableCommands(port, 'OpenTable', version)
  const pending = entries[0]?.command.requestId
  const floor = useTableChoices(client.availableTables, loaded && !pending && busyVersion === undefined ? version : null)

  async function open(tableId?: string) {
    if (locked.current || !loaded || !signal || signal.aborted || (!pending && !floor.value?.some(table => table.tableId === tableId))) return
    locked.current = true
    setBusyVersion(version)
    setMessage('')
    try {
      const request = pending ? undefined : client.prepareOpenTable(tableId!, crypto.randomUUID())
      const requestId = pending ?? request!.requestId
      if (request) remember(request)
      const { result, recoveryRecorded } = request ? await recovery.send(request) : await recovery.retry(requestId)
      if (signal.aborted) return
      if (result.kind !== 'durable' || !recoveryRecorded) {
        setMessage('ยังยืนยันผลเปิดโต๊ะไม่ได้')
        return
      }
      await recovery.finalize(requestId)
      if (signal.aborted) return
      forget(requestId)
      if (result.response.result.status === 'BranchAccepted' && result.response.result.tableSessionId) {
        try { await onOpened(result.response.result.tableSessionId) }
        catch { if (!signal.aborted) setMessage('เปิดโต๊ะแล้ว แต่อ่านข้อมูลล่าสุดไม่ได้ กรุณารีเฟรชข้อมูล') }
      } else {
        setMessage('Branch ไม่รับคำขอเปิดโต๊ะ')
      }
    } catch {
      if (!signal.aborted) setMessage('ตรวจคำขอเปิดโต๊ะไม่ได้ กรุณาเปิดหน้านี้ใหม่')
    } finally {
      locked.current = false
      if (!signal.aborted) setBusyVersion(undefined)
    }
  }

  return <section aria-label="โต๊ะว่าง" aria-busy={busyVersion !== undefined || !failed && !pending && floor.value === undefined}>
    <h3>โต๊ะว่าง</h3>
    {failed && <><p role="status">อ่านคำขอเปิดโต๊ะไม่ได้</p><button onClick={reload}>อ่านคำขอเปิดโต๊ะอีกครั้ง</button></>}
    {pending ? <button disabled={busyVersion !== undefined} onClick={() => { void open() }}>กู้คำขอเปิดโต๊ะเดิม</button>
      : floor.value?.map(table => <button key={table.tableId} onClick={() => { void open(table.tableId) }}>
        เปิดโต๊ะ {table.displayName}
      </button>)}
    {floor.value === null && <><p role="status">อ่านผังโต๊ะไม่ได้</p><button onClick={floor.refresh}>อ่านโต๊ะว่างอีกครั้ง</button></>}
    {message && <p role="status">{message}</p>}
  </section>
}

import type { OrderingEntryPort } from './OrderEntryWorkspace.tsx'
import { useOrderingOwnerKey } from './useAdjustmentJournal.ts'
import { useTableChoices } from './useTableChoices.ts'
import { useTableOperation } from './useTableOperation.tsx'

interface Props {
  port: OrderingEntryPort
  refreshVersion: number
  onOpened: (sessionId: string) => Promise<void>
}

export function OpenRegisteredTable(props: Props) {
  const owner = useOrderingOwnerKey(props.port)
  return <OpenTableForm key={owner} {...props} />
}

function OpenTableForm({ port, onOpened, refreshVersion }: Props) {
  const { client } = port
  const { entries, loaded, failed, reload, send, check, busy, version, feedback, cleaning } = useTableOperation(port, {
    action: 'OpenTable', version: refreshVersion,
    accepted: 'เปิดโต๊ะแล้ว', rejected: 'Branch ไม่รับคำขอเปิดโต๊ะ', uncertain: 'ยังยืนยันผลเปิดโต๊ะไม่ได้',
    refreshError: 'เปิดโต๊ะแล้ว แต่อ่านข้อมูลล่าสุดไม่ได้ กรุณารีเฟรชข้อมูล',
    async refresh({ accepted, sessionId }) { if (accepted) await onOpened(sessionId) },
  })
  const pending = entries[0]
  // The validated open snapshot supplies the target even if the floor is unavailable.
  const target = pending && (JSON.parse(pending.command.body) as { tableId: string }).tableId
  const floor = useTableChoices(client.availableTables, loaded && !pending && !busy ? version : null)
  return <section aria-label="โต๊ะว่าง" aria-busy={busy || !failed && !pending && !cleaning && floor.value === undefined}>
    <h3>โต๊ะว่าง</h3>
    {failed && <><p role="status">อ่านคำขอเปิดโต๊ะไม่ได้</p><button onClick={reload}>อ่านคำขอเปิดโต๊ะอีกครั้ง</button></>}
    {pending ? <>
      <p>คำขอเปิดโต๊ะ {target} · {pending.command.requestId}</p>
      <button disabled={busy} onClick={() => check(pending, pending.state === 'pending')}>กู้คำขอเปิดโต๊ะเดิม</button>
    </> : floor.value?.map(table => <button key={table.tableId} onClick={() => send(() => client.prepareOpenTable(table.tableId, crypto.randomUUID()))}>
        เปิดโต๊ะ {table.displayName}
      </button>)}
    {floor.value === null && <><p role="status">อ่านผังโต๊ะไม่ได้</p><button onClick={floor.refresh}>อ่านโต๊ะว่างอีกครั้ง</button></>}
    {feedback}
  </section>
}

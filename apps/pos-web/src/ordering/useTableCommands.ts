import { useEffect, useMemo, useState } from 'react'
import type { CommandSnapshot, PreparedCommand } from '../api/orderingClient.ts'
import { boundedRead } from '../shell/systemReadDeadline.ts'
import { createCommandJournal, type JournalEntry } from './commandJournal.ts'
import { createCommandRecovery } from './commandRecovery.ts'
import type { OrderingEntryPort } from './OrderEntryWorkspace.tsx'

/** Pending commands survive a table selection change. Their status GETs belong to this signed-in view. */
export function useTableCommands({ client, factory }: OrderingEntryPort, action: 'OpenTable' | 'ChangeTable' | 'CloseTable' | 'CancelPaymentRequest', version = 0) {
  const [revision, setRevision] = useState(0)
  const storage = useMemo(() => ({
    recovery: createCommandRecovery(client, createCommandJournal(factory)), employeeId: client.employeeId, revision,
  }), [client, factory, revision])
  const reader = useMemo(() => ({ ...storage, action, version }), [storage, action, version])
  const [snapshot, setSnapshot] = useState<{ reader: typeof reader; signal: AbortSignal; entries: readonly JournalEntry[] | null }>()
  useEffect(() => {
    const owner = new AbortController(), { signal } = owner
    void boundedRead(signal, () => reader.recovery.list()).then(rows => {
      if (signal.aborted) return
      const entries = rows.filter(({ command }) => command.action === reader.action &&
        (reader.action !== 'OpenTable' || command.employeeId === reader.employeeId))
      setSnapshot({ reader, signal, entries })
    }).catch(() => { if (!signal.aborted) setSnapshot({ reader, signal, entries: null }) })
    return () => owner.abort()
  }, [reader])

  const current = snapshot?.reader === reader ? snapshot : undefined
  const { recovery } = reader
  function remember(command: PreparedCommand) {
    const pending = client.snapshot(command)
    setSnapshot(previous => previous?.reader === reader ? { ...previous, entries: [{ command: pending, state: 'pending' }] } : previous)
    return pending
  }
  function forget(requestId: string) {
    setSnapshot(previous => previous?.reader === reader && previous.entries
      ? { ...previous, entries: previous.entries.filter(row => row.command.requestId !== requestId) } : previous)
  }

  const signal = current?.signal
  return {
    recovery: {
      send: recovery.send,
      finalize: recovery.finalize,
      recover: (target: string | CommandSnapshot) => recovery.recover(target, signal),
      retry: (target: string | CommandSnapshot) => recovery.retry(target, undefined, signal),
    },
    signal, entries: current?.entries ?? [], loaded: !!current?.entries, failed: current?.entries === null,
    reload: () => setRevision(value => value + 1), remember, forget,
  }
}

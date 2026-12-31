import { useEffect, useMemo, useRef, useState } from 'react'
import type { CommandSnapshot, PreparedCommand } from '../api/orderingClient.ts'
import { boundedRead } from '../shell/systemReadDeadline.ts'
import { createCommandJournal, sameCommand, type JournalEntry } from './commandJournal.ts'
import { CloseBasketBlocked, createCommandRecovery, SavedCommandMismatch } from './commandRecovery.ts'
import type { OrderingEntryPort } from './OrderEntryWorkspace.tsx'

type TableCommand = Exclude<PreparedCommand['action'], 'SubmitOrder'>

/** Pending commands survive a table selection change. Their status GETs belong to this signed-in view. */
export function useTableCommands({ client, factory }: OrderingEntryPort, action: TableCommand, version = 0) {
  const [revision, setRevision] = useState(0)
  const journal = useMemo(() => createCommandJournal(factory), [factory])
  const recovery = useMemo(() => createCommandRecovery(client, journal), [client, journal])
  const reader = useMemo(() => ({ recovery, action, version, revision }), [recovery, action, version, revision])
  const [snapshot, setSnapshot] = useState<{ reader: typeof reader; signal: AbortSignal; entries: readonly JournalEntry[] | null }>()
  const blocked = useRef<CommandSnapshot | undefined>(undefined)
  useEffect(() => {
    const owner = new AbortController(), { signal } = owner
    void boundedRead(signal, () => reader.recovery.list()).then(rows => {
      if (signal.aborted) return
      const expected = blocked.current
      const found = expected && rows.find(({ command }) => command.requestId === expected.requestId)
      if (expected && found && !sameCommand(found.command, expected)) throw new SavedCommandMismatch()
      blocked.current = undefined
      const entries = rows.filter(({ command }) => command.action === reader.action &&
        (reader.action !== 'OpenTable' || command.employeeId === client.employeeId))
      setSnapshot({ reader, signal, entries })
    }).catch(() => { if (!signal.aborted) setSnapshot({ reader, signal, entries: null }) })
    return () => owner.abort()
  }, [reader, client])

  const current = snapshot?.reader === reader ? snapshot : undefined
  const signal = current?.signal
  function remember(command: PreparedCommand) {
    const pending = client.snapshot(command)
    setSnapshot(previous => previous?.reader === reader && previous.entries
      ? { ...previous, entries: [...previous.entries, { command: pending, state: 'pending' }] } : previous)
    return pending
  }
  function forget(original: CommandSnapshot) {
    setSnapshot(previous => previous?.reader === reader && previous.entries
      ? { ...previous, entries: previous.entries.filter(row => !sameCommand(row.command, original)) } : previous)
  }

  // An optimistic row is not proof that add committed. Hide it until the operator rereads storage.
  function block(original: CommandSnapshot) {
    if (!signal || signal.aborted) return
    blocked.current = original
    setSnapshot({ reader, signal, entries: null })
  }
  async function send(command: PreparedCommand, start = signal) {
    const original = remember(command)
    try { return { original, outcome: await recovery.send(command, undefined, start) } }
    catch (error) {
      // A basket conflict was observed alongside the exact pending row. Keep status lookup available.
      if (!(error instanceof CloseBasketBlocked)) block(original)
      throw error
    }
  }
  async function check(original: CommandSnapshot, retry: boolean) {
    try {
      return retry ? await recovery.retry(original, undefined, signal) : await recovery.recover(original, signal)
    } catch (error) {
      if (error instanceof SavedCommandMismatch) block(original)
      throw error
    }
  }
  // Use only after a verified receipt. Both writes compare the full command inside their transaction.
  async function cleanup(original: CommandSnapshot) {
    const saved = await boundedRead(signal, () => journal.load(client.scope, original.requestId))
    signal?.throwIfAborted()
    if (!saved) return
    if (!sameCommand(saved.command, original)) throw new SavedCommandMismatch()
    if (saved.state === 'pending') await journal.resolve(original)
    signal?.throwIfAborted()
    await journal.finalize(original)
  }
  return {
    send, check, cleanup, finalize: journal.finalize, forget, signal,
    entries: current?.entries ?? [], loaded: !!current?.entries, failed: current?.entries === null,
    reload: () => setRevision(value => value + 1),
  }
}

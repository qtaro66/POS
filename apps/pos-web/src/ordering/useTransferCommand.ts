import { useCallback, useEffect, useRef, useState } from 'react'
import { boundedRead } from '../shell/systemReadDeadline.ts'
import { sameTransferCommand, type TransferCommandJournal } from './transferCommandJournal.ts'

type Command = { readonly commandRequestId: string }
type Resolution<T, R> = { kind: 'resolved'; intent: T; result: R; cleanup: boolean }
type Blocked<T> = { kind: 'blocked'; expected?: T; reason: 'storage' | 'save' | 'changed' }
type State<T, R> =
  | { kind: 'loading' | 'ready' | 'saving' }
  | Blocked<T>
  | { kind: 'pending'; intent: T; issue?: 'notFound' | 'uncertain' }
  | Resolution<T, R>

interface Actions<T, R> {
  post(intent: T, signal: AbortSignal): Promise<R>
  lookup(intent: T, signal: AbortSignal): Promise<R | null>
  resolved?(result: R): void
}

// Even a new login by the same employee must start with a fresh form.
export function useTransferOwnerKey(client: object, factory?: IDBFactory) {
  const [owner, setOwner] = useState({ client, factory, revision: 0 })
  if (owner.client !== client || owner.factory !== factory) setOwner({ client, factory, revision: owner.revision + 1 })
  return owner.revision
}

/** One live owner per journal. Only an explicit operator action can send or check a command. */
export function useTransferCommand<T extends Command, R>(journal: TransferCommandJournal<T>, actions: Actions<T, R>, selection?: string) {
  const [view, setView] = useState<State<T, R>>({ kind: 'loading' })
  const [busy, setBusy] = useState(false)
  const active = useRef<{ controller: AbortController; cleanup: boolean } | null>(null)
  const [visit, setVisit] = useState(selection)

  // Changing tables discards the draft, but cannot release a known result or payload conflict.
  if (visit !== selection) {
    setVisit(selection)
    if (view.kind !== 'resolved' || !view.cleanup) {
      setBusy(false)
      if (view.kind !== 'blocked' || !view.expected) setView({ kind: 'loading' })
    }
  }

  const loading = view.kind === 'loading'
  useEffect(() => {
    if (!loading) return
    const owner = new AbortController()
    void boundedRead(owner.signal, journal.load).then(intent => {
      if (!owner.signal.aborted) setView(intent ? { kind: 'pending', intent } : { kind: 'ready' })
    }).catch(() => { if (!owner.signal.aborted) setView({ kind: 'blocked', reason: 'storage' }) })
    return () => owner.abort()
  }, [journal, selection, loading])
  // Cleanup belongs to the authenticated journal. A table refresh can arrive during its reread.
  const retire = useCallback(() => {
    active.current?.controller.abort()
    active.current = null
  }, [])
  useEffect(() => retire, [journal, retire])
  useEffect(() => () => { if (!active.current?.cleanup) retire() }, [selection, retire])

  async function run(work: (signal: AbortSignal) => Promise<void>, cleanup = false) {
    if (active.current) return
    const owner = { controller: new AbortController(), cleanup }
    active.current = owner
    setBusy(true)
    try { await work(owner.controller.signal) }
    finally {
      if (active.current === owner) { active.current = null; setBusy(false) }
    }
  }

  async function clean(resolution: Resolution<T, R>, signal: AbortSignal) {
    if (signal.aborted) return
    try { await journal.clear(resolution.intent) }
    catch { return } // Keep the verified result. Local cleanup never authorizes a replay.
    if (!signal.aborted) setView({ ...resolution, cleanup: false })
  }

  async function restore(signal: AbortSignal, previous: Resolution<T, R> | Blocked<T>) {
    let current: T | null
    try { current = await boundedRead(signal, journal.load) }
    catch { return }
    if (signal.aborted) return
    const expected = previous.kind === 'resolved' ? previous.intent : previous.expected
    if (expected && current?.commandRequestId === expected.commandRequestId) {
      // A different payload with a reused UUID cannot inherit an earlier confirmation.
      if (!sameTransferCommand(current, expected)) return
      if (previous.kind === 'resolved') return clean(previous, signal)
    }
    if (!current && previous.kind === 'resolved') setView({ ...previous, cleanup: false })
    else setView(current ? { kind: 'pending', intent: current } : { kind: 'ready' })
  }

  async function execute(intent: T, mode: 'new' | 'replay' | 'read', signal: AbortSignal) {
    if (mode === 'new') {
      setView({ kind: 'saving' })
      try { await journal.add(intent) }
      catch {
        if (!signal.aborted) setView({ kind: 'blocked', reason: 'save' })
        return
      }
    } else {
      // Do not show the previous lookup or submission failure as the result of this action.
      setView({ kind: 'pending', intent })
    }
    if (mode !== 'read') {
      const saved = await boundedRead(signal, journal.load).catch(() => null)
      if (signal.aborted) return
      if (!saved || !sameTransferCommand(saved, intent)) {
        setView({ kind: 'blocked', expected: intent, reason: 'changed' })
        return
      }
    }
    if (signal.aborted) return
    let result: R | null
    try {
      result = mode === 'read' ? await boundedRead(signal, child => actions.lookup(intent, child)) : await actions.post(intent, signal)
    } catch {
      if (!signal.aborted) setView({ kind: 'pending', intent, issue: 'uncertain' })
      return
    }
    if (signal.aborted) return
    if (result === null) { setView({ kind: 'pending', intent, issue: 'notFound' }); return }
    const confirmed: Resolution<T, R> = { kind: 'resolved', intent, result, cleanup: true }
    if (active.current) active.current.cleanup = true
    setView(confirmed)
    await clean(confirmed, signal)
    if (!signal.aborted) actions.resolved?.(result)
  }

  const ready = view.kind === 'ready' || (view.kind === 'resolved' && !view.cleanup)
  return {
    view, busy, ready,
    submit(intent: T) { if (ready) void run(signal => execute(intent, 'new', signal)) },
    read() { if (view.kind === 'pending') void run(signal => execute(view.intent, 'read', signal)) },
    replay() { if (view.kind === 'pending') void run(signal => execute(view.intent, 'replay', signal)) },
    reread() {
      if (view.kind === 'blocked' || (view.kind === 'resolved' && view.cleanup)) {
        void run(signal => restore(signal, view), view.kind === 'resolved')
      }
    },
  }
}

import { useEffect, useRef, useState } from 'react'
import type { SessionDetail } from '../api/orderingContracts.ts'
import { boundedRead } from '../shell/systemReadDeadline.ts'
import { samePendingCommand, type PendingCommandJournal } from './pendingCommandJournal.ts'
import type { OrderingEntryPort } from './OrderEntryWorkspace.tsx'

/** A new authenticated client must discard the old prompt even for the same employee. */
export function useOrderingOwnerKey({ client, factory }: OrderingEntryPort) {
  const [owner, setOwner] = useState({ client, factory, revision: 0 })
  if (owner.client !== client || owner.factory !== factory) setOwner({ client, factory, revision: owner.revision + 1 })
  return owner.revision
}

export function useAdjustmentFormKey(port: OrderingEntryPort, detail: SessionDetail | null) {
  const owner = useOrderingOwnerKey(port)
  return JSON.stringify([owner, detail?.session.tableSessionId, detail?.session.tableVersion, detail?.session.status])
}

interface Resolution<T, R> {
  intent: T
  receipt: R | null
  cleanup: boolean
}

// A verified result belongs to the signed-in operator, even while the selected table changes.
export function useAdjustmentResult<T, R>() {
  const [result, report] = useState<Resolution<T, R>>()
  return { result, report }
}

export type AdjustmentResult<T, R> = ReturnType<typeof useAdjustmentResult<T, R>>

interface Actions<T, R> {
  post(intent: T, pin: string, signal: AbortSignal): Promise<R>
  lookup(intent: T, signal: AbortSignal): Promise<{ kind: 'ok'; value: R } | { kind: 'notFound' }>
  rejection: new (code: string, definitive?: boolean) => Error & { code: string; definitive: boolean }
  refresh(): void | Promise<void>
  asOf?: string
  messages: { invalid: string; denied: string; uncertain: string; absent: string; unreadable: string; cleanup: string }
}

/** The form is keyed by login, storage, session, version and status. Only reads have a deadline. */
export function useAdjustmentJournal<T extends { commandRequestId: string }, R>(
  journal: PendingCommandJournal<T>, { result, report }: AdjustmentResult<T, R>, actions: Actions<T, R>,
) {
  const known = result?.cleanup ? result : undefined
  const [phase, setPhase] = useState<'loading' | 'ready' | 'failed'>(known ? 'ready' : 'loading')
  const [saved, setSaved] = useState<T | null>(null)
  const [retry, setRetry] = useState<T>()
  const [busy, setBusy] = useState(false)
  const [pin, setPin] = useState(''), [prompt, setPrompt] = useState(false)
  const [message, setMessage] = useState('')
  const [completed, setCompleted] = useState<string>()
  const active = useRef<AbortController | null>(null)
  const pending = known?.intent ?? saved
  const loaded = phase === 'ready'
  const notFound = loaded && !known && !!pending && retry === pending
  const awaitingRefresh = completed !== undefined && completed === (actions.asOf ?? '')
  const warning = known?.receipt === null
    ? 'สาขาปฏิเสธคำขอแล้ว แต่ยังล้างคำขอในเครื่องไม่ได้' : actions.messages.cleanup

  useEffect(() => {
    if (phase !== 'loading') return
    const owner = new AbortController()
    void boundedRead(owner.signal, journal.load).then(intent => {
      if (owner.signal.aborted) return
      setSaved(intent)
      setPhase('ready')
    }).catch(() => { if (!owner.signal.aborted) setPhase('failed') })
    return () => owner.abort()
  }, [journal, phase])
  useEffect(() => () => { active.current?.abort() }, [journal])

  function reload() {
    if (phase !== 'failed' || active.current) return
    setMessage('')
    setPhase('loading')
  }

  async function run(work: (signal: AbortSignal) => Promise<void>) {
    if (active.current || !loaded) return
    const owner = new AbortController()
    active.current = owner
    setBusy(true)
    setMessage('')
    setPin('')
    setPrompt(false)
    setRetry(undefined)
    try { await work(owner.signal) }
    finally {
      active.current = null
      if (!owner.signal.aborted) setBusy(false)
    }
  }

  async function reserve(intent: T, signal: AbortSignal) {
    try { await journal.add(intent) }
    catch {
      // Another tab may already own the slot. Never apply this PIN to its command.
      const existing = await boundedRead(signal, journal.load).catch(() => null)
      signal.throwIfAborted()
      if (existing) setSaved(existing)
      else setPhase('failed')
      return false
    }
    signal.throwIfAborted()
    setSaved(intent)
    return true
  }

  async function verifyPending(expected: T, signal: AbortSignal) {
    const current = await boundedRead(signal, journal.load).catch(() => null)
    signal.throwIfAborted()
    if (current && samePendingCommand(current, expected)) return true
    setPhase('failed')
    return false
  }

  async function finish(value: Resolution<T, R>, signal: AbortSignal, localRetry = false) {
    let next: T | null = null
    try {
      if (localRetry) {
        const current = await boundedRead(signal, journal.load)
        signal.throwIfAborted()
        if (current && current.commandRequestId !== value.intent.commandRequestId) next = current
        else if (current && !samePendingCommand(current, value.intent)) return
      }
      // clear compares the entire command again in the delete transaction, including on retry.
      if (!next) await journal.clear(value.intent)
    } catch { return }
    if (signal.aborted) return
    setSaved(next)
    report({ ...value, cleanup: false })
    setCompleted(actions.asOf ?? '')
    try { await actions.refresh() }
    catch { if (!signal.aborted) setMessage('อ่านข้อมูลโต๊ะล่าสุดไม่ได้ กรุณารีเฟรชข้อมูล') }
  }

  async function resolve(intent: T, receipt: R | null, signal: AbortSignal) {
    if (signal.aborted) return
    const value = { intent, receipt, cleanup: true }
    report(value)
    await finish(value, signal)
  }

  function submit(prepare: () => T, canStart: boolean) {
    if (!prompt || !pin || pin.length > 128 || known || !(pending ? notFound : canStart && !awaitingRefresh)) return
    const fresh = pin
    void run(async signal => {
      if (result?.receipt === null) report(undefined)
      let intent = pending
      try {
        if (!intent) {
          intent = prepare()
          if (!await reserve(intent, signal)) return
        }
        // The reservation can change both after add and while the approver types a new PIN.
        if (!await verifyPending(intent, signal) || signal.aborted) return
        const receipt = await actions.post(intent, fresh, signal)
        await resolve(intent, receipt, signal)
      } catch (cause) {
        if (signal.aborted) return
        if (cause instanceof actions.rejection && intent) {
          if (cause.definitive) await resolve(intent, null, signal)
          else setMessage(cause.code === 'InvalidPin' ? actions.messages.invalid : actions.messages.denied)
        } else setMessage(actions.messages.uncertain)
      }
    })
  }

  function recover() {
    if (!pending || known?.receipt === null) return
    void run(async signal => {
      try {
        const response = await boundedRead(signal, child => actions.lookup(pending, child))
        if (signal.aborted) return
        if (response.kind === 'ok') await resolve(pending, response.value, signal)
        else if (!known && response.kind === 'notFound' && await verifyPending(pending, signal) && !signal.aborted) {
          setRetry(pending)
          setMessage(actions.messages.absent)
        }
      } catch { if (!signal.aborted && !known) setMessage(actions.messages.unreadable) }
    })
  }

  return {
    loaded, failed: phase === 'failed', pending, busy, reload, submit, recover, notFound, awaitingRefresh,
    pin, setPin, prompt, setPrompt, error: known && !busy ? warning : message,
    cleanup: known && !busy ? () => { void run(signal => finish(known, signal, true)) } : undefined,
    canCheck: known?.receipt !== null,
  }
}

import { useEffect, useRef, useState } from 'react'
import type { CommandSnapshot, PreparedCommand } from '../api/orderingClient.ts'
import type { JournalEntry } from './commandJournal.ts'
import type { OrderingEntryPort } from './OrderEntryWorkspace.tsx'
import { CloseBasketBlocked } from './commandRecovery.ts'
import { useTableCommands } from './useTableCommands.ts'

interface Verified {
  original: CommandSnapshot
  accepted: boolean
  sessionId: string
}

interface Options {
  action: 'OpenTable' | 'ChangeTable' | 'CloseTable'
  version?: number
  selection?: string
  accepted: string
  rejected: string
  uncertain: string
  absent?: string
  basketBlocked?: string
  refreshError?: string
  confirmed?(receipt: Verified): void
  refresh(receipt: Verified): void | Promise<void>
}

type Prepare = (signal: AbortSignal) => PreparedCommand | Promise<PreparedCommand | string>
type Task = { prepare: Prepare } | { entry: JournalEntry; replay: boolean }

/** Table selection owns a new confirmation. The signed-in view owns recovery of a saved request. */
export function useTableOperation(port: OrderingEntryPort, options: Options) {
  const [busyVersion, setBusyVersion] = useState<number>()
  const [settled, setSettled] = useState<{ receipt: Verified; cleanup: boolean }>()
  const [retry, setRetry] = useState<CommandSnapshot>()
  const [message, setMessage] = useState('')
  const locked = useRef(false)
  const draft = useRef<AbortController | null>(null)
  const busy = busyVersion !== undefined
  const version = busyVersion ?? options.version ?? 0
  const commands = useTableCommands(port, options.action, version)
  const { signal, entries, loaded } = commands
  useEffect(() => () => { draft.current?.abort() }, [signal, options.selection])

  async function finish(receipt: Verified, owner: AbortSignal, retryCleanup: boolean) {
    try {
      if (retryCleanup) await commands.cleanup(receipt.original)
      else await commands.finalize(receipt.original)
    } catch {
      if (!owner.aborted) setSettled({ receipt, cleanup: true })
      return
    }
    if (owner.aborted) return
    commands.forget(receipt.original)
    setSettled({ receipt, cleanup: false })
    try { await options.refresh(receipt) }
    catch { if (!owner.aborted) setMessage(options.refreshError ?? 'อ่านข้อมูลโต๊ะล่าสุดไม่ได้ กรุณารีเฟรชข้อมูล') }
  }

  async function submit(prepare: Prepare) {
    const owner = new AbortController()
    draft.current = owner
    try {
      const command = await prepare(owner.signal)
      if (owner.signal.aborted) return
      if (typeof command === 'string') { setMessage(command); return }
      return await commands.send(command, owner.signal)
    } finally { draft.current = null }
  }

  async function run(task?: Task) {
    if (locked.current || !loaded || !signal || signal.aborted) return
    if (task && settled?.cleanup) return
    if (task && 'prepare' in task && entries.length) return
    if (task && 'entry' in task) {
      const { entry, replay } = task
      if (!entries.includes(entry) || entry.command.employeeId !== port.client.employeeId) return
      if (replay && (entry.state !== 'pending' || (options.action !== 'OpenTable' && entry.command !== retry))) return
    }
    locked.current = true
    setBusyVersion(version)
    setMessage('')
    setRetry(undefined)
    try {
      if (!task) {
        if (settled?.cleanup) await finish(settled.receipt, signal, true)
        return
      }
      setSettled(undefined)
      const attempt = 'prepare' in task ? await submit(task.prepare)
        : { original: task.entry.command, outcome: await commands.check(task.entry.command, task.replay) }
      if (!attempt || signal.aborted) return
      const { original, outcome: { result, recoveryRecorded } } = attempt
      if (result.kind === 'durable') {
        const reply = result.response.result
        const receipt = { original, accepted: reply.status === 'BranchAccepted', sessionId: reply.tableSessionId! }
        options.confirmed?.(receipt)
        if (recoveryRecorded) await finish(receipt, signal, false)
        else setSettled({ receipt, cleanup: true })
      } else if (result.kind === 'noDurableResult' && 'entry' in task && task.entry.state === 'pending' && options.absent) {
        setRetry(original)
        setMessage(options.absent)
      } else setMessage(options.uncertain)
    } catch (error) {
      if (!signal.aborted) setMessage(error instanceof CloseBasketBlocked && options.basketBlocked ? options.basketBlocked : options.uncertain)
    } finally {
      locked.current = false
      if (!signal.aborted) setBusyVersion(undefined)
    }
  }

  return {
    busy, version, retry, loaded: loaded && !settled?.cleanup, failed: commands.failed, cleaning: !!settled?.cleanup,
    entries: settled?.cleanup ? [] : entries,
    reload() { setMessage(''); setRetry(undefined); commands.reload() },
    send(prepare: Prepare) { void run({ prepare }) },
    check(entry: JournalEntry, replay = false) { void run({ entry, replay }) },
    feedback: <>
      {settled && (settled.cleanup || entries.length > 0) && <p>ผลของคำขอ {settled.receipt.original.requestId}</p>}
      {settled && <p role="status">{settled.receipt.accepted ? options.accepted : options.rejected}</p>}
      {settled?.cleanup && <>
        <p role="alert">สาขาบันทึกผลแล้ว แต่ยังล้างคำขอในเครื่องไม่ได้</p>
        <button disabled={busy || !loaded} onClick={() => { void run() }}>ล้างคำขอที่ทราบผลแล้วในเครื่อง</button>
      </>}
      {message && <p role="status">{message}</p>}
    </>,
  }
}

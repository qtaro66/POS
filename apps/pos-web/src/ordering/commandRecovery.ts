import { boundedRead } from '../shell/systemReadDeadline.ts'
import { validateCommandReceipt, type createOrderingClient, type CommandQueryResult, type CommandResult, type CommandSnapshot, type PreparedCommand } from '../api/orderingClient.ts'
import { readBasket } from './basketStore.ts'
import { sameCommand, type CommandJournal } from './commandJournal.ts'

type Client = ReturnType<typeof createOrderingClient>
type Target = string | CommandSnapshot
export class SavedCommandMismatch extends Error {}
export class CloseBasketBlocked extends Error {}
export interface RecoveryOutcome<T> { readonly result: T; readonly recoveryRecorded: boolean }

/** Explicit calls only. Construction, reload and listing never send a mutation. */
export function createCommandRecovery(client: Client, journal: CommandJournal) {
  async function load(target: Target, withCloseBasket = false) {
    const saved = await journal.load(client.scope, typeof target === 'string' ? target : target.requestId, withCloseBasket)
    if (saved && typeof target !== 'string' && !sameCommand(saved.command, target)) throw new SavedCommandMismatch('Saved command changed.')
    if (!saved) throw new SavedCommandMismatch('Command recovery entry is missing.')
    return saved
  }
  async function requirePending(command: CommandSnapshot, signal?: AbortSignal, dispatch = false) {
    const checkBasket = dispatch && command.action === 'CloseTable'
    const latest = await boundedRead(signal, () => load(command, checkBasket))
    signal?.throwIfAborted()
    if (latest.state !== 'pending') throw new Error('Command already resolved.')
    if (checkBasket) {
      if (!('closeBasket' in latest)) throw new Error('Close basket was not checked.')
      if (latest.closeBasket === undefined) return
      const basket = readBasket(latest.closeBasket)
      if (basket.lines.length || basket.pendingRequestId || basket.pendingPrice) throw new CloseBasketBlocked('Local basket must be cleared before closing.')
    }
  }
  async function record<T extends CommandResult | CommandQueryResult>(command: CommandSnapshot, result: T): Promise<RecoveryOutcome<T>> {
    if (result.kind !== 'durable') return { result, recoveryRecorded: true }
    try { await journal.resolve(command); return { result, recoveryRecorded: true } }
    catch { return { result, recoveryRecorded: false } }
  }
  async function lookup(command: CommandSnapshot, signal?: AbortSignal): Promise<RecoveryOutcome<CommandQueryResult>> {
    let result: CommandQueryResult
    try {
      result = await boundedRead(signal, request => client.commandStatus(command.requestId, request))
      signal?.throwIfAborted()
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) throw error
      return { result: { kind: 'unavailable', reason: signal?.aborted ? 'aborted' : 'timeout' }, recoveryRecorded: true }
    }
    if (result.kind === 'durable') {
      try { validateCommandReceipt(result.response, command) }
      catch { return { result: { kind: 'unavailable', reason: 'protocol' }, recoveryRecorded: true } }
    }
    return record(command, result)
  }
  async function inspect(target: Target, signal?: AbortSignal, dispatch = false) {
    const saved = await boundedRead(signal, () => load(target))
    const checked = await lookup(saved.command, signal)
    // An absence can authorize an explicit replay only while the displayed command is still pending.
    if (checked.result.kind === 'noDurableResult' && (typeof target !== 'string' || saved.command.action !== 'SubmitOrder')) {
      if (saved.state !== 'pending') throw new Error('Command already resolved.')
      await requirePending(saved.command, signal, dispatch)
    }
    return { saved, checked }
  }
  return {
    // Basket retries must retain the exact snapshot that was queried across menu checks.
    inspect,
    list: () => journal.list(client.scope),
    async send(command: PreparedCommand, signal?: AbortSignal, startSignal = signal): Promise<RecoveryOutcome<CommandResult>> {
      startSignal?.throwIfAborted()
      const snapshot = client.snapshot(command)
      // Commit the request before any network operation. Never overwrite an existing ID.
      if (!await journal.add(snapshot)) throw new Error('Command already journaled; recover or explicitly retry it.')
      // A second tab can change the committed row before dispatch. The basket has its own staging transaction.
      if (snapshot.action !== 'SubmitOrder') await requirePending(snapshot, startSignal, true)
      startSignal?.throwIfAborted()
      return record(snapshot, await client.execute(command, signal))
    },
    async recover(target: Target, signal?: AbortSignal) {
      return (await inspect(target, signal)).checked
    },
    // A table view can retire the preflight GET without cancelling a POST that already started.
    async retry(target: Target, signal?: AbortSignal, lookupSignal = signal): Promise<RecoveryOutcome<CommandResult | CommandQueryResult>> {
      const { saved, checked } = await inspect(target, lookupSignal, true)
      const snapshot = saved.command
      if (lookupSignal?.aborted) return { result: { kind: 'unavailable', reason: 'aborted' }, recoveryRecorded: true }
      // NoDurableResult is unresolved. Only this explicit retry call permits a POST.
      if (checked.result.kind !== 'noDurableResult' || saved.state === 'resolved') return checked
      const command = client.restore(snapshot)
      return record(snapshot, await client.execute(command, signal))
    },
    // The caller must first apply the durable result to its own basket/workspace state.
    async finalize(target: Target) {
      // The journal compares the full snapshot and resolved state inside its delete transaction.
      await journal.finalize(typeof target === 'string' ? (await load(target)).command : target)
    },
  }
}

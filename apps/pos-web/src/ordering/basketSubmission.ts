import { boundedRead } from '../shell/systemReadDeadline.ts'
import type { createOrderingClient, CommandSnapshot, CommandQueryResult, CommandResult } from '../api/orderingClient.ts'
import type { CommandResponse, SessionDetail } from '../api/orderingContracts.ts'
import { createBasketStore, readBasket, sameBasket, type BasketRecord } from './basketStore.ts'
import { createCommandJournal } from './commandJournal.ts'
import { createCommandRecovery, type RecoveryOutcome } from './commandRecovery.ts'
import { blockReason, rejectionFeedback, selectionIssues, type SelectionFeedback } from './basketSelection.ts'
import { basketWireLines } from './draftPriceBasket.ts'

type Client = ReturnType<typeof createOrderingClient>
type BlockReason = 'draftPriceRejected' | 'busy' | 'cancelled' | 'storageUnavailable' | 'staleBasket' | 'missingBasket' | 'emptyBasket' | 'sessionUnavailable' | 'sessionLocked' | 'tableChanged' | 'catalogUnavailable' | 'catalogChanged' | 'selectionUnavailable' | 'invalidSelection' | 'localWriteFailed' | 'invalidRequest'
export type BasketSubmissionResult =
  | { readonly kind: 'blocked'; readonly reason: BlockReason; readonly feedback?: SelectionFeedback; readonly requestId?: string }
  | { readonly kind: 'pending'; readonly requestId: string; readonly result?: CommandQueryResult | CommandResult }
  | { readonly kind: 'durable'; readonly requestId: string; readonly response: CommandResponse; readonly localApplied: boolean; readonly feedback?: SelectionFeedback }

/** No I/O on construction; each submission/retry is explicitly requested by its caller. */
export function createBasketSubmission(client: Client, factory?: IDBFactory,
  reviewSession?: (session: SessionDetail['session']) => 'tableChanged' | 'sessionLocked' | null) {
  const baskets = createBasketStore(factory), journal = createCommandJournal(factory)
  const active = new Set<string>()
  type Durable = Extract<BasketSubmissionResult, { kind: 'durable' }>
  // A failed marker write leaves a pending row despite a real Branch receipt. Remember it
  // for this authenticated editor only. Reopening still requires the original status GET.
  const confirmed = new Map<string, { basket: BasketRecord; command: CommandSnapshot; outcome: Durable }>()
  function confirmedFor(basket: BasketRecord | null) {
    const saved = basket?.pendingRequestId ? confirmed.get(basket.pendingRequestId) : undefined
    return saved && sameBasket(basket, saved.basket) ? structuredClone(saved.outcome) : null
  }
  const owner = Object.freeze({ ...client.scope, employeeId: client.employeeId })
  const scope = (tableSessionId: string) => ({ ...owner, tableSessionId })

  const load = (id: string, signal?: AbortSignal) => boundedRead(signal, () => baskets.load(scope(id)))

  async function preflight(basket: BasketRecord, signal?: AbortSignal): Promise<{ reason: BlockReason; feedback?: SelectionFeedback } | undefined> {
    if (signal?.aborted) return { reason: 'cancelled' }
    const detail = await boundedRead(signal, request => client.sessionDetail(basket.tableSessionId, request)).catch(() => null)
    if (signal?.aborted) return { reason: 'cancelled' }
    if (detail?.kind !== 'ok') return { reason: 'sessionUnavailable' }
    if (detail.value.session.status !== 'Ordering') return { reason: 'sessionLocked' }
    const issue = reviewSession?.(detail.value.session)
    if (issue) return { reason: issue }
    const menu = await boundedRead(signal, request => client.sessionMenu(basket.tableSessionId, request)).catch(() => null)
    if (signal?.aborted) return { reason: 'cancelled' }
    // A list or Sent refresh may have observed a move while the menu was loading.
    const latestIssue = reviewSession?.(detail.value.session)
    if (latestIssue) return { reason: latestIssue }
    if (menu?.kind !== 'ok') return { reason: 'catalogUnavailable' }
    if (menu.value.masterDataVersion !== basket.sessionMasterDataVersion) return { reason: 'catalogChanged' }
    const issues = selectionIssues(basket.lines, menu.value)
    if (issues.length) return { reason: blockReason(issues[0]), feedback: { basket, issues } }
  }

  function boundRecovery(basket: BasketRecord, knownCommand?: CommandSnapshot) {
    const owner = scope(basket.tableSessionId)
    // The same guard runs on the initial load and after a missing Branch result.
    return createCommandRecovery(client, {
      ...journal,
      load: () => baskets.loadSubmission(owner, basket, knownCommand),
    })
  }

  async function finish(basket: BasketRecord, command: CommandSnapshot, outcome: RecoveryOutcome<CommandQueryResult | CommandResult>): Promise<BasketSubmissionResult> {
    const requestId = basket.pendingRequestId!
    if (outcome.result.kind === 'draftPriceRejected') {
      if (outcome.result.requestId !== requestId) return { kind: 'pending', requestId, result: outcome.result }
      try { await baskets.retireDraftSubmission(scope(basket.tableSessionId), basket, command); return { kind: 'blocked', reason: 'draftPriceRejected', requestId } }
      catch { return { kind: 'pending', requestId, result: outcome.result } }
    }
    if (outcome.result.kind !== 'durable') return { kind: 'pending', requestId, result: outcome.result }
    let localApplied = false, target = basket
    if (outcome.recoveryRecorded) {
      try {
        const applied = await baskets.apply(scope(basket.tableSessionId), basket, command, outcome.result.response)
        if (applied.kind === 'rejected') target = applied.basket
        localApplied = true
      } catch { /* Preserve the durable Branch outcome even if local application fails. */ }
    }
    const feedback = rejectionFeedback(outcome.result.response, target)
    const result: Durable = { kind: 'durable', requestId, response: outcome.result.response, localApplied, ...(feedback && { feedback }) }
    if (localApplied) confirmed.delete(requestId)
    else confirmed.set(requestId, structuredClone({ basket, command, outcome: result }))
    return result
  }

  async function run(tableSessionId: string, expected: BasketRecord, action: 'submit' | 'recover' | 'retry', signal?: AbortSignal): Promise<BasketSubmissionResult> {
    let currentRequestId: string | undefined
    if (active.has(tableSessionId)) return { kind: 'blocked', reason: 'busy' }
    active.add(tableSessionId)
    try {
      if (signal?.aborted) return { kind: 'blocked', reason: 'cancelled' }
      const snapshot = readBasket(expected)
      let basket = await load(tableSessionId, signal)
      if (signal?.aborted) return { kind: 'blocked', reason: 'cancelled' }
      if (!basket) return { kind: 'blocked', reason: 'missingBasket' }
      if (!sameBasket(basket, snapshot)) return { kind: 'blocked', reason: 'staleBasket' }
      if (basket.pendingPrice || basket.draftPrices?.some(entry => entry?.invalid)) return { kind: 'blocked', reason: 'draftPriceRejected' }
      if (basket.pendingRequestId) {
        const requestId = basket.pendingRequestId
        currentRequestId = requestId
        const known = confirmedFor(basket)
        if (action === 'submit') return known ?? { kind: 'pending', requestId }
        const bound = basket
        const recovery = boundRecovery(bound, confirmed.get(requestId)?.command)
        const { saved: entry, checked } = await recovery.inspect(requestId, signal)
        if (checked.result.kind !== 'durable' && confirmed.has(requestId)) {
          return known ?? { kind: 'pending', requestId, result: checked.result }
        }
        if (checked.result.kind !== 'noDurableResult' || action === 'recover' || entry.state === 'resolved') {
          return await finish(bound, entry.command, checked)
        }
        const latest = await boundedRead(signal, () => baskets.loadSubmission(scope(tableSessionId), bound, entry.command))
        if (latest.state !== 'pending') return { kind: 'pending', requestId, result: checked.result }
        const problem = await preflight(basket, signal)
        if (problem) return { kind: 'blocked', ...problem, requestId }
        return await finish(bound, entry.command, await recovery.retry(entry.command, signal))
      }
      if (action !== 'submit') return { kind: 'blocked', reason: 'missingBasket' }
      if (basket.lines.length === 0) return { kind: 'blocked', reason: 'emptyBasket' }
      const problem = await preflight(basket, signal)
      if (problem) return { kind: 'blocked', ...problem }
      if (signal?.aborted) return { kind: 'blocked', reason: 'cancelled' }
      let command
      try { command = client.snapshot(client.prepareSubmitOrder(tableSessionId, basketWireLines(basket))) } catch { return { kind: 'blocked', reason: 'invalidRequest' } }
      try { basket = await baskets.stage(scope(tableSessionId), basket, command) } catch { return { kind: 'blocked', reason: 'localWriteFailed' } }
      currentRequestId = command.requestId
      // Even cancellation after staging retains the frozen original request for recovery.
      if (signal?.aborted) return { kind: 'pending', requestId: command.requestId }
      const recovery = boundRecovery(basket)
      return await finish(basket, command, await recovery.retry(command, signal))
    } catch {
      // A storage/adapter exception is never a durable rejection and never permits a replacement ID.
      return { kind: 'blocked', reason: signal?.aborted ? 'cancelled' : 'storageUnavailable', ...(currentRequestId ? { requestId: currentRequestId } : {}) }
    } finally { active.delete(tableSessionId) }
  }
  return {
    load, confirmedFor,
    submit: (tableSessionId: string, expected: BasketRecord, signal?: AbortSignal) => run(tableSessionId, expected, 'submit', signal),
    recover: (tableSessionId: string, expected: BasketRecord, signal?: AbortSignal) => run(tableSessionId, expected, 'recover', signal),
    retry: (tableSessionId: string, expected: BasketRecord, signal?: AbortSignal) => run(tableSessionId, expected, 'retry', signal),
  }
}

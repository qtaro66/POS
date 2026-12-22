import type { QueryResult } from '../api/orderingClient.ts'
import { systemRead } from './systemReadDeadline.ts'
import { parsePrintAttentionPage, type PrintAttentionPage } from '../api/printAttentionContracts.ts'

export interface PrintAttentionPort { printAttention?: (cursor?: string, signal?: AbortSignal) => Promise<QueryResult<PrintAttentionPage>> }
interface State { readonly phase: 'unsupported' | 'loading' | 'ready' | 'unavailable'; readonly page: PrintAttentionPage | null; readonly pageNumber: number }
function observationKey(value: string) {
  const [whole, fraction = ''] = value.replace(/(?:Z|\+00:00)$/, '').split('.')
  return `${whole}.${fraction.padEnd(7, '0')}`
}

/** Bounded, read-only pages. No dispatch, recovery, retry or printer access. */
export function createPrintAttention(port: PrintAttentionPort) {
  let state: State = Object.freeze({ phase: port.printAttention ? 'loading' : 'unsupported', page: null, pageNumber: 1 })
  let epoch = 0, abort: AbortController | undefined
  const cursors = new Set<string>()
  const listeners = new Set<() => void>()
  function update(next: State) { state = Object.freeze(next); for (const listener of listeners) listener() }
  function cancel() { epoch++; abort?.abort() }
  async function read(cursor?: string, pageNumber = 1, observedAt?: string) {
    cancel()
    if (cursor === undefined) cursors.clear()
    if (!port.printAttention) { update({ phase: 'unsupported', page: null, pageNumber: 1 }); return }
    const current = epoch, controller = new AbortController()
    abort = controller
    update({ phase: 'loading', page: null, pageNumber })
    try {
      const result = await systemRead(controller, () => port.printAttention!(cursor, controller.signal))
      if (current !== epoch || controller.signal.aborted) return
      const page = result.kind === 'ok' ? parsePrintAttentionPage(result.value) : null
      const valid = page !== null && (cursor === undefined || page.nextCursor !== cursor)
        && (page.nextCursor === null || !cursors.has(page.nextCursor))
        && (observedAt === undefined || observationKey(page.observedAt) === observationKey(observedAt))
      if (valid && page.nextCursor !== null) cursors.add(page.nextCursor)
      if (page) { page.items.forEach(Object.freeze); Object.freeze(page.items); Object.freeze(page) }
      update({ phase: valid ? 'ready' : 'unavailable', page: valid ? page : null, pageNumber })
    } catch { if (current === epoch) update({ phase: 'unavailable', page: null, pageNumber }) }
  }
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    refresh: () => read(), cancel,
    next() { return state.phase === 'ready' && state.page?.nextCursor ? read(state.page.nextCursor, state.pageNumber + 1, state.page.observedAt) : Promise.resolve() },
  }
}

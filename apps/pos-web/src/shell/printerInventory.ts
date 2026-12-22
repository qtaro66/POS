import type { QueryResult } from '../api/orderingClient.ts'
import { systemRead } from './systemReadDeadline.ts'
import { parsePrinterInventoryPage, type PrinterInventoryPage } from '../api/printerInventoryContracts.ts'

export interface PrinterInventoryPort { printerInventory?: (after?: string, signal?: AbortSignal) => Promise<QueryResult<PrinterInventoryPage>> }
interface State { readonly phase: 'unsupported' | 'loading' | 'ready' | 'unavailable'; readonly page: PrinterInventoryPage | null; readonly pageNumber: number }
export function createPrinterInventory(port: PrinterInventoryPort) {
  let state: State = Object.freeze({ phase: port.printerInventory ? 'loading' : 'unsupported', page: null, pageNumber: 1 })
  let epoch = 0, abort: AbortController | undefined
  const listeners = new Set<() => void>()
  function update(next: State) { state = Object.freeze(next); for (const listener of listeners) listener() }
  function cancel() { epoch++; abort?.abort() }
  async function read(after?: string, pageNumber = 1) {
    cancel()
    if (!port.printerInventory) { update({ phase: 'unsupported', page: null, pageNumber: 1 }); return }
    const current = epoch, controller = new AbortController()
    abort = controller; update({ phase: 'loading', page: null, pageNumber })
    try {
      const result = await systemRead(controller, () => port.printerInventory!(after, controller.signal))
      if (current !== epoch || controller.signal.aborted) return
      const page = result.kind === 'ok' ? parsePrinterInventoryPage(result.value, after) : null
      if (page) { page.items.forEach(Object.freeze); Object.freeze(page.items); Object.freeze(page) }
      update({ phase: page ? 'ready' : 'unavailable', page, pageNumber })
    } catch { if (current === epoch) update({ phase: 'unavailable', page: null, pageNumber }) }
  }
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    refresh: () => read(), cancel,
    next() { return state.phase === 'ready' && state.page?.nextAfterPrinterId ? read(state.page.nextAfterPrinterId, state.pageNumber + 1) : Promise.resolve() },
  }
}

import { parseCashSaleResult, type CashCommandArguments, type CashSaleResult } from '../api/cashSaleContracts.ts'
import type { OrderingReadClient } from './readController.ts'

export type CashCompleted = (args: CashCommandArguments, body: unknown, tableId?: string) => void
type PrintState = 'ready' | 'busy' | 'simulated' | 'failed' | 'unknown'
type Issue = { receipt: string; status: 'failed' | 'unknown' }
interface Completion {
  sale: CashSaleResult
  tableId?: string
  showingChange: boolean
  print: PrintState
  text?: string
}
interface Snapshot {
  latest?: Completion
  issues: readonly Issue[]
}

// Owned by the authenticated workspace, independent of selection and the visible shell page.
export function createCashCompletion(client: OrderingReadClient) {
  const listeners = new Set<() => void>()
  let snapshot: Snapshot = { issues: [] }
  let timer: ReturnType<typeof setTimeout> | undefined
  let active = false
  function update(value: Snapshot) {
    snapshot = value
    listeners.forEach(listener => listener())
  }

  function complete(args: CashCommandArguments, body: unknown, tableId?: string) {
    if (!active) return
    if (!client.scope || !client.employeeId) throw new Error('Cash owner unavailable.')
    const sale = { ...parseCashSaleResult(body, args, { employeeId: client.employeeId, deviceId: client.scope.deviceId }) }
    if (snapshot.latest?.sale.receiptNumber === sale.receiptNumber) return
    clearTimeout(timer)
    // The simulation DTO has no server commit timestamp. Start on verified acknowledgement.
    timer = setTimeout(() => {
      const current = snapshot.latest
      if (active && current?.sale === sale) update({ ...snapshot, latest: { ...current, showingChange: false } })
    }, 10000)
    update({ ...snapshot, latest: { sale, tableId, showingChange: true, print: 'ready' } })
    return sale.tableSessionId
  }

  async function simulate(receipt: string, fail: boolean) {
    const current = snapshot.latest
    if (!active || !client.simulateReceipt || current?.sale.receiptNumber !== receipt || current.print !== 'ready') return
    update({ ...snapshot, latest: { ...current, print: 'busy' } })
    let print: PrintState = 'unknown', text: string | undefined
    try {
      const result = await client.simulateReceipt(receipt, fail)
      if ('status' in result && result.status === 200) {
        const body = result.body as { status?: unknown; text?: unknown } | null
        if (body?.status === 'Simulated' && typeof body.text === 'string' && body.text.trim()) {
          print = 'simulated'
          text = body.text
        } else if (body?.status === 'Failed' && body.text == null) print = 'failed'
      }
    } catch { /* An uncertain print is never retried automatically. */ }
    if (!active) return
    // A slow printer response can report a problem on an older receipt, never replace the next sale.
    const latest = snapshot.latest
    const issues: readonly Issue[] = print === 'failed' || print === 'unknown'
      ? [...snapshot.issues, { receipt, status: print }] : snapshot.issues
    update({ issues, latest: latest?.sale === current.sale ? { ...latest, print, text } : latest })
  }

  return {
    complete, simulate, canSimulate: !!client.simulateReceipt,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    getSnapshot: () => snapshot,
    connect() {
      active = true
      return () => { active = false; clearTimeout(timer) }
    },
  }
}

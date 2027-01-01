import { parseCashSaleResult, type CashCommandArguments, type CashSaleResult } from '../api/cashSaleContracts.ts'
import { parseCashHistoryReceiptEvidence, type CashHistoryReceiptSimulation } from '../api/cashHistoryContextContracts.ts'
import { boundedRead } from '../shell/systemReadDeadline.ts'
import type { OrderingReadClient } from './readController.ts'

export type CashCompleted = (args: CashCommandArguments, body: unknown, tableId?: string) => void
type PrintState = 'ready' | 'busy' | 'simulated' | 'failed' | 'unknown'
export type CashHistoryTarget = Readonly<{
  branchId: string
  businessDate: string
  receipt: string
  requestId: string
  tableSessionId: string
}>
type Issue = CashHistoryTarget & {
  status: 'failed' | 'unknown'
  lookup?: 'checking' | 'missing' | 'unavailable'
}
interface Completion {
  sale: CashSaleResult
  target: CashHistoryTarget
  tableId?: string
  showingChange: boolean
  print: PrintState
  text?: string
}
interface Snapshot {
  latest?: Completion
  confirmedReceipt?: string
  issues: readonly Issue[]
}

// Owned by the authenticated workspace, independent of selection and the visible shell page.
export function createCashCompletion(client: OrderingReadClient) {
  const listeners = new Set<() => void>()
  let snapshot: Snapshot = { issues: [] }
  let timer: ReturnType<typeof setTimeout> | undefined
  let owner: AbortController | undefined
  function update(value: Snapshot) {
    snapshot = value
    listeners.forEach(listener => listener())
  }

  function complete(args: CashCommandArguments, body: unknown, tableId?: string) {
    if (!owner) return
    if (!client.scope || !client.employeeId) throw new Error('Cash owner unavailable.')
    const sale = { ...parseCashSaleResult(body, args, { employeeId: client.employeeId, deviceId: client.scope.deviceId }) }
    if (snapshot.latest?.sale.receiptNumber === sale.receiptNumber) return
    clearTimeout(timer)
    // The simulation DTO has no server commit timestamp. Start on verified acknowledgement.
    timer = setTimeout(() => {
      const current = snapshot.latest
      if (owner && current?.sale === sale) update({ ...snapshot, latest: { ...current, showingChange: false } })
    }, 10000)
    const target = Object.freeze({
      branchId: client.scope.branchId, businessDate: sale.businessDate, receipt: sale.receiptNumber,
      requestId: args[3], tableSessionId: sale.tableSessionId,
    })
    update({ issues: snapshot.issues, latest: { sale, target, tableId, showingChange: true, print: 'ready' } })
    return sale.tableSessionId
  }

  async function simulate(receipt: string, fail: boolean) {
    const current = snapshot.latest
    const session = owner
    if (!session || !client.simulateReceipt || current?.sale.receiptNumber !== receipt || current.print !== 'ready') return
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
    if (session.signal.aborted) return
    // A slow printer response can report a problem on an older receipt, never replace the next sale.
    const latest = snapshot.latest
    const issues: readonly Issue[] = print === 'failed' || print === 'unknown'
      ? [...snapshot.issues, { ...current.target, status: print }] : snapshot.issues
    update({ ...snapshot, issues, latest: latest?.sale === current.sale ? { ...latest, print, text } : latest })
  }

  // Unknown only. Read the original cash request without repeating any command.
  async function checkReceipt(requestId: string) {
    const session = owner
    const read = client.cashHistoryReceiptEvidence
    const branch = client.scope?.branchId
    const issue = snapshot.issues.find(item => item.requestId === requestId)
    if (!session || !read || !branch || issue?.status !== 'unknown' || issue.lookup === 'checking') return
    const checking: Issue = { ...issue, lookup: 'checking' }
    update({ ...snapshot, issues: snapshot.issues.map(item => item === issue ? checking : item) })

    let outcome: CashHistoryReceiptSimulation | null | undefined
    try {
      const result = await boundedRead(session.signal, signal => read(requestId, signal))
      if (result.kind === 'ok') {
        const evidence = parseCashHistoryReceiptEvidence(result.value, branch, requestId)
        if (evidence.receiptNumber === issue.receipt && evidence.tableSessionId === issue.tableSessionId) {
          outcome = evidence.simulation
        }
      }
    } catch { /* Keep the original uncertainty on timeout, transport or protocol failure. */ }
    if (session.signal.aborted || !snapshot.issues.includes(checking)) return
    if (!outcome) {
      const lookup = outcome === null ? 'missing' : 'unavailable'
      update({ ...snapshot, issues: snapshot.issues.map(item => item === checking ? { ...issue, lookup } : item) })
      return
    }

    const { latest, issues } = snapshot
    const success = outcome.status === 'Simulated'
    const matchesLatest = latest?.target.requestId === requestId && latest.sale.receiptNumber === issue.receipt
    update({
      latest: matchesLatest ? { ...latest, print: success ? 'simulated' : 'failed', text: outcome.text ?? undefined } : latest,
      confirmedReceipt: success ? issue.receipt : snapshot.confirmedReceipt,
      issues: success ? issues.filter(item => item !== checking)
        : issues.map(item => item === checking ? { ...issue, status: 'failed', lookup: undefined } : item),
    })
  }

  return {
    complete, simulate, canSimulate: !!client.simulateReceipt,
    checkReceipt, canCheckReceipt: !!client.cashHistoryReceiptEvidence,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    getSnapshot: () => snapshot,
    connect() {
      const session = new AbortController()
      owner = session
      return () => { owner = undefined; session.abort(); clearTimeout(timer) }
    },
  }
}

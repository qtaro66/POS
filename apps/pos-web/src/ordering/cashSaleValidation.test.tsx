import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createOrderingClient } from '../api/orderingClient.ts'
import { parseCashSaleResult, validateCashCommandArguments } from '../api/cashSaleContracts.ts'
import { cashRecovery } from './CashReloadRecovery.tsx'

const session = { serviceOrigin: 'https://branch.example.test', branchId: 'BRANCH', deviceId: 'DEVICE', employeeId: 'EMPLOYEE', deviceCredential: 'v1.test', employeeSessionToken: 'v1.test-session' }
const scope = [session.serviceOrigin, session.branchId, session.deviceId, session.employeeId]
const args = ['complete-cash-sale', 'SESSION', 2, 'REQUEST', '2026-12-04T05:00:00Z', 120] as const
const good = () => ({ tableSessionId: 'SESSION', expectedVersion: 2, employeeId: 'EMPLOYEE', deviceId: 'DEVICE',
  shiftId: 'SHIFT', storeSessionId: 'STORE', businessDate: '2026-12-04', tenderedAmount: 120,
  appliedAmount: 100, changeAmount: 20, receiptNumber: 'TEST-001', printStatus: 'QueuedForSimulation' })
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
function client(body: unknown, status = 200) {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => json(body, status))
  return { client: createOrderingClient(session, { fetch }), fetch }
}
beforeEach(() => sessionStorage.clear())

describe('cash response identity, arithmetic and recovery', () => {
  const malformed: [string, unknown][] = [
    ['null', null], ['empty', {}], ['array', []],
    ['other session', { ...good(), tableSessionId: 'OTHER' }],
    ['other employee', { ...good(), employeeId: 'OTHER' }],
    ['other device', { ...good(), deviceId: 'OTHER' }],
    ['other version', { ...good(), expectedVersion: 3 }],
    ['other tender', { ...good(), tenderedAmount: 130, changeAmount: 30 }],
    ['negative applied', { ...good(), appliedAmount: -100, changeAmount: 220 }],
    ['negative change', { ...good(), appliedAmount: 130, changeAmount: -10 }],
    ['fractional cent', { ...good(), appliedAmount: 99.999, changeAmount: 20.001 }],
    ['unbalanced', { ...good(), changeAmount: 10 }],
    ['nonfinite', { ...good(), changeAmount: Infinity }],
    ['missing receipt', { ...good(), receiptNumber: undefined }],
    ['control receipt', { ...good(), receiptNumber: 'TEST\n001' }],
    ['missing shift', { ...good(), shiftId: null }],
    ['blank store', { ...good(), storeSessionId: ' ' }],
    ['overflow date', { ...good(), businessDate: '2026-02-30' }],
    ['zero year', { ...good(), businessDate: '0000-01-01' }],
    ['invalid date', { ...good(), businessDate: 'tomorrow' }],
    ['physical status', { ...good(), printStatus: 'Printed' }],
  ]
  it.each(malformed)('keeps original request after malformed 200: %s, then accepts matching recovery', async (_, body) => {
    const first = client(body), recovery = cashRecovery(sessionStorage, scope, first.client.cashStep)
    expect(await recovery.submit(...args)).toEqual({ reason: 'protocol' })
    expect(recovery.pending()).toEqual(args)
    const second = client(good()), restored = cashRecovery(sessionStorage, scope, second.client.cashStep)
    expect(await restored.submit(...restored.pending()!)).toEqual({ status: 200, body: good() })
    expect(restored.pending()).toBeUndefined()
    const wire = (calls: typeof first.fetch.mock.calls) => calls.map(([url, init]) => [url, init.method, init.body, init.headers])
    expect(wire(second.fetch.mock.calls)).toEqual(wire(first.fetch.mock.calls))
  })
  it('also defends recovery when a caller bypasses the HTTP parser', async () => {
    const recovery = cashRecovery(sessionStorage, scope, async () => ({ status: 200, body: { receiptNumber: 'UNBOUND' } }))
    expect(await recovery.submit(...args)).toEqual({ reason: 'protocol' })
    expect(recovery.pending()).toEqual(args)
  })
  it('freezes the recovery owner while a response is pending', async () => {
    const mutable = [...scope]
    let finish!: (value: { status: number; body: unknown }) => void
    const recovery = cashRecovery(sessionStorage, mutable, () => new Promise(resolve => { finish = resolve }))
    const result = recovery.submit(...args)
    mutable[3] = 'OTHER'
    finish({ status: 200, body: { ...good(), employeeId: 'OTHER' } })
    expect(await result).toEqual({ reason: 'protocol' })
    expect(recovery.pending()).toEqual(args)
  })
  it('freezes the authenticated command identity against caller mutation', async () => {
    const mutable = { ...session }, fetch = vi.fn(async (_url: string, _init: RequestInit) => json(good()))
    const client = createOrderingClient(mutable, { fetch })
    mutable.employeeId = 'OTHER'; mutable.deviceId = 'OTHER'
    expect(await client.cashStep(...args)).toEqual({ status: 200, body: good() })
    expect(JSON.parse(fetch.mock.calls[0][1].body as string).context.employeeId).toBe(session.employeeId)
    expect(JSON.parse(fetch.mock.calls[0][1].body as string).context.deviceId).toBe(session.deviceId)
  })
  it.each([{}, null, { schemaVersion: 2, errorCode: 'CashSaleUnavailable' }, { schemaVersion: 1, errorCode: 'Other' },
    { schemaVersion: 1, errorCode: 'CashSaleUnavailable', receiptNumber: 'INJECTED' }])('retains recovery on an unrecognized 409: %j', async body => {
    const h = client(body, 409), recovery = cashRecovery(sessionStorage, scope, h.client.cashStep)
    expect(await recovery.submit(...args)).toEqual({ reason: 'protocol' })
    expect(recovery.pending()).toEqual(args)
  })
  it('preserves existing retirement semantics for the exact known server rejection', async () => {
    const body = { schemaVersion: 1, errorCode: 'CashSaleUnavailable' }, h = client(body, 409)
    const recovery = cashRecovery(sessionStorage, scope, h.client.cashStep)
    expect(await recovery.submit(...args)).toEqual({ status: 409, body })
    expect(recovery.pending()).toBeUndefined()
  })
  it.each([401, 403, 500, 503])('retains the original tuple after HTTP %s', async status => {
    const h = client({ error: 'Unavailable' }, status), recovery = cashRecovery(sessionStorage, scope, h.client.cashStep)
    expect(await recovery.submit(...args)).toEqual({ status, body: null })
    expect(recovery.pending()).toEqual(args)
  })
  it('retains recovery on network loss and never sends when storage cannot commit', async () => {
    const fetch = vi.fn(async () => { throw new Error('Lost response') })
    const client = createOrderingClient(session, { fetch }), recovery = cashRecovery(sessionStorage, scope, client.cashStep)
    expect(await recovery.submit(...args)).toEqual({ reason: 'network' })
    expect(recovery.pending()).toEqual(args)
    sessionStorage.clear(); fetch.mockClear()
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new Error('Storage unavailable') })
    try {
      await expect(recovery.submit(...args)).rejects.toThrow()
      expect(fetch).not.toHaveBeenCalled()
    } finally { write.mockRestore() }
  })
  it('does not remove a replacement stored request when an older receipt arrives', async () => {
    let finish!: (value: { status: number; body: unknown }) => void
    const recovery = cashRecovery(sessionStorage, scope, () => new Promise(resolve => { finish = resolve }))
    const result = recovery.submit(...args), newer: unknown[] = [...args]
    newer[3] = 'NEW-REQUEST'
    sessionStorage.setItem(sessionStorage.key(0)!, JSON.stringify(newer))
    finish({ status: 200, body: good() })
    expect(await result).toEqual({ status: 200, body: good() })
    expect(recovery.pending()).toEqual(newer)
  })
  it('accepts exact cents, including 0.29 and a zero bill, without floating arithmetic errors', () => {
    for (const [tender, applied, change] of [[0.29, 0.19, 0.10], [0, 0, 0], [120, 100, 20]]) {
      const command = [...args] as unknown[]; command[5] = tender
      validateCashCommandArguments(command)
      expect(parseCashSaleResult({ ...good(), tenderedAmount: tender, appliedAmount: applied, changeAmount: change }, command, session).appliedAmount).toBe(applied)
    }
  })
  it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER, Infinity])('rejects invalid version before POST/storage: %s', async version => {
    const h = client(good()), recovery = cashRecovery(sessionStorage, scope, h.client.cashStep)
    await expect(recovery.submit(args[0], args[1], version, args[3], args[4], args[5])).rejects.toThrow()
    expect(h.fetch).not.toHaveBeenCalled(); expect(recovery.pending()).toBeUndefined()
  })
  it.each([-1, 1.001, Infinity, NaN])('rejects invalid money before POST/storage: %s', async money => {
    const h = client(good()), recovery = cashRecovery(sessionStorage, scope, h.client.cashStep)
    await expect(recovery.submit(args[0], args[1], args[2], args[3], args[4], money)).rejects.toThrow()
    expect(h.fetch).not.toHaveBeenCalled(); expect(recovery.pending()).toBeUndefined()
  })
  it('blocks malformed stored commands and replacement employees from taking over', async () => {
    const original = cashRecovery(sessionStorage, scope, async () => ({ reason: 'network' as const }))
    await original.submit(...args)
    const other = cashRecovery(sessionStorage, [...scope.slice(0, 3), 'OTHER'], async () => ({ reason: 'network' as const }))
    expect(other.pending()).toBeUndefined(); expect(original.pending()).toEqual(args)
    const key = sessionStorage.key(0)!
    sessionStorage.setItem(key, JSON.stringify([args[0], args[1], 0, args[3], 'invalid date', -1]))
    expect(() => original.pending()).toThrow()
  })
  it('does not POST invalid commands even when recovery is bypassed', async () => {
    const h = client(good())
    expect(await h.client.cashStep(args[0], '', 0, '', 'invalid', -1)).toEqual({ reason: 'protocol' })
    expect(h.fetch).not.toHaveBeenCalled()
  })
  it('rejects a timestamp year outside the server DateTimeOffset range before transport', async () => {
    const h = client(good())
    expect(await h.client.cashStep(args[0], args[1], args[2], args[3], '0000-01-01T00:00:00Z', args[5])).toEqual({ reason: 'protocol' })
    expect(h.fetch).not.toHaveBeenCalled()
  })
  const paymentReceipt = () => ({ result: { schemaVersion: 1, requestId: 'REQUEST', status: 'BranchAccepted', tableSessionId: 'SESSION',
    tableSessionStatus: 'PaymentPending', tableVersion: 3, errorCode: null, serverReceivedAt: args[4], branchSequence: null }, validationDetails: null })
  it('validates request-payment acceptance before allowing the workspace to refresh', async () => {
    const h = client(paymentReceipt())
    expect(await h.client.cashStep('request-payment', args[1], args[2], args[3], args[4])).toEqual({ status: 200, body: paymentReceipt() })
  })
  it.each(['requestId', 'tableSessionId', 'tableSessionStatus', 'tableVersion'])('request-payment rejects wrong %s', async field => {
    const body = paymentReceipt(), changed = { ...body, result: { ...body.result, [field]: field === 'tableVersion' ? 4 : 'OTHER' } }
    const h = client(changed)
    expect(await h.client.cashStep('request-payment', args[1], args[2], args[3], args[4])).toEqual({ reason: 'protocol' })
  })
})

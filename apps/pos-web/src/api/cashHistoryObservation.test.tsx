import { expect, it, vi } from 'vitest'
import { createOrderingClient } from './orderingClient.ts'
import { validateCashHistoryQuery, type CashHistoryQuery } from './cashHistoryContracts.ts'
import { cashItem, cashPage } from './cashHistoryTestFixtures.ts'

const session = { serviceOrigin: 'https://branch.example', branchId: 'branch', deviceId: 'device', employeeId: 'employee',
  deviceCredential: 'synthetic-device', employeeSessionToken: 'synthetic-session' }
const response = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
it.each([null, [], 'query', 1, { unknownEmployeeFilter: 'other' }, { branchId: 'other' }, { receipt: 'TEST' }, { limit: null }])('rejects malformed or unknown history query %j without transport', async query => {
  expect(() => validateCashHistoryQuery(query as CashHistoryQuery)).toThrow()
  const fetch = vi.fn(async () => response(cashPage()))
  expect((await createOrderingClient(session, { fetch }).cashHistory(query as CashHistoryQuery)).kind).toBe('unavailable')
  expect(fetch).not.toHaveBeenCalled()
})

it('validates against exactly the search sent even if the caller mutates every field before completion', async () => {
  let release!: (value: Response) => void
  const fetch = vi.fn((_url: string, _init: RequestInit) => new Promise<Response>(resolve => { release = resolve }))
  const query: CashHistoryQuery = { businessDate: '2026-11-24', receiptNumber: 'TEST', tableSessionId: 'SESSION-1',
    tableId: 'A01', orderBatchId: 'ORDER-1', paymentMethod: 'Cash', status: 'Completed', limit: 2, cursor: 'original' }
  const original = { ...query }
  const result = createOrderingClient(session, { fetch }).cashHistory(query)
  Object.assign(query, { businessDate: '2026-11-23', receiptNumber: 'OTHER', tableSessionId: 'OTHER', tableId: 'OTHER',
    orderBatchId: 'OTHER', paymentMethod: 'All', status: 'All', limit: 1, cursor: 'changed' })
  release(response(cashPage([cashItem({ tableId: 'A01', orderBatchIds: ['ORDER-1'] })], null, original)))
  expect((await result).kind).toBe('ok')
  const url = new URL(fetch.mock.calls[0][0])
  for (const [key, value] of Object.entries(original)) expect(url.searchParams.get(key)).toBe(String(value))
  expect(fetch).toHaveBeenCalledTimes(1)
})

it.each(['businessDate', 'receiptNumber', 'tableSessionId', 'tableId', 'orderBatchId', 'limit'] as const)('does not accept wrong original %s evidence after caller weakens the query', async key => {
  let release!: (value: Response) => void
  const fetch = vi.fn((_url: string, _init: RequestInit) => new Promise<Response>(resolve => { release = resolve }))
  const query: CashHistoryQuery = { [key]: key === 'limit' ? 1 : key === 'businessDate' ? '2026-11-23' : 'OTHER' }
  const original = { ...query }
  const result = createOrderingClient(session, { fetch }).cashHistory(query)
  delete query[key]
  const items = key === 'limit' ? [cashItem(), cashItem({ requestId: 'SECOND' })] : [cashItem({ tableId: 'A01', orderBatchIds: ['ORDER-1'] })]
  release(response(cashPage(items, null, original)))
  expect((await result).kind).toBe('unavailable')
  expect(fetch).toHaveBeenCalledTimes(1)
})

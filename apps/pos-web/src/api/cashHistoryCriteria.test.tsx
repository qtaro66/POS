import { expect, it } from 'vitest'
import { parseCashHistoryPage, type CashHistoryQuery } from './cashHistoryContracts.ts'
import { cashCriteria, cashItem, cashPage } from './cashHistoryTestFixtures.ts'

const filters: CashHistoryQuery[] = [{ businessDate: '2026-11-24' }, { receiptNumber: 'TEST' }, { tableSessionId: 'SESSION-1' },
  { tableId: 'A01' }, { orderBatchId: 'ORDER-1' }, { paymentMethod: 'Cash' }, { status: 'Completed' }]
it.each(filters)('requires criteria evidence for selected %j, even on empty responses', query => {
  for (const items of [[], [cashItem({ tableId: 'A01', orderBatchIds: ['ORDER-1'] })]]) {
    expect(() => parseCashHistoryPage(cashPage(items), 'branch', query)).toThrow()
    const page = cashPage(items, null, query)
    expect(parseCashHistoryPage(page, 'branch', query).criteria).toEqual(cashCriteria(query))
  }
})

it.each(['businessDate', 'receiptNumber', 'tableSessionId', 'tableId', 'orderBatchId', 'paymentMethod', 'status', 'limit'] as const)('rejects mismatching %s even when the result is empty', key => {
  const page = cashPage([], null, {})
  for (const value of [undefined, key === 'limit' ? 1 : 'wrong']) {
    const criteria = { ...page.criteria, [key]: value }
    if (value === undefined) delete criteria[key]
    expect(() => parseCashHistoryPage({ ...page, criteria }, 'branch', {})).toThrow()
  }
})

it.each([null, [], {}, { ...cashCriteria(), extra: 'ignored' }, { ...cashCriteria(), limit: '20' }])('rejects malformed present evidence %j instead of treating it as legacy', criteria => {
  expect(() => parseCashHistoryPage({ ...cashPage([]), criteria }, 'branch', {})).toThrow()
})

it('retains unfiltered legacy support without fabricating confirmation and does not echo cursors as criteria', () => {
  const legacy = cashPage()
  expect(parseCashHistoryPage(legacy, 'branch', { paymentMethod: 'All', status: 'All' })).toEqual(legacy)
  expect(parseCashHistoryPage(cashPage(), 'branch', { limit: 1 }).criteria).toBeUndefined()
  const query = { businessDate: '2026-11-24', receiptNumber: 'TEST', limit: 1, cursor: 'saved' }
  const value = parseCashHistoryPage(cashPage([cashItem()], null, query), 'branch', query)
  expect(Object.keys(value.criteria!)).toHaveLength(8)
  expect(value.criteria).not.toHaveProperty('cursor')
})

it('distinguishes implicit Branch-default day from an explicitly selected identical day', () => {
  expect(() => parseCashHistoryPage(cashPage([], null, {}), 'branch', { businessDate: '2026-11-24' })).toThrow()
  expect(() => parseCashHistoryPage(cashPage([], null, { businessDate: '2026-11-24' }), 'branch', {})).toThrow()
})

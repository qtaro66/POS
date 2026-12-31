import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { CashHistoryWorkspace } from './CashHistoryWorkspace.tsx'
import { createOrderingClient } from '../api/orderingClient.ts'
import { parseCashHistoryPage, validateCashHistoryQuery, type CashHistoryQuery, type ReceiptOutcome } from '../api/cashHistoryContracts.ts'
import { cashItem, cashPage } from '../api/cashHistoryTestFixtures.ts'

const scope = { serviceOrigin: 'https://branch.example', branchId: 'branch', employeeId: 'VIEWER', deviceId: 'DEVICE', deviceCredential: 'synthetic', employeeSessionToken: 'synthetic' }
const query = { receiptOutcome: 'Failed' } as const
const page = (receiptOutcome: ReceiptOutcome) => ({ ...cashPage([], null, { receiptOutcome }), items: [{ ...cashItem(), receiptOutcome }] })
const select = (value: string) => fireEvent.change(screen.getByLabelText('ผลจำลองใบเสร็จ'), { target: { value } })
const search = () => fireEvent.click(screen.getByRole('button', { name: 'ค้นหาธุรกรรม' }))
const reset = () => fireEvent.click(screen.getByRole('button', { name: 'ล้างตัวกรองธุรกรรม' }))

it.each(['failed', 'All', 'Completed', '', null, false])('rejects invalid receipt outcome %j', receiptOutcome => {
  expect(() => validateCashHistoryQuery({ receiptOutcome } as CashHistoryQuery)).toThrow()
})

it('rejects a missing or conflicting outcome even on empty, unfiltered and continuation pages', () => {
  expect(() => parseCashHistoryPage(cashPage([]), 'branch', query)).toThrow()
  expect(() => parseCashHistoryPage(cashPage([], null, { receiptOutcome: 'Simulated' }), 'branch', query)).toThrow()
  expect(() => parseCashHistoryPage(cashPage([cashItem()], null, query), 'branch', query)).toThrow()
  expect(() => parseCashHistoryPage({ ...page('Failed'), items: page('Simulated').items }, 'branch', { ...query, cursor: 'cursor' })).toThrow()
  expect(() => parseCashHistoryPage({ ...cashPage(), items: page('Unrecorded').items }, 'branch', {})).toThrow()
  expect(parseCashHistoryPage(cashPage([], null, query), 'branch', query).items).toEqual([])
})

it.each(['Failed', 'Simulated', 'Unrecorded'] as const)('binds %s to the outgoing read despite later edits', async receiptOutcome => {
  const params: URLSearchParams[] = []
  const client = createOrderingClient(scope, { fetch: async (url, init) => {
    expect(init?.method).toBe('GET')
    params.push(new URL(String(url)).searchParams)
    return new Response(JSON.stringify(page(receiptOutcome)), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })
  } })
  const draft: CashHistoryQuery = { receiptOutcome }
  const pending = client.cashHistory(draft)
  delete draft.receiptOutcome
  const result = await pending
  expect(params[0].getAll('receiptOutcome')).toEqual([receiptOutcome])
  expect(result).toMatchObject({ kind: 'ok', value: { criteria: { receiptOutcome }, items: [{ status: 'Completed' }] } })
})

it('keeps applied outcome through edits and pagination, then clears the filter', async () => {
  const read = vi.fn().mockResolvedValue({ kind: 'ok', value: cashPage() })
  render(<CashHistoryWorkspace port={{ cashHistory: read }} scopeKey="outcomes" />)
  await screen.findByRole('button', { name: /TEST-001/ })
  select('Failed')
  expect(read).toHaveBeenCalledTimes(1)
  read.mockResolvedValueOnce({ kind: 'ok', value: { ...page('Failed'), nextCursor: 'next' } })
  search()
  await screen.findByText(/ผลจำลองใบเสร็จเมื่อเริ่มค้นหา · จำลองไม่สำเร็จ/)
  select('Simulated')
  expect(within(screen.getByTestId('cash-history-applied-search')).getByText(/จำลองไม่สำเร็จ/)).toBeTruthy()
  read.mockResolvedValueOnce({ kind: 'ok', value: cashPage([cashItem({ requestId: 'second', receiptNumber: 'NEXT-002' })], null, query) })
  fireEvent.click(screen.getByRole('button', { name: 'อ่านธุรกรรมเพิ่มเติม' }))
  await screen.findByRole('button', { name: /NEXT-002/ })
  expect(read.mock.calls.at(-1)![0]).toMatchObject({ receiptOutcome: 'Failed', cursor: 'next' })
  reset()
  await screen.findByRole('button', { name: /TEST-001/ })
  expect(read.mock.calls.at(-1)![0]).toEqual({ limit: 20 })
  expect((screen.getByLabelText('ผลจำลองใบเสร็จ') as HTMLSelectElement).value).toBe('All')
  expect(screen.queryByText(/ผลจำลองใบเสร็จเมื่อเริ่มค้นหา/)).toBeNull()
})

it('ignores a late result after clearing a receipt search', async () => {
  let release!: () => void
  const hold = new Promise<void>(resolve => { release = resolve })
  const read = vi.fn().mockResolvedValue({ kind: 'ok', value: cashPage() })
  render(<CashHistoryWorkspace port={{ cashHistory: read }} scopeKey="late-outcome" />)
  await screen.findByRole('button', { name: /TEST-001/ })
  read.mockImplementationOnce(async () => { await hold; return { kind: 'ok', value: cashPage([], null, query) } })
  select('Failed')
  search()
  reset()
  await screen.findByRole('button', { name: /TEST-001/ })
  await act(async () => { release(); await hold })
  expect(screen.queryByText(/ผลจำลองใบเสร็จเมื่อเริ่มค้นหา/)).toBeNull()
  expect(screen.getByRole('button', { name: /TEST-001/ })).toBeTruthy()
})

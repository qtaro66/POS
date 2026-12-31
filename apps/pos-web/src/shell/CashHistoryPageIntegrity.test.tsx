import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { parseCashHistoryPage, type CashHistoryPage } from '../api/cashHistoryContracts.ts'
import { cashItem, cashPage } from '../api/cashHistoryTestFixtures.ts'
import { CashHistoryWorkspace } from './CashHistoryWorkspace.tsx'

const row = (n: number) => cashItem({ requestId: 'request-' + n, receiptNumber: 'BILL-' + n, tableSessionId: 'session-' + n })
const page = (n: number, cursor: string | null = null) => cashPage([row(n)], cursor, {})
const ok = (value: CashHistoryPage) => ({ kind: 'ok', value })
const next = () => fireEvent.click(screen.getByRole('button', { name: 'อ่านธุรกรรมเพิ่มเติม' }))
const bill = (n: number) => screen.findByRole('button', { name: new RegExp('BILL-' + n) })
const rejected = () => screen.findByText(/ยังอ่านหน้าถัดไปไม่ได้/)

it('rejects two requests referring to the same branch receipt on one page', () => {
  const items = [row(1), { ...row(2), receiptNumber: row(1).receiptNumber }]
  expect(() => parseCashHistoryPage(cashPage(items), 'branch', {})).toThrow()
})

it('distinguishes an empty search from an empty promised continuation', () => {
  expect(parseCashHistoryPage(cashPage([]), 'branch', {}).items).toEqual([])
  expect(() => parseCashHistoryPage(cashPage([]), 'branch', { cursor: 'A' })).toThrow()
})

it('rejects a self-referencing response at the transport boundary', () => {
  expect(() => parseCashHistoryPage(page(2, 'A'), 'branch', { cursor: 'A' })).toThrow()
  expect(parseCashHistoryPage(page(2, 'B'), 'branch', { cursor: 'A' }).nextCursor).toBe('B')
})

it.each([
  ['cursor cycle', page(3, 'A')],
  ['prior receipt under another request', cashPage([row(3), { ...row(4), receiptNumber: row(1).receiptNumber }], null, {})],
  ['prior request under another receipt', cashPage([row(3), { ...row(4), requestId: row(1).requestId }], null, {})],
  ['missing confirmation', cashPage([row(3)])],
  ['empty final page', cashPage([], null, {})],
] as const)('retains the first two pages and selected bill on %s and retries only on demand', async (_, bad) => {
  const read = vi.fn().mockResolvedValueOnce(ok(page(1, 'A'))).mockResolvedValueOnce(ok(page(2, 'B')))
    .mockResolvedValueOnce(ok(bad)).mockResolvedValueOnce(ok(page(3)))
  render(<CashHistoryWorkspace port={{ cashHistory: read }} scopeKey="integrity" />)
  await bill(1)
  const initial = screen.getByTestId('cash-history-applied-search').textContent
  next()
  fireEvent.click(await bill(2))
  next()
  await rejected()
  expect(read).toHaveBeenCalledTimes(3)
  expect(screen.getAllByRole('button', { name: /BILL-/ })).toHaveLength(2)
  expect((await bill(2)).getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByTestId('cash-history-applied-search').textContent).toBe(initial)
  next()
  await bill(3)
  expect(read.mock.calls.map(([query]) => query.cursor)).toEqual([undefined, 'A', 'B', 'B'])
  expect(screen.queryByText(/ยังอ่านหน้าถัดไปไม่ได้/)).toBeNull()
  expect(screen.queryByRole('button', { name: 'อ่านธุรกรรมเพิ่มเติม' })).toBeNull()
})

it('keeps a legacy search unconfirmed and rejects a later upgrade of its evidence', async () => {
  const read = vi.fn().mockResolvedValueOnce(ok(cashPage([row(1)], 'A')))
    .mockResolvedValueOnce(ok(page(2))).mockResolvedValueOnce(ok(cashPage([row(2)])))
  render(<CashHistoryWorkspace port={{ cashHistory: read }} scopeKey="legacy" />)
  await bill(1)
  next()
  await rejected()
  next()
  await bill(2)
  expect(screen.getByText('ยังไม่มีข้อมูลยืนยันเงื่อนไขการค้นหาจากสาขา')).toBeTruthy()
})

it('starts a fresh cursor sequence on refresh even when cursor strings recur in a different order', async () => {
  const read = vi.fn().mockResolvedValueOnce(ok(page(1, 'A'))).mockResolvedValueOnce(ok(page(2, 'B')))
    .mockResolvedValueOnce(ok(page(3, 'B'))).mockResolvedValueOnce(ok(page(4, 'A'))).mockResolvedValueOnce(ok(page(5)))
  render(<CashHistoryWorkspace port={{ cashHistory: read }} scopeKey="refresh" />)
  await bill(1)
  next()
  await bill(2)
  fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติใหม่' }))
  await bill(3)
  next()
  await bill(4)
  next()
  await bill(5)
  expect(screen.getAllByRole('button', { name: /BILL-/ })).toHaveLength(3)
  expect(screen.queryByText(/ยังอ่านหน้าถัดไปไม่ได้/)).toBeNull()
})

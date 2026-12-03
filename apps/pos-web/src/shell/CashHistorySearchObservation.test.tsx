import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { CashHistoryWorkspace } from './CashHistoryWorkspace.tsx'
import { cashItem, cashPage } from '../api/cashHistoryTestFixtures.ts'
import type { CashHistoryPage, CashHistoryQuery } from '../api/cashHistoryContracts.ts'
import type { QueryResult } from '../api/orderingClient.ts'

const ok = (value: CashHistoryPage): QueryResult<CashHistoryPage> => ({ kind: 'ok', value })
const applied = () => screen.getByRole('region', { name: 'เงื่อนไขผลการค้นหาที่แสดง' })
const summaryValue = (label: string) => within(applied()).getByText(label, { selector: 'dt' }).nextElementSibling?.textContent
const changed = () => screen.queryByText(/ยังไม่ได้ใช้ตัวกรองที่แก้ไข/)
const input = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))

it('shows the Branch effective day and separates edited criteria from the displayed result and refresh', async () => {
  const read = vi.fn(async (_query: CashHistoryQuery = {}) => ok(cashPage()))
  render(<CashHistoryWorkspace port={{ cashHistory: read }} scopeKey="owner" />)
  await screen.findByTestId('cash-history-applied-search')
  expect(applied().textContent).toContain('2026-11-24')
  expect(applied().textContent).toContain('วันเริ่มค้นหาจากสาขา')
  expect(changed()).toBeNull()
  input('เลขใบเสร็จ', 'DRAFT')
  expect(changed()).not.toBeNull()
  expect(summaryValue('เลขใบเสร็จ')).toBe('ไม่จำกัด')
  expect(read).toHaveBeenCalledTimes(1)
  click('อ่านประวัติใหม่')
  await screen.findByTestId('cash-history-applied-search')
  expect(read.mock.calls[1][0]).toEqual({ limit: 20 })
  expect(summaryValue('เลขใบเสร็จ')).toBe('ไม่จำกัด')
  expect(changed()).not.toBeNull()
})

it('shows all applied canonical fields after search and explicitly clears to Branch default', async () => {
  const read = vi.fn(async (_query: CashHistoryQuery = {}) => ok(cashPage()))
  render(<CashHistoryWorkspace port={{ cashHistory: read }} scopeKey="owner" />)
  await screen.findByTestId('cash-history-applied-search')
  for (const [label, value] of [['วันธุรกิจ', '2026-11-24'], ['เลขใบเสร็จ', ' TEST '], ['รหัสรอบโต๊ะ', ' SESSION-1 '],
    ['รหัสโต๊ะ ณ คิดเงิน', ' A01 '], ['รหัสชุดออเดอร์เดิม', ' ORDER-1 '], ['ช่องทางชำระ', 'Cash'], ['สถานะธุรกรรม', 'Completed']]) input(label, value)
  click('ค้นหาธุรกรรม')
  await screen.findByTestId('cash-history-applied-search')
  expect(changed()).toBeNull()
  expect(applied().textContent).toContain('วันที่ระบุในการค้นหา')
  for (const [label, value] of [['เลขใบเสร็จ', 'TEST'], ['รหัสรอบโต๊ะ', 'SESSION-1'], ['รหัสโต๊ะ ณ คิดเงิน', 'A01'],
    ['รหัสชุดออเดอร์เดิม', 'ORDER-1'], ['ช่องทางชำระ', 'เงินสด'], ['สถานะธุรกรรม', 'ชำระสำเร็จ']]) expect(summaryValue(label)).toBe(value)
  input('เลขใบเสร็จ', 'TEST  ')
  expect(changed()).toBeNull()
  click('ล้างตัวกรองธุรกรรม')
  await screen.findByTestId('cash-history-applied-search')
  expect(changed()).toBeNull()
  expect(read.mock.calls.at(-1)?.[0]).toEqual({ limit: 20 })
  expect(applied().textContent).toContain('วันเริ่มค้นหาจากสาขา')
})

it('retains applied criteria and initial observation while paging despite edited controls', async () => {
  const read = vi.fn().mockResolvedValueOnce(ok(cashPage([cashItem()], 'next')))
    .mockResolvedValueOnce(ok({ ...cashPage([cashItem({ requestId: 'SECOND', receiptNumber: 'TEST-002' })]), asOf: '2026-11-24T04:00:00Z' }))
  render(<CashHistoryWorkspace port={{ cashHistory: read }} scopeKey="owner" />)
  await screen.findByRole('button', { name: /TEST-001/ })
  input('เลขใบเสร็จ', 'DRAFT')
  click('อ่านธุรกรรมเพิ่มเติม')
  await screen.findByRole('button', { name: /TEST-002/ })
  expect(read.mock.calls[1][0]).toEqual({ limit: 20, cursor: 'next' })
  expect(summaryValue('เลขใบเสร็จ')).toBe('ไม่จำกัด')
  expect(applied().querySelector('time')?.dateTime).toBe('2026-11-24T03:00:00Z')
  expect(changed()).not.toBeNull()
})

it('hides applied evidence on a failed refreshed search and shows it only after explicit recovery', async () => {
  const read = vi.fn().mockResolvedValueOnce(ok(cashPage()))
    .mockResolvedValueOnce({ kind: 'unavailable', reason: 'http' }).mockResolvedValueOnce(ok(cashPage()))
  render(<CashHistoryWorkspace port={{ cashHistory: read }} scopeKey="owner" />)
  await screen.findByTestId('cash-history-applied-search')
  input('เลขใบเสร็จ', 'TEST'); click('ค้นหาธุรกรรม')
  await screen.findByRole('alert')
  expect(screen.queryByTestId('cash-history-applied-search')).toBeNull()
  expect(changed()).toBeNull()
  click('อ่านประวัติใหม่')
  await screen.findByTestId('cash-history-applied-search')
  expect(summaryValue('เลขใบเสร็จ')).toBe('TEST')
  expect(read).toHaveBeenCalledTimes(3)
})

it('accepts a new Branch default day only on a new observation while the date draft stays implicit', async () => {
  const tomorrow = { ...cashPage([cashItem({ businessDate: '2026-11-25', receiptNumber: 'NEXT-DAY' })]),
    businessDate: '2026-11-25', asOf: '2026-11-25T03:00:00Z' }
  const read = vi.fn().mockResolvedValueOnce(ok(cashPage())).mockResolvedValueOnce(ok(tomorrow))
  render(<CashHistoryWorkspace port={{ cashHistory: read }} scopeKey="owner" />)
  await screen.findByTestId('cash-history-applied-search')
  click('อ่านประวัติใหม่')
  await screen.findByRole('button', { name: /NEXT-DAY/ })
  expect(applied().textContent).toContain('2026-11-25')
  expect(applied().textContent).not.toContain('2026-11-24')
  expect((screen.getByLabelText('วันธุรกิจ') as HTMLInputElement).value).toBe('')
  expect(read.mock.calls[1][0]).toEqual({ limit: 20 })
})

it('rejects a continuation on a different effective day without relabeling the valid first page', async () => {
  const read = vi.fn().mockResolvedValueOnce(ok(cashPage([cashItem()], 'next')))
    .mockResolvedValueOnce(ok({ ...cashPage([cashItem({ businessDate: '2026-11-25', receiptNumber: 'WRONG-DAY' })]), businessDate: '2026-11-25' }))
  render(<CashHistoryWorkspace port={{ cashHistory: read }} scopeKey="owner" />)
  await screen.findByTestId('cash-history-applied-search')
  click('อ่านธุรกรรมเพิ่มเติม')
  await screen.findByRole('alert')
  expect(applied().textContent).toContain('2026-11-24')
  expect(screen.queryByRole('button', { name: /WRONG-DAY/ })).toBeNull()
  expect(screen.getByRole('button', { name: /TEST-001/ })).toBeTruthy()
})

it('ignores a late old search without relabeling a newer applied result', async () => {
  let release!: (value: QueryResult<CashHistoryPage>) => void
  const read = vi.fn().mockResolvedValueOnce(ok(cashPage()))
    .mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
    .mockResolvedValueOnce(ok(cashPage([cashItem({ receiptNumber: 'NEW-001' })])))
  render(<CashHistoryWorkspace port={{ cashHistory: read }} scopeKey="owner" />)
  await screen.findByTestId('cash-history-applied-search')
  input('เลขใบเสร็จ', 'OLD'); click('ค้นหาธุรกรรม')
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2))
  input('เลขใบเสร็จ', 'NEW'); click('ค้นหาธุรกรรม')
  await screen.findByRole('button', { name: /NEW-001/ })
  await act(async () => release(ok(cashPage([cashItem({ receiptNumber: 'OLD-001' })]))))
  expect(summaryValue('เลขใบเสร็จ')).toBe('NEW')
  expect(screen.queryByRole('button', { name: /OLD-001/ })).toBeNull()
  expect(read.mock.calls[1][1].aborted).toBe(true)
})

it('resets edited and applied criteria on an owner replacement and hides the old response', async () => {
  let release!: (value: QueryResult<CashHistoryPage>) => void
  const old = vi.fn().mockResolvedValueOnce(ok(cashPage())).mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
  const next = vi.fn().mockResolvedValue(ok(cashPage([cashItem({ receiptNumber: 'NEXT-001' })])))
  const { rerender } = render(<CashHistoryWorkspace port={{ cashHistory: old }} scopeKey="old" />)
  await screen.findByTestId('cash-history-applied-search')
  input('เลขใบเสร็จ', 'OLD'); click('ค้นหาธุรกรรม')
  await waitFor(() => expect(old).toHaveBeenCalledTimes(2))
  input('เลขใบเสร็จ', 'UNSENT')
  rerender(<CashHistoryWorkspace port={{ cashHistory: next }} scopeKey="next" />)
  await screen.findByRole('button', { name: /NEXT-001/ })
  await act(async () => release(ok(cashPage())))
  expect((screen.getByLabelText('เลขใบเสร็จ') as HTMLInputElement).value).toBe('')
  expect(summaryValue('เลขใบเสร็จ')).toBe('ไม่จำกัด')
  expect(changed()).toBeNull()
  expect(old.mock.calls[1][1].aborted).toBe(true)
})

import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { createOrderingClient } from '../api/orderingClient.ts'
import { cashPage } from '../api/cashHistoryTestFixtures.ts'
import { CashHistoryWorkspace } from './CashHistoryWorkspace.tsx'

const scope = { serviceOrigin: 'https://branch.example', branchId: 'branch', employeeId: 'employee', deviceId: 'device',
  deviceCredential: 'synthetic-device', employeeSessionToken: 'synthetic-session' }
const response = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
const client = (fetch: (url: string, init?: RequestInit) => Promise<Response>) => createOrderingClient(scope, { fetch: async (url, init) =>
  new URL(String(url)).pathname.endsWith('/transaction-history/cancelled-bills')
    ? response({ schemaVersion: 1, branchId: scope.branchId, criteria: { tableId: null, tableSessionId: null, commandRequestId: null, limit: 20, ...(new URL(String(url)).searchParams.has('businessDate') ? { businessDate: new URL(String(url)).searchParams.get('businessDate') === 'Today' ? '2026-12-07' : new URL(String(url)).searchParams.get('businessDate')! } : {}) }, items: [], nextCursor: null, observedAt: '2026-12-07T00:00:00Z' })
    : fetch(String(url), init) })
it('shows validated evidence for an empty filtered result through the actual client', async () => {
  const fetch = vi.fn(async (url: string) => {
    const receiptNumber = new URL(url).searchParams.get('receiptNumber')
    return response(receiptNumber ? cashPage([], null, { receiptNumber }) : cashPage(undefined, null, {}))
  })
  render(<CashHistoryWorkspace port={client(fetch)} scopeKey="owner" />)
  await screen.findByText('ไม่พบบิลยกเลิกตามเงื่อนไข')
  await screen.findByText('สาขายืนยันเงื่อนไขการค้นหานี้แล้ว')
  fireEvent.change(screen.getByLabelText('เลขใบเสร็จ'), { target: { value: 'NO-MATCH' } })
  fireEvent.click(screen.getByRole('button', { name: 'ค้นหาธุรกรรม' }))
  await screen.findByText('ไม่พบธุรกรรมตามตัวกรองนี้')
  expect(screen.getByText('สาขายืนยันเงื่อนไขการค้นหานี้แล้ว')).toBeTruthy()
  expect(screen.getByTestId('cash-history-applied-search').textContent).toContain('NO-MATCH')
  expect(fetch).toHaveBeenCalledTimes(2)
})

it.each(['missing', 'wrong'] as const)('keeps %s filtered evidence unavailable without falling back, then recovers on explicit clear', async fault => {
  const bad = cashPage([], null, { receiptNumber: 'WRONG' })
  if (fault === 'missing') delete bad.criteria
  const fetch = vi.fn().mockResolvedValueOnce(response(cashPage())).mockResolvedValueOnce(response(bad))
    .mockResolvedValueOnce(response(cashPage()))
  render(<CashHistoryWorkspace port={client(fetch)} scopeKey="owner" />)
  await screen.findByText('ยังไม่มีข้อมูลยืนยันเงื่อนไขการค้นหาจากสาขา')
  fireEvent.change(screen.getByLabelText('เลขใบเสร็จ'), { target: { value: 'NO-MATCH' } })
  fireEvent.click(screen.getByRole('button', { name: 'ค้นหาธุรกรรม' }))
  await screen.findByRole('alert')
  expect(screen.queryByText('ไม่พบธุรกรรมตามตัวกรองนี้')).toBeNull()
  expect(screen.queryByTestId('cash-history-applied-search')).toBeNull()
  expect(fetch).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByRole('button', { name: 'ล้างตัวกรองธุรกรรม' }))
  await screen.findByText('ยังไม่มีข้อมูลยืนยันเงื่อนไขการค้นหาจากสาขา')
  expect(fetch).toHaveBeenCalledTimes(3)
})

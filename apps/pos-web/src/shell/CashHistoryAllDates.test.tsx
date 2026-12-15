import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { CashHistoryWorkspace } from './CashHistoryWorkspace.tsx'
import { createOrderingClient } from '../api/orderingClient.ts'
import { parseCashHistoryPage, validateCashHistoryQuery, type CashHistoryQuery } from '../api/cashHistoryContracts.ts'
import { cashItem, cashPage } from '../api/cashHistoryTestFixtures.ts'
const scope = { serviceOrigin: 'https://branch.example', branchId: 'branch', employeeId: 'VIEWER', deviceId: 'DEVICE', deviceCredential: 'synthetic', employeeSessionToken: 'synthetic' }
const all = { allDates: true } as const
const old = cashItem({ requestId: 'OLD', receiptNumber: 'OLD-001', businessDate: '2026-11-22' })
const response = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })
function harness() {
 const calls: { query: CashHistoryQuery; init: RequestInit }[] = [], state = { pages: false, fault: '' }
 const client = createOrderingClient(scope, { fetch: async (url, init) => {
  const params = new URL(String(url)).searchParams, more = params.has('cursor'), query: CashHistoryQuery = { limit: Number(params.get('limit')), ...(params.has('allDates') ? all : {}), ...(params.has('businessDate') ? { businessDate: params.get('businessDate')! } : {}) }
  calls.push({ query, init: init! }); let items = query.allDates ? [old, cashItem()] : query.businessDate === old.businessDate ? [old] : [cashItem()]
  if (state.pages && query.allDates) items = Array.from({ length: more ? 1 : 20 }, (_, i) => cashItem({ requestId: 'PAGE-' + (more ? 21 : i), receiptNumber: 'PAGE-' + (more ? 21 : i), businessDate: i % 2 ? '2026-11-23' : '2026-11-22' }))
  const page = cashPage(items, state.pages && query.allDates && !more ? 'cursor' : null, query); if (query.businessDate) page.businessDate = query.businessDate
  if (query.allDates && state.fault === 'missing') delete page.criteria
  if (more && state.fault === 'changed') delete page.criteria!.allDates
  if (more && state.fault === 'midnight') page.asOf = '2026-11-25T03:00:00Z'
  return response(page)
 } }); return { client, calls, state }
}
it('accepts mixed captured business dates only for an explicitly confirmed all-date scope and preserves omitted shape', () => {
 expect(parseCashHistoryPage(cashPage([old, cashItem()], null, all), 'branch', all).items).toHaveLength(2)
 expect(() => parseCashHistoryPage(cashPage([old], null, {}), 'branch', {})).toThrow()
 expect(() => parseCashHistoryPage(cashPage([old]), 'branch', all)).toThrow()
 const wrong = cashPage([old], null, all); wrong.criteria!.allDates = undefined; expect(() => parseCashHistoryPage(wrong, 'branch', all)).toThrow()
 expect(Object.keys(parseCashHistoryPage(cashPage(undefined, null, {}), 'branch', {}).criteria!)).toHaveLength(8)
})
it('rejects false, null, ambiguous and exact-day conflicts before transport', async () => {
 const h = harness(); for (const bad of [{ allDates: false }, { allDates: null }, { allDates: 'true' }, { allDates: 1 }, { ...all, businessDate: '2026-11-24' }]) { expect(() => validateCashHistoryQuery(bad as CashHistoryQuery)).toThrow(); expect((await h.client.cashHistory(bad as CashHistoryQuery)).kind).toBe('unavailable') }; expect(h.calls).toHaveLength(0)
 const result = await h.client.cashHistory(all); expect(result.kind).toBe('ok'); expect(h.calls[0].query.allDates).toBe(true); expect(h.calls[0].init.method).toBe('GET'); expect(h.calls[0].init.body).toBeUndefined()
})
it('keeps explicit all-date scope when caller removes it during a pending transport', async () => {
 let release!: () => void; const hold = new Promise<void>(resolve => { release = resolve }), query: CashHistoryQuery = { ...all }, client = createOrderingClient(scope, { fetch: async () => { await hold; return response(cashPage([old], null, all)) } })
 const pending = client.cashHistory(query); delete query.allDates; query.businessDate = '2026-11-24'; release(); const result = await pending; expect(result.kind).toBe('ok'); if (result.kind === 'ok') expect(result.value.criteria!.allDates).toBe(true)
})
it('defaults to Branch Today, applies Date or All explicitly, reports applied scope and clears back to Today', async () => {
 const h = harness(); render(<CashHistoryWorkspace port={{ cashHistory: h.client.cashHistory }} scopeKey="date-scope" />); await screen.findByRole('button', { name: /TEST-001/ }); expect(h.calls[0].query).toEqual({ limit: 20 })
 fireEvent.change(screen.getByLabelText('ช่วงวันธุรกรรมเงินสด'), { target: { value: 'All' } }); expect(h.calls).toHaveLength(1); expect((screen.getByLabelText('วันธุรกิจ') as HTMLInputElement).disabled).toBe(true); fireEvent.click(screen.getByRole('button', { name: 'ค้นหาธุรกรรม' })); await screen.findByRole('button', { name: /OLD-001/ }); expect(screen.getByText('ขอบเขตวันธุรกิจ: ทุกวันที่บันทึกในสาขา')).toBeTruthy()
 fireEvent.change(screen.getByLabelText('ช่วงวันธุรกรรมเงินสด'), { target: { value: 'Date' } }); fireEvent.change(screen.getByLabelText('วันธุรกิจ'), { target: { value: old.businessDate } }); fireEvent.click(screen.getByRole('button', { name: 'ค้นหาธุรกรรม' })); await screen.findByRole('button', { name: /OLD-001/ }); expect(h.calls.at(-1)!.query).toEqual({ limit: 20, businessDate: old.businessDate })
 fireEvent.click(screen.getByRole('button', { name: 'ล้างตัวกรองธุรกรรม' })); await screen.findByRole('button', { name: /TEST-001/ }); expect(h.calls.at(-1)!.query).toEqual({ limit: 20 }); expect((screen.getByLabelText('ช่วงวันธุรกรรมเงินสด') as HTMLSelectElement).value).toBe('Today')
})
it('fails all-date reads closed against missing scope evidence and recovers only through explicit clear', async () => {
 const h = harness(); h.state.fault = 'missing'; render(<CashHistoryWorkspace port={{ cashHistory: h.client.cashHistory }} scopeKey="old-server" />); await screen.findByRole('button', { name: /TEST-001/ }); fireEvent.change(screen.getByLabelText('ช่วงวันธุรกรรมเงินสด'), { target: { value: 'All' } }); fireEvent.click(screen.getByRole('button', { name: 'ค้นหาธุรกรรม' })); await screen.findByText('ยังอ่านประวัติธุรกรรมไม่ได้ กรุณาค้นหาใหม่'); expect(h.calls).toHaveLength(2); expect(screen.queryByRole('button', { name: /OLD-001/ })).toBeNull()
 fireEvent.click(screen.getByRole('button', { name: 'ล้างตัวกรองธุรกรรม' })); await screen.findByRole('button', { name: /TEST-001/ }); expect(h.calls).toHaveLength(3)
})
it.each(['changed', 'midnight'])('pins explicit all-date pages through %s while preserving valid prior rows', async fault => {
 const h = harness(); h.state.pages = true; h.state.fault = fault; render(<CashHistoryWorkspace port={{ cashHistory: h.client.cashHistory }} scopeKey="all-page" />); await screen.findByRole('button', { name: /TEST-001/ }); fireEvent.change(screen.getByLabelText('ช่วงวันธุรกรรมเงินสด'), { target: { value: 'All' } }); fireEvent.click(screen.getByRole('button', { name: 'ค้นหาธุรกรรม' })); fireEvent.click(await screen.findByRole('button', { name: 'อ่านธุรกรรมเพิ่มเติม' })); expect(h.calls.at(-1)!.query.allDates).toBe(true)
 if (fault === 'changed') { await screen.findByText('ยังอ่านหน้าถัดไปไม่ได้ กรุณาค้นหาใหม่'); expect(within(screen.getByRole('region', { name: 'รายการธุรกรรมเงินสด' })).getAllByRole('button', { name: /PAGE-/ })).toHaveLength(20) } else await screen.findByRole('button', { name: /PAGE-21/ })
})
it('discards a late all-date response after Today replaces it', async () => {
 let release!: () => void; const hold = new Promise<void>(resolve => { release = resolve }), read = vi.fn().mockResolvedValueOnce({ kind: 'ok', value: cashPage() }).mockImplementationOnce(async () => { await hold; return { kind: 'ok', value: cashPage([old], null, all) } }).mockResolvedValue({ kind: 'ok', value: cashPage() })
 render(<CashHistoryWorkspace port={{ cashHistory: read }} scopeKey="late-all" />); await screen.findByRole('button', { name: /TEST-001/ }); fireEvent.change(screen.getByLabelText('ช่วงวันธุรกรรมเงินสด'), { target: { value: 'All' } }); fireEvent.click(screen.getByRole('button', { name: 'ค้นหาธุรกรรม' })); fireEvent.change(screen.getByLabelText('ช่วงวันธุรกรรมเงินสด'), { target: { value: 'Today' } }); fireEvent.click(screen.getByRole('button', { name: 'ค้นหาธุรกรรม' })); await screen.findByRole('button', { name: /TEST-001/ }); await act(async () => { release(); await hold }); expect(screen.queryByRole('button', { name: /OLD-001/ })).toBeNull()
})
it('does not broaden a deliberately selected but empty exact-date query', async () => {
 const h = harness(); render(<CashHistoryWorkspace port={{ cashHistory: h.client.cashHistory }} scopeKey="empty-date" />); await screen.findByRole('button', { name: /TEST-001/ }); fireEvent.change(screen.getByLabelText('ช่วงวันธุรกรรมเงินสด'), { target: { value: 'Date' } }); fireEvent.click(screen.getByRole('button', { name: 'ค้นหาธุรกรรม' })); expect((screen.getByLabelText('วันธุรกิจ') as HTMLInputElement).validity.valueMissing).toBe(true); expect(screen.getByRole('button', { name: /TEST-001/ })).toBeTruthy(); expect(h.calls).toHaveLength(1)
})

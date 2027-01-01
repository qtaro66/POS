import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { CashHistoryWorkspace } from './CashHistoryWorkspace.tsx'
import { createOrderingClient } from '../api/orderingClient.ts'
import { parseCashHistoryPage, validateCashHistoryQuery, type CashHistoryQuery } from '../api/cashHistoryContracts.ts'
import { cashItem, cashPage } from '../api/cashHistoryTestFixtures.ts'
const scope = { serviceOrigin: 'https://branch.example', branchId: 'branch', employeeId: 'VIEWER', deviceId: 'VIEWER-DEVICE', deviceCredential: 'synthetic', employeeSessionToken: 'synthetic' }
const filters = { employeeId: 'employee-1', storeSessionId: 'STORE-1', shiftId: 'SHIFT-1' }
const response = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })
const keys = ['employeeId', 'storeSessionId', 'shiftId'] as const
const labels = ['รหัสพนักงานที่รับเงินเดิม', 'รหัสรอบร้านเดิม', 'รหัสกะเดิม']
function harness() {
 const calls: { q: CashHistoryQuery; init: RequestInit }[] = [], state = { pages: false, fault: '' }
 const client = createOrderingClient(scope, { fetch: async (url, init) => {
  const u = new URL(String(url)), q: CashHistoryQuery = { ...Object.fromEntries(keys.filter(k => u.searchParams.has(k)).map(k => [k, u.searchParams.get(k)!])), limit: Number(u.searchParams.get('limit')) }
  calls.push({ q, init: init! }); const matches = keys.every(k => q[k] === undefined || q[k] === filters[k]), more = u.searchParams.has('cursor')
  const items = !matches ? [] : state.pages ? Array.from({ length: more ? 1 : 20 }, (_, i) => cashItem({ requestId: 'CASH-' + (more ? 21 : i + 1), receiptNumber: 'TEST-' + (more ? 21 : i + 1) })) : [cashItem()]
  const page = cashPage(items, state.pages && !more ? 'cursor' : null, q)
  if (more && state.fault === 'criteria') page.criteria!.shiftId = 'FOREIGN'
  if (more && state.fault === 'member') page.items[0].employeeId = 'FOREIGN'
  return response(page)
 } }); return { client, calls, state }
}
it('validates original actor/store/shift and captured membership while preserving omitted criteria shape', () => {
 expect(Object.keys(parseCashHistoryPage(cashPage(undefined, null, {}), 'branch', {}).criteria!)).toHaveLength(8)
 const parsed = parseCashHistoryPage(cashPage(undefined, null, filters), 'branch', filters); expect(parsed.criteria).toMatchObject(filters)
 for (const k of keys) {
  expect(() => parseCashHistoryPage(cashPage([cashItem({ [k]: 'OTHER' })], null, filters), 'branch', filters)).toThrow()
  const wrong = cashPage(undefined, null, filters); wrong.criteria![k] = 'OTHER'; expect(() => parseCashHistoryPage(wrong, 'branch', filters)).toThrow()
  expect(() => parseCashHistoryPage(cashPage(), 'branch', { [k]: filters[k] })).toThrow()
  for (const bad of ['', ' padded ', 'bad\ntext', 'A'.repeat(257), null]) expect(() => validateCashHistoryQuery({ [k]: bad } as CashHistoryQuery)).toThrow()
 }
})
it('sends the three optional references in pin-free GET and rejects malformed input before transport', async () => {
 const h = harness(); expect((await h.client.cashHistory(filters)).kind).toBe('ok'); expect(h.calls[0].q).toMatchObject(filters); expect(h.calls[0].init.method).toBe('GET'); expect(h.calls[0].init.body).toBeUndefined()
 for (const k of keys) expect((await h.client.cashHistory({ [k]: ' padded ' })).kind).toBe('unavailable'); expect(h.calls).toHaveLength(1)
})
it.each(['criteria', 'member'])('rejects changed %s on an original scoped continuation and retains previous rows', async fault => {
 const h = harness(); h.state.pages = true; h.state.fault = fault
 render(<CashHistoryWorkspace port={{ cashHistory: h.client.cashHistory }} scopeKey="shift-page" />); await screen.findByRole('button', { name: /TEST-1เงินสด/ })
 labels.forEach((label, i) => fireEvent.change(screen.getByLabelText(label), { target: { value: filters[keys[i]] } })); fireEvent.click(screen.getByRole('button', { name: 'ค้นหาธุรกรรม' })); fireEvent.click(await screen.findByRole('button', { name: 'อ่านธุรกรรมเพิ่มเติม' })); await screen.findByText('ยังอ่านหน้าถัดไปไม่ได้ กรุณาค้นหาใหม่'); expect(h.calls.at(-1)!.q).toMatchObject(filters); expect(within(screen.getByRole('region', { name: 'รายการธุรกรรมเงินสด' })).getAllByRole('button', { name: /TEST-/ })).toHaveLength(20)
})
it('applies all three edited references explicitly, shows confirmed criteria, refreshes and clears to Branch day', async () => {
 const h = harness(); render(<CashHistoryWorkspace port={{ cashHistory: h.client.cashHistory }} scopeKey="shift-apply" />); await screen.findByRole('button', { name: /TEST-001/ }); labels.forEach((label, i) => fireEvent.change(screen.getByLabelText(label), { target: { value: ' ' + filters[keys[i]] + ' ' } })); expect(h.calls).toHaveLength(1)
 fireEvent.click(screen.getByRole('button', { name: 'ค้นหาธุรกรรม' })); await screen.findByRole('button', { name: /TEST-001/ }); expect(h.calls.at(-1)!.q).toMatchObject(filters); const applied = screen.getByTestId('cash-history-applied-search'); for (const value of Object.values(filters)) expect(applied.textContent).toContain(value)
 fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติใหม่' })); await screen.findByRole('button', { name: /TEST-001/ }); expect(h.calls.at(-1)!.q).toMatchObject(filters)
 fireEvent.click(screen.getByRole('button', { name: 'ล้างตัวกรองธุรกรรม' })); await screen.findByRole('button', { name: /TEST-001/ }); expect(h.calls.at(-1)!.q).toEqual({ limit: 20 }); labels.forEach(label => expect((screen.getByLabelText(label) as HTMLInputElement).value).toBe(''))
})
it('shows an honest empty historical-actor match and fails malformed local IDs without broadening', async () => {
 const h = harness(); render(<CashHistoryWorkspace port={{ cashHistory: h.client.cashHistory }} scopeKey="shift-empty" />); await screen.findByRole('button', { name: /TEST-001/ }); fireEvent.change(screen.getByLabelText(labels[0]), { target: { value: 'MISSING' } }); fireEvent.click(screen.getByRole('button', { name: 'ค้นหาธุรกรรม' })); await screen.findByText('ไม่พบธุรกรรมตามตัวกรองนี้')
 fireEvent.change(screen.getByLabelText(labels[2]), { target: { value: 'bad\u007f' } }); const count = h.calls.length; fireEvent.click(screen.getByRole('button', { name: 'ค้นหาธุรกรรม' })); await screen.findByText(/ตรวจวันธุรกิจ เลขใบเสร็จ/)
 expect(screen.getByText('ไม่พบธุรกรรมตามตัวกรองนี้')).toBeTruthy()
 expect(screen.queryByText('ยังอ่านประวัติธุรกรรมไม่ได้ กรุณาค้นหาใหม่')).toBeNull()
 expect(h.calls).toHaveLength(count)
})
it('ignores an older original-employee search response after a newer scope replaces it', async () => {
 let release!: () => void; const hold = new Promise<void>(resolve => { release = resolve }), read = vi.fn().mockResolvedValueOnce({ kind: 'ok', value: cashPage() }).mockImplementationOnce(async () => { await hold; return { kind: 'ok', value: cashPage([cashItem({ requestId: 'OLD', receiptNumber: 'OLD', employeeId: 'OLD' })], null, { employeeId: 'OLD' }) } }).mockResolvedValue({ kind: 'ok', value: cashPage([], null, { employeeId: 'NEW' }) })
 render(<CashHistoryWorkspace port={{ cashHistory: read }} scopeKey="shift-late" />); await screen.findByRole('button', { name: /TEST-001/ }); fireEvent.change(screen.getByLabelText(labels[0]), { target: { value: 'OLD' } }); fireEvent.click(screen.getByRole('button', { name: 'ค้นหาธุรกรรม' })); fireEvent.change(screen.getByLabelText(labels[0]), { target: { value: 'NEW' } }); fireEvent.click(screen.getByRole('button', { name: 'ค้นหาธุรกรรม' })); await screen.findByText('ไม่พบธุรกรรมตามตัวกรองนี้'); await act(async () => { release(); await hold }); expect(screen.queryByRole('button', { name: /OLD/ })).toBeNull()
})
it('completes original-criteria pages without losing applied scope', async () => {
 const h = harness(); h.state.pages = true; render(<CashHistoryWorkspace port={{ cashHistory: h.client.cashHistory }} scopeKey="shift-good-page" />); await screen.findByRole('button', { name: 'อ่านธุรกรรมเพิ่มเติม' }); labels.forEach((label, i) => fireEvent.change(screen.getByLabelText(label), { target: { value: filters[keys[i]] } })); fireEvent.click(screen.getByRole('button', { name: 'ค้นหาธุรกรรม' })); fireEvent.click(await screen.findByRole('button', { name: 'อ่านธุรกรรมเพิ่มเติม' })); await screen.findByRole('button', { name: /TEST-21/ }); expect(h.calls.at(-1)!.q).toMatchObject(filters)
})

it('keeps the original three-reference observation when caller input changes while transport is pending', async () => {
 let release!: () => void; const hold = new Promise<void>(resolve => { release = resolve }), query = { ...filters }, client = createOrderingClient(scope, { fetch: async () => { await hold; return response(cashPage(undefined, null, filters)) } })
 const pending = client.cashHistory(query); query.employeeId = 'FOREIGN'; query.storeSessionId = 'FOREIGN'; query.shiftId = 'FOREIGN'; release(); const result = await pending; expect(result.kind).toBe('ok'); if (result.kind === 'ok') expect(result.value.criteria).toMatchObject(filters)
})

import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { CashHistoryWorkspace } from './CashHistoryWorkspace.tsx'
import { cashDetail, cashItem, cashPage } from '../api/cashHistoryTestFixtures.ts'
import type { CashHistoryDetail, CashHistoryPage, CashHistoryQuery } from '../api/cashHistoryContracts.ts'
import type { QueryResult } from '../api/orderingClient.ts'
import App from '../App.tsx'
import { createPreviewReadClient } from '../ordering/preview.ts'

const ok = <T,>(value: T): QueryResult<T> => ({ kind: 'ok', value })
function ports() {
  return { cashHistory: vi.fn(async (_query: CashHistoryQuery = {}, _signal?: AbortSignal) => ok(cashPage())),
    cashHistoryDetail: vi.fn(async (_requestId: string, _signal?: AbortSignal) => ok(cashDetail())) }
}
const link = { branchId: 'branch', receipt: 'TEST-001', requestId: 'CASH-1', tableSessionId: 'SESSION-1', businessDate: '2026-11-24' }

it.each([
  ['branch', { ...cashPage(), branchId: 'other' }],
  ['effective date', { ...cashPage(), businessDate: '2026-11-25' }],
  ['sale date', cashPage([cashItem({ businessDate: '2026-11-25' })])],
  ['request', cashPage([cashItem({ requestId: 'other' })])],
  ['receipt', cashPage([cashItem({ receiptNumber: 'other' })])],
  ['session', cashPage([cashItem({ tableSessionId: 'other' })])],
  ['missing', cashPage([])],
  ['multiple', cashPage([cashItem(), cashItem({ requestId: 'other' })])],
  ['more pages', cashPage([cashItem()], 'next')],
] as const)('refuses an unverified receipt result (%s) until an exact refresh', async (_, page) => {
  const port = ports()
  port.cashHistory.mockResolvedValueOnce(ok(page))
  render(<CashHistoryWorkspace port={port} scopeKey="owner" target={link} />)
  await screen.findByText(/ยังยืนยันใบเสร็จที่เลือกไม่ได้/)
  expect(port.cashHistoryDetail).not.toHaveBeenCalled()
  expect(screen.queryByRole('button', { name: /TEST-001/ })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติใหม่' }))
  await screen.findByRole('heading', { name: link.receipt })
  expect(port.cashHistory.mock.calls[1][0]).toEqual(port.cashHistory.mock.calls[0][0])
  expect(port.cashHistoryDetail).toHaveBeenCalledOnce()
})

it('rejects a matching transaction returned by a different detail branch', async () => {
  const port = ports()
  port.cashHistoryDetail.mockResolvedValueOnce(ok({ ...cashDetail(), branchId: 'other' }))
  render(<CashHistoryWorkspace port={port} scopeKey="owner" target={link} />)
  await screen.findByText(/ยังอ่านรายละเอียดนี้ไม่ได้/)
  expect(screen.queryByRole('heading', { name: link.receipt })).toBeNull()
})

it('preserves an edited draft and its focus on late receipt lookup and ends linking on manual search or reset', async () => {
  const port = ports()
  let reply!: (result: QueryResult<CashHistoryPage>) => void
  port.cashHistory.mockReturnValueOnce(new Promise(resolve => { reply = resolve }))
  render(<CashHistoryWorkspace port={port} scopeKey="owner" target={link} />)
  const input = screen.getByLabelText('เลขใบเสร็จ')
  input.focus()
  fireEvent.change(input, { target: { value: 'next' } })
  await act(async () => reply(ok(cashPage())))
  expect(screen.getByRole('heading', { name: link.receipt })).toBeDefined()
  expect(document.activeElement).toBe(input)
  expect(screen.getByDisplayValue('next')).toBe(input)
  fireEvent.click(screen.getByRole('button', { name: 'คืนค่าตัวกรองเงินสดที่ใช้ค้นหา' }))
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'ค้นหาธุรกรรม' })))
  expect(screen.queryByRole('region', { name: 'รายละเอียดธุรกรรมเงินสด' })).toBeNull()
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'ล้างตัวกรองธุรกรรม' })))
  expect(port.cashHistory.mock.calls[2][0]).toEqual({ limit: 20 })
  expect(port.cashHistoryDetail).toHaveBeenCalledOnce()
})

it('uses server effective business date, opens immutable details beside list and exposes no mutation controls', async () => {
  const port = ports(), stored = JSON.stringify(Object.entries(localStorage))
  render(<CashHistoryWorkspace port={port} scopeKey="branch" />)
  expect(port.cashHistory).toHaveBeenCalledWith({ limit: 20 }, expect.any(AbortSignal))
  fireEvent.click(await screen.findByRole('button', { name: /TEST-001/ }))
  const detail = within(await screen.findByRole('region', { name: 'รายละเอียดธุรกรรมเงินสด' }))
  expect(await detail.findByText('employee-1')).toBeTruthy()
  expect(detail.getAllByText('110.00 บาท')).toHaveLength(2)
  expect(screen.getByRole('region', { name: 'รายการธุรกรรมเงินสด' })).toBeTruthy()
  expect(screen.getByText(/ไม่ใช่หลักฐานว่าสั่งพิมพ์แล้ว/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: /^(พิมพ์|Refund|คืนเงิน|ยกเลิก|ชำระเงิน|PIN)/ })).toBeNull()
  expect(JSON.stringify(Object.entries(localStorage))).toBe(stored)
})
it('applies canonical search filters, refreshes the applied query and resets to Branch default day', async () => {
  const port = ports()
  render(<CashHistoryWorkspace port={port} scopeKey="branch" />)
  await screen.findByRole('button', { name: /TEST-001/ })
  fireEvent.change(screen.getByLabelText('วันธุรกิจ'), { target: { value: '2026-11-23' } })
  fireEvent.change(screen.getByLabelText('เลขใบเสร็จ'), { target: { value: ' TEST-%_ ' } })
  fireEvent.change(screen.getByLabelText('รหัสรอบโต๊ะ'), { target: { value: ' SESSION-1 ' } })
  fireEvent.change(screen.getByLabelText('ช่องทางชำระ'), { target: { value: 'Cash' } })
  fireEvent.change(screen.getByLabelText('สถานะธุรกรรม'), { target: { value: 'Completed' } })
  fireEvent.click(screen.getByRole('button', { name: 'ค้นหาธุรกรรม' }))
  await screen.findByRole('button', { name: /TEST-001/ })
  const expected = { limit: 20, businessDate: '2026-11-23', receiptNumber: 'TEST-%_', tableSessionId: 'SESSION-1', paymentMethod: 'Cash', status: 'Completed' }
  expect(port.cashHistory.mock.calls.at(-1)?.[0]).toEqual(expected)
  fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติใหม่' }))
  await screen.findByRole('button', { name: /TEST-001/ })
  expect(port.cashHistory.mock.calls.at(-1)?.[0]).toEqual(expected)
  fireEvent.click(screen.getByRole('button', { name: 'ล้างตัวกรองธุรกรรม' }))
  await screen.findByRole('button', { name: /TEST-001/ })
  expect(port.cashHistory.mock.calls.at(-1)?.[0]).toEqual({ limit: 20 })
  expect((screen.getByLabelText('วันธุรกิจ') as HTMLInputElement).value).toBe('')
})
it('pins effective day across continuation and rejects another day without claiming empty history', async () => {
  const port = ports()
  port.cashHistory.mockResolvedValueOnce(ok(cashPage([cashItem()], 'cursor')))
    .mockResolvedValueOnce(ok({ ...cashPage([cashItem({ requestId: 'other', businessDate: '2026-11-25' })]), businessDate: '2026-11-25' }))
  render(<CashHistoryWorkspace port={port} scopeKey="branch" />)
  fireEvent.click(await screen.findByRole('button', { name: 'อ่านธุรกรรมเพิ่มเติม' }))
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'ยังอ่านหน้าถัดไปไม่ได้ กรุณาค้นหาใหม่')
  expect(port.cashHistory.mock.calls[1][0]).toEqual({ limit: 20, cursor: 'cursor' })
  expect(screen.getByRole('button', { name: /TEST-001/ })).toBeTruthy()
  expect(screen.queryByText('ไม่พบธุรกรรมตามตัวกรองนี้')).toBeNull()
})
it('aborts a delayed continuation when filters change and ignores late rows', async () => {
  const port = ports(); let finish!: (value: QueryResult<CashHistoryPage>) => void; let oldSignal: AbortSignal | undefined
  port.cashHistory.mockResolvedValueOnce(ok(cashPage([cashItem()], 'cursor')))
    .mockImplementationOnce((_, signal) => { oldSignal = signal; return new Promise(resolve => { finish = resolve }) })
    .mockResolvedValue(ok(cashPage([])))
  render(<CashHistoryWorkspace port={port} scopeKey="branch" />)
  fireEvent.click(await screen.findByRole('button', { name: 'อ่านธุรกรรมเพิ่มเติม' }))
  fireEvent.change(screen.getByLabelText('เลขใบเสร็จ'), { target: { value: 'new' } })
  fireEvent.click(screen.getByRole('button', { name: 'ค้นหาธุรกรรม' }))
  expect(oldSignal?.aborted).toBe(true)
  await screen.findByText('ไม่พบธุรกรรมตามตัวกรองนี้')
  await act(async () => { finish(ok(cashPage([cashItem({ requestId: 'late', receiptNumber: 'LATE-ROW' })]))); await Promise.resolve() })
  expect(screen.queryByText('LATE-ROW')).toBeNull()
})
it('does not display a mismatched detail and preserves historical missing financials as unavailable', async () => {
  const port = ports()
  port.cashHistoryDetail.mockResolvedValueOnce(ok(cashDetail(cashItem({ appliedAmount: 111, changeAmount: 9 }))))
    .mockResolvedValueOnce(ok({ ...cashDetail(), financials: null }))
  const view = render(<CashHistoryWorkspace port={port} scopeKey="branch" />)
  fireEvent.click(await screen.findByRole('button', { name: /TEST-001/ }))
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'ยังอ่านรายละเอียดนี้ไม่ได้ กรุณาค้นหาใหม่')
  expect(screen.queryByText('employee-1')).toBeNull()
  view.rerender(<CashHistoryWorkspace port={port} scopeKey="replacement" />)
  fireEvent.click(await screen.findByRole('button', { name: /TEST-001/ }))
  expect(await screen.findByText(/รายการเดิมไม่มีรายละเอียดส่วนลด/)).toBeTruthy()
  expect(screen.queryByRole('region', { name: 'ยอดจาก snapshot เดิม' })).toBeNull()
})
it('opens history without lifecycle command capabilities and cancels stale authenticated-client results', async () => {
  const first = ports(), second = ports(); let finish!: (value: QueryResult<CashHistoryPage>) => void; let oldSignal: AbortSignal | undefined
  first.cashHistory.mockImplementationOnce((_, signal) => { oldSignal = signal; return new Promise(resolve => { finish = resolve }) })
  const make = (port: ReturnType<typeof ports>) => ({ ...createPreviewReadClient(), scope: { serviceOrigin: 'https://branch.example', branchId: 'branch', deviceId: 'device' }, ...port })
  const view = render(<App client={make(first)} />)
  fireEvent.click(screen.getByRole('button', { name: 'ประวัติธุรกรรม' }))
  await screen.findByText('กำลังอ่านประวัติธุรกรรม')
  view.rerender(<App client={make(second)} />)
  expect(oldSignal?.aborted).toBe(true)
  await screen.findByRole('button', { name: /TEST-001/ })
  await act(async () => { finish(ok(cashPage([cashItem({ receiptNumber: 'OLD-EMPLOYEE' })]))); await Promise.resolve() })
  expect(screen.queryByText('OLD-EMPLOYEE')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'ล็อกหน้าจอ' }))
  expect(screen.queryByRole('region', { name: 'ประวัติรายการชำระเงินสด' })).toBeNull()
})
it('cancels superseded details and ignores a late response for another selected transaction', async () => {
  const port = ports(), second = cashItem({ requestId: 'CASH-2', receiptNumber: 'TEST-002', employeeId: 'employee-2' })
  let finish!: (value: QueryResult<CashHistoryDetail>) => void; let firstSignal: AbortSignal | undefined
  port.cashHistory.mockResolvedValue(ok(cashPage([cashItem(), second])))
  port.cashHistoryDetail.mockImplementationOnce((_, signal) => { firstSignal = signal; return new Promise(resolve => { finish = resolve }) })
    .mockResolvedValueOnce(ok(cashDetail(second)))
  render(<CashHistoryWorkspace port={port} scopeKey="branch" />)
  fireEvent.click(await screen.findByRole('button', { name: /TEST-001/ }))
  fireEvent.click(screen.getByRole('button', { name: /TEST-002/ }))
  expect(firstSignal?.aborted).toBe(true)
  await screen.findByText('employee-2')
  await act(async () => { finish(ok(cashDetail())); await Promise.resolve() })
  expect(screen.queryByText('employee-1')).toBeNull()
})
it('clears prior data on failed refresh and never represents an unavailable read as empty history', async () => {
  const port = ports()
  port.cashHistory.mockResolvedValueOnce(ok(cashPage())).mockResolvedValueOnce({ kind: 'unavailable', reason: 'network' })
  render(<CashHistoryWorkspace port={port} scopeKey="branch" />)
  fireEvent.click(await screen.findByRole('button', { name: /TEST-001/ }))
  await screen.findByText('employee-1')
  fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติใหม่' }))
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'ยังอ่านประวัติธุรกรรมไม่ได้ กรุณาค้นหาใหม่')
  expect(screen.queryByText('employee-1')).toBeNull()
  expect(screen.queryByText('ไม่พบธุรกรรมตามตัวกรองนี้')).toBeNull()
})
it('aborts a pending detail on screen lock and cannot restore captured data afterward', async () => {
  const port = ports(); let finish!: (value: QueryResult<CashHistoryDetail>) => void; let signal: AbortSignal | undefined
  port.cashHistoryDetail.mockImplementationOnce((_, value) => { signal = value; return new Promise(resolve => { finish = resolve }) })
  render(<App client={{ ...createPreviewReadClient(), scope: { serviceOrigin: 'https://branch.example', branchId: 'branch', deviceId: 'device' }, ...port }} />)
  fireEvent.click(screen.getByRole('button', { name: 'ประวัติธุรกรรม' }))
  fireEvent.click(await screen.findByRole('button', { name: /TEST-001/ }))
  await screen.findByText('กำลังอ่านรายละเอียดธุรกรรม')
  fireEvent.click(screen.getByRole('button', { name: 'ล็อกหน้าจอ' }))
  expect(signal?.aborted).toBe(true)
  await act(async () => { finish(ok(cashDetail())); await Promise.resolve() })
  expect(screen.queryByText('employee-1')).toBeNull()
})
it.each(['preview', 'scope', 'read', 'detail'] as const)('keeps history non-operational when missing capability %s', async missing => {
  const port = ports(), client = { ...createPreviewReadClient(), scope: missing === 'scope' ? undefined : { serviceOrigin: 'https://branch.example', branchId: 'branch', deviceId: 'device' },
    cashHistory: missing === 'read' ? undefined : port.cashHistory, cashHistoryDetail: missing === 'detail' ? undefined : port.cashHistoryDetail }
  render(<App client={client} preview={missing === 'preview'} />)
  fireEvent.click(screen.getByRole('button', { name: 'ประวัติธุรกรรม' }))
  expect(screen.getByText('หน้านี้ยังไม่เชื่อมต่อข้อมูลและคำสั่ง จึงยังไม่พร้อมใช้งาน')).toBeTruthy()
  expect(port.cashHistory).not.toHaveBeenCalled()
})

it('returns to the selected second-page cash row without discarding the search or draft', async () => {
  const port = ports(), last = cashItem({ requestId: 'LAST', receiptNumber: 'LAST-004' })
  port.cashHistory.mockResolvedValueOnce(ok(cashPage([cashItem()], 'cursor'))).mockResolvedValueOnce(ok(cashPage([last])))
  port.cashHistoryDetail.mockResolvedValueOnce(ok(cashDetail(last)))
  render(<CashHistoryWorkspace port={port} scopeKey="cash" />)
  fireEvent.click(await screen.findByRole('button', { name: 'อ่านธุรกรรมเพิ่มเติม' }))
  const row = await screen.findByRole('button', { name: /LAST-004/ })
  fireEvent.change(screen.getByLabelText('เลขใบเสร็จ'), { target: { value: 'UNAPPLIED' } })
  fireEvent.click(row)
  await screen.findByText('employee-1')
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'รายละเอียดที่บันทึกไว้' }))
  expect(row.getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(screen.getByRole('button', { name: 'กลับไปรายการเงินสด' }))
  expect(document.activeElement).toBe(row)
  expect(row.getAttribute('aria-pressed')).toBe('false')
  expect(screen.queryByRole('region', { name: 'รายละเอียดธุรกรรมเงินสด' })).toBeNull()
  expect(screen.getByDisplayValue('UNAPPLIED')).toBeTruthy()
  expect(port.cashHistory).toHaveBeenCalledTimes(2)
  expect(port.cashHistoryDetail).toHaveBeenCalledOnce()
})

it('aborts a pending cash read on return and ignores a late reply', async () => {
  const port = ports()
  let finish!: (value: QueryResult<CashHistoryDetail>) => void
  port.cashHistoryDetail.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  render(<CashHistoryWorkspace port={port} scopeKey="cash" />)
  const row = await screen.findByRole('button', { name: /TEST-001/ })
  fireEvent.click(row)
  const signal = port.cashHistoryDetail.mock.calls[0][1]
  fireEvent.click(screen.getByRole('button', { name: 'กลับไปรายการเงินสด' }))
  expect(signal?.aborted).toBe(true)
  await act(async () => { finish(ok(cashDetail())); await Promise.resolve() })
  expect(screen.queryByText('employee-1')).toBeNull()
  expect(document.activeElement).toBe(row)
})

it('moves focus only on explicit selection, including reselection, and keeps a failed read closable', async () => {
  const port = ports()
  port.cashHistoryDetail.mockRejectedValueOnce(new Error('offline'))
  render(<CashHistoryWorkspace port={port} scopeKey="failure" />)
  const row = await screen.findByRole('button', { name: /TEST-001/ })
  fireEvent.click(row)
  await screen.findByText(/ยังอ่านรายละเอียดนี้ไม่ได้/)
  const heading = screen.getByRole('heading', { name: 'รายละเอียดที่บันทึกไว้' })
  expect(document.activeElement).toBe(heading)
  row.focus()
  fireEvent.click(row)
  expect(document.activeElement).toBe(heading)
  expect(port.cashHistoryDetail).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('button', { name: 'กลับไปรายการเงินสด' }))
  expect(document.activeElement).toBe(row)
})

it('rejects invalid cash filters without losing the selection or consuming the cursor', async () => {
  const port = ports()
  port.cashHistory.mockResolvedValueOnce(ok(cashPage([cashItem()], 'cursor')))
    .mockResolvedValueOnce(ok(cashPage([cashItem({ requestId: 'NEXT', receiptNumber: 'LAST-002' })])))
  render(<CashHistoryWorkspace port={port} scopeKey="cash" />)
  const row = await screen.findByRole('button', { name: /TEST-001/ })
  fireEvent.click(row)
  await screen.findByText('employee-1')
  const session = screen.getByLabelText('รหัสรอบโต๊ะ')
  const search = screen.getByRole('button', { name: 'ค้นหาธุรกรรม' })
  fireEvent.change(session, { target: { value: 'x'.repeat(257) } })
  fireEvent.click(search)
  expect(screen.getByRole('alert').textContent).toMatch(/ตรวจวันธุรกิจ/)
  expect(port.cashHistory).toHaveBeenCalledOnce()
  fireEvent.change(session, { target: { value: 'edited' } })
  expect(screen.queryByRole('alert')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'คืนค่าตัวกรองเงินสดที่ใช้ค้นหา' }))
  expect(document.activeElement).toBe(screen.getByLabelText('ช่วงวันธุรกรรมเงินสด'))
  expect((session as HTMLInputElement).value).toBe('')
  expect(row.getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByText('employee-1')).toBeTruthy()
  expect(port.cashHistoryDetail).toHaveBeenCalledOnce()
  expect(port.cashHistory).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('button', { name: 'อ่านธุรกรรมเพิ่มเติม' }))
  expect(port.cashHistory.mock.calls[1][0]).toMatchObject({ cursor: 'cursor' })
  await screen.findByRole('button', { name: /LAST-002/ })
})

it('restores all applied cash filters without fetching and keeps reset distinct', async () => {
  const port = ports()
  render(<CashHistoryWorkspace port={port} scopeKey="cash" />)
  await screen.findByRole('button', { name: /TEST-001/ })
  const values = {
    'ช่วงวันธุรกรรมเงินสด': 'All', 'เลขใบเสร็จ': 'TEST-001', 'รหัสรอบโต๊ะ': 'SESSION-1', 'รหัสโต๊ะ ณ คิดเงิน': 'A01',
    'รหัสชุดออเดอร์เดิม': 'BATCH', 'รหัสพนักงานที่รับเงินเดิม': 'employee-1', 'รหัสรอบร้านเดิม': 'STORE-1', 'รหัสกะเดิม': 'SHIFT-1',
    'ช่องทางชำระ': 'Cash', 'สถานะธุรกรรม': 'Completed', 'ผลจำลองใบเสร็จ': 'Failed',
  }
  const input = (name: string) => screen.getByLabelText(name) as HTMLInputElement
  for (const [name, value] of Object.entries(values)) fireEvent.change(input(name), { target: { value } })
  fireEvent.click(screen.getByRole('button', { name: 'ค้นหาธุรกรรม' }))
  await screen.findByRole('button', { name: /TEST-001/ })
  for (const name of Object.keys(values)) {
    const field = input(name)
    fireEvent.change(field, { target: { value: field.tagName === 'SELECT' ? (name === 'ช่วงวันธุรกรรมเงินสด' ? 'Today' : 'All') : 'new' } })
  }
  fireEvent.click(screen.getByRole('button', { name: 'คืนค่าตัวกรองเงินสดที่ใช้ค้นหา' }))
  for (const [name, value] of Object.entries(values)) expect(input(name).value).toBe(value)
  expect(screen.queryByText(/ยังไม่ได้ใช้ตัวกรอง/)).toBeNull()
  expect(port.cashHistory).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByRole('button', { name: 'ล้างตัวกรองธุรกรรม' }))
  await screen.findByRole('button', { name: /TEST-001/ })
  expect(port.cashHistory.mock.calls[2][0]).toEqual({ limit: 20 })
  expect(input('ช่วงวันธุรกรรมเงินสด').value).toBe('Today')
  expect(input('ผลจำลองใบเสร็จ').value).toBe('All')
})

it('can discard an incomplete explicit day before a cash search', async () => {
  const port = ports()
  render(<CashHistoryWorkspace port={port} scopeKey="cash" />)
  await screen.findByRole('button', { name: /TEST-001/ })
  const mode = screen.getByLabelText('ช่วงวันธุรกรรมเงินสด') as HTMLSelectElement
  fireEvent.change(mode, { target: { value: 'Date' } })
  fireEvent.click(screen.getByRole('button', { name: 'คืนค่าตัวกรองเงินสดที่ใช้ค้นหา' }))
  expect(mode.value).toBe('Today')
  expect(port.cashHistory).toHaveBeenCalledOnce()
})

it('jumps through the selected receipt without remounting its evidence or reloading the search', async () => {
  const port = ports()
  const shift = vi.fn(async () => ({ kind: 'notFound' as const }))
  render(<CashHistoryWorkspace port={{ ...port, cashHistoryShiftContext: shift }} scopeKey="one" />)
  const row = await screen.findByRole('button', { name: /TEST-001/ })
  fireEvent.click(row)
  const menu = within(await screen.findByRole('navigation', { name: 'หัวข้อบิลเงินสด' }))
  const evidence = screen.getByRole('region', { name: 'หลักฐานรอบร้านและกะ' })
  expect(menu.queryByRole('button', { name: 'ย้ายรายการ' })).toBeNull()
  const address = window.location.href
  fireEvent.change(screen.getByLabelText('เลขใบเสร็จ'), { target: { value: 'DRAFT' } })
  for (const name of ['ยอดชำระ', 'รายการสินค้า', 'กะและใบเสร็จ', 'เหตุการณ์', 'งานผลิต']) {
    const shortcut = menu.getByRole('button', { name })
    fireEvent.click(shortcut)
    const back = screen.getByRole('button', { name: 'กลับไปเลือกหัวข้อ · ' + name })
    expect(document.activeElement).toBe(back)
    if (name === 'กะและใบเสร็จ') expect(back.nextElementSibling).toBe(evidence)
    fireEvent.click(back)
    expect(document.activeElement).toBe(shortcut)
  }
  expect(window.location.href).toBe(address)
  expect(row.getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByDisplayValue('DRAFT')).toBeTruthy()
  expect(screen.getByRole('region', { name: 'หลักฐานรอบร้านและกะ' })).toBe(evidence)
  expect(shift).toHaveBeenCalledOnce()
  expect(port.cashHistory).toHaveBeenCalledOnce()
  expect(port.cashHistoryDetail).toHaveBeenCalledOnce()
})

it('keeps the same shift read and destination when evidence arrives during a cash history jump', async () => {
  const port = ports()
  let finish!: (value: { kind: 'notFound' }) => void
  const pending = new Promise<{ kind: 'notFound' }>(resolve => { finish = resolve })
  const shift = vi.fn((_id: string, _signal?: AbortSignal) => pending)
  render(<CashHistoryWorkspace port={{ ...port, cashHistoryShiftContext: shift }} scopeKey="held-shift" />)
  fireEvent.click(await screen.findByRole('button', { name: /TEST-001/ }))
  await screen.findByText('กำลังอ่านหลักฐานรอบร้านและกะ')
  const shortcut = screen.getByRole('button', { name: 'กะและใบเสร็จ' })
  fireEvent.click(shortcut)
  const back = screen.getByRole('button', { name: 'กลับไปเลือกหัวข้อ · กะและใบเสร็จ' })
  expect(shift.mock.calls[0][1]?.aborted).toBe(false)
  expect(shortcut.getAttribute('aria-current')).toBe('location')
  await act(async () => { finish({ kind: 'notFound' }); await pending })
  await screen.findByText('ยังอ่านหลักฐานรอบร้านและกะไม่ได้ ยอดชำระที่บันทึกยังคงเดิม')
  expect(document.activeElement).toBe(back)
  fireEvent.click(back)
  expect(document.activeElement).toBe(shortcut)
  expect(shortcut.hasAttribute('aria-current')).toBe(false)
  expect(shift).toHaveBeenCalledOnce()
  expect(port.cashHistory).toHaveBeenCalledOnce()
  expect(port.cashHistoryDetail).toHaveBeenCalledOnce()
})

it('discards section navigation when the selected receipt changes or its next read fails', async () => {
  const port = ports(), next = cashItem({ requestId: 'SECOND', receiptNumber: 'TEST-002' })
  port.cashHistory.mockResolvedValueOnce(ok(cashPage([cashItem(), next])))
  port.cashHistoryDetail.mockResolvedValueOnce(ok(cashDetail())).mockResolvedValueOnce({ kind: 'notFound' })
  render(<CashHistoryWorkspace port={port} scopeKey="one" />)
  fireEvent.click(await screen.findByRole('button', { name: /TEST-001/ }))
  fireEvent.click(await screen.findByRole('button', { name: 'ยอดชำระ' }))
  expect(screen.getByRole('button', { name: /กลับไปเลือกหัวข้อ/ })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /TEST-002/ }))
  await screen.findByText('ยังอ่านรายละเอียดนี้ไม่ได้ กรุณาค้นหาใหม่')
  expect(screen.queryByRole('navigation', { name: 'หัวข้อบิลเงินสด' })).toBeNull()
  expect(screen.queryByRole('button', { name: /กลับไปเลือกหัวข้อ/ })).toBeNull()
})

it('keeps the current section when filters change without taking focus from the draft', async () => {
  const port = ports()
  render(<CashHistoryWorkspace port={port} scopeKey="one" />)
  fireEvent.click(await screen.findByRole('button', { name: /TEST-001/ }))
  const jump = await screen.findByRole('button', { name: 'งานผลิต' })
  fireEvent.click(jump)
  const draft = screen.getByLabelText('เลขใบเสร็จ')
  draft.focus()
  fireEvent.change(draft, { target: { value: 'UNAPPLIED' } })
  expect(document.activeElement).toBe(draft)
  fireEvent.click(jump)
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'กลับไปเลือกหัวข้อ · งานผลิต' }))
  fireEvent.click(screen.getByRole('button', { name: 'กลับไปรายการเงินสด' }))
  expect(document.activeElement).toBe(screen.getByRole('button', { name: /TEST-001/ }))
  expect(screen.queryByRole('navigation', { name: 'หัวข้อบิลเงินสด' })).toBeNull()
})

it('keeps a focused jump visible as earlier evidence loads and stops following after a manual scroll', async () => {
  const port = ports()
  const disconnect = vi.fn()
  let resize!: () => void
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resize = callback }
    observe() {}
    disconnect = disconnect
  })
  try {
    render(<CashHistoryWorkspace port={port} scopeKey="one" />)
    fireEvent.click(await screen.findByRole('button', { name: /TEST-001/ }))
    const jump = await screen.findByRole('button', { name: 'งานผลิต' })
    fireEvent.click(jump)
    const back = screen.getByRole('button', { name: 'กลับไปเลือกหัวข้อ · งานผลิต' })
    const reveal = vi.fn()
    Object.defineProperty(back, 'scrollIntoView', { value: reveal })
    resize()
    expect(reveal).not.toHaveBeenCalled()
    Object.defineProperty(back, 'offsetTop', { configurable: true, value: 800 })
    resize()
    expect(reveal).toHaveBeenCalledOnce()
    fireEvent.wheel(back)
    expect(disconnect).toHaveBeenCalled()
    Object.defineProperty(back, 'offsetTop', { value: 900 })
    resize()
    expect(reveal).toHaveBeenCalledOnce()
    fireEvent.click(back)
    expect(document.activeElement).toBe(jump)
  } finally {
    vi.unstubAllGlobals()
  }
})

const adjacentCash = [cashItem(), cashItem({ requestId: 'CASH-2', receiptNumber: 'TEST-002' }), cashItem({ requestId: 'CASH-3', receiptNumber: 'TEST-003' })]
const cashButton = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement
function adjacentCashPort() {
  const port = ports()
  port.cashHistory.mockResolvedValue(ok(cashPage(adjacentCash.slice(0, 2), 'PAGE2')))
  port.cashHistoryDetail.mockImplementation(async requestId => ok(cashDetail(adjacentCash.find(row => row.requestId === requestId)!)))
  return port
}

it('moves through loaded receipts only and returns to the newly selected row with the draft intact', async () => {
  const port = adjacentCashPort()
  render(<CashHistoryWorkspace port={port} scopeKey="adjacent" />)
  const rows = await screen.findAllByRole('button', { name: /TEST-00/ })
  fireEvent.click(rows[0])
  await screen.findByRole('heading', { name: 'TEST-001' })
  expect(cashButton('บิลก่อนหน้า').disabled).toBe(true)
  fireEvent.click(cashButton('บิลก่อนหน้า'))
  fireEvent.change(screen.getByLabelText('เลขใบเสร็จ'), { target: { value: 'DRAFT' } })
  fireEvent.click(cashButton('งานผลิต'))
  fireEvent.click(cashButton('บิลถัดไป'))
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'รายละเอียดที่บันทึกไว้' }))
  expect(screen.getByText('บิลที่ 2 จาก 2 ที่โหลดแล้ว')).toBeTruthy()
  await screen.findByRole('heading', { name: 'TEST-002' })
  expect(screen.queryByRole('button', { name: /กลับไปเลือกหัวข้อ/ })).toBeNull()
  expect(cashButton('บิลถัดไป').disabled).toBe(true)
  fireEvent.click(cashButton('บิลถัดไป'))
  expect(rows[1].getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(cashButton('กลับไปรายการเงินสด'))
  expect(document.activeElement).toBe(rows[1])
  expect(screen.getByDisplayValue('DRAFT')).toBeTruthy()
  expect(port.cashHistoryDetail.mock.calls.map(([id]) => id)).toEqual(['CASH-1', 'CASH-2'])
  expect(port.cashHistory).toHaveBeenCalledOnce()
})

it('extends receipt navigation only after accepting a continuation and keeps the current detail mounted', async () => {
  const port = adjacentCashPort()
  port.cashHistory.mockResolvedValueOnce(ok(cashPage(adjacentCash.slice(0, 2), 'PAGE2')))
    .mockResolvedValueOnce(ok(cashPage([adjacentCash[1]]))).mockResolvedValueOnce(ok(cashPage([adjacentCash[2]])))
  render(<CashHistoryWorkspace port={port} scopeKey="adjacent" />)
  fireEvent.click(await screen.findByRole('button', { name: /TEST-002/ }))
  const original = await screen.findByRole('heading', { name: 'TEST-002' })
  fireEvent.click(cashButton('อ่านธุรกรรมเพิ่มเติม'))
  await screen.findByText('ยังอ่านหน้าถัดไปไม่ได้ กรุณาค้นหาใหม่')
  expect(cashButton('บิลถัดไป').disabled).toBe(true)
  fireEvent.click(cashButton('อ่านธุรกรรมเพิ่มเติม'))
  await screen.findByText('บิลที่ 2 จาก 3 ที่โหลดแล้ว')
  expect(screen.getByRole('heading', { name: 'TEST-002' })).toBe(original)
  expect(port.cashHistoryDetail).toHaveBeenCalledOnce()
  fireEvent.click(cashButton('บิลถัดไป'))
  await screen.findByRole('heading', { name: 'TEST-003' })
  fireEvent.click(cashButton('บิลก่อนหน้า'))
  await screen.findByRole('heading', { name: 'TEST-002' })
  expect(port.cashHistory).toHaveBeenCalledTimes(3)
  expect(port.cashHistoryDetail.mock.calls.map(([id]) => id)).toEqual(['CASH-2', 'CASH-3', 'CASH-2'])
})

it.each(['return', 'close', 'search'])('discards late adjacent cash detail on %s', async action => {
  const port = adjacentCashPort()
  let finish!: (value: QueryResult<CashHistoryDetail>) => void
  port.cashHistoryDetail.mockResolvedValueOnce(ok(cashDetail())).mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  render(<CashHistoryWorkspace port={port} scopeKey="adjacent" />)
  fireEvent.click(await screen.findByRole('button', { name: /TEST-001/ }))
  await screen.findByRole('heading', { name: 'TEST-001' })
  fireEvent.click(cashButton('บิลถัดไป'))
  expect(screen.queryByRole('heading', { name: 'TEST-001' })).toBeNull()
  const signal = port.cashHistoryDetail.mock.calls[1][1]!
  fireEvent.click(cashButton(action === 'return' ? 'บิลก่อนหน้า' : action === 'close' ? 'กลับไปรายการเงินสด' : 'อ่านประวัติใหม่'))
  expect(signal.aborted).toBe(true)
  const getter = vi.fn(() => cashDetail(adjacentCash[1]))
  await act(async () => finish({ kind: 'ok', get value() { return getter() } }))
  expect(getter).not.toHaveBeenCalled()
  expect(screen.queryByRole('heading', { name: 'TEST-002' })).toBeNull()
  if (action === 'return') expect(screen.getByRole('heading', { name: 'TEST-001' })).toBeTruthy()
  else expect(screen.queryByText('บิลถัดไป')).toBeNull()
})

it('permits returning to the previous receipt after a mismatched detail without showing the wrong bill', async () => {
  const port = adjacentCashPort()
  port.cashHistoryDetail.mockResolvedValueOnce(ok(cashDetail())).mockResolvedValueOnce(ok(cashDetail(adjacentCash[2])))
  render(<CashHistoryWorkspace port={port} scopeKey="adjacent" />)
  fireEvent.click(await screen.findByRole('button', { name: /TEST-001/ }))
  await screen.findByRole('heading', { name: 'TEST-001' })
  fireEvent.click(cashButton('บิลถัดไป'))
  await screen.findByText('ยังอ่านรายละเอียดนี้ไม่ได้ กรุณาค้นหาใหม่')
  expect(screen.queryByRole('heading', { name: /TEST-/ })).toBeNull()
  fireEvent.click(cashButton('บิลก่อนหน้า'))
  await screen.findByRole('heading', { name: 'TEST-001' })
  expect(port.cashHistory).toHaveBeenCalledOnce()
})

it('offers no adjacent actions on a single linked receipt', async () => {
  render(<CashHistoryWorkspace port={ports()} scopeKey="one" target={link} />)
  await screen.findByRole('heading', { name: link.receipt })
  expect(screen.queryByText('บิลก่อนหน้า')).toBeNull()
  expect(screen.queryByText('บิลถัดไป')).toBeNull()
  fireEvent.click(cashButton('กลับไปรายการเงินสด'))
  expect(document.activeElement).toBe(screen.getByRole('button', { name: /TEST-001/ }))
})

it('rejects a pasted receipt prefix and flags every overlong cash identifier without changing the linked sale', async () => {
  const port = ports(), user = userEvent.setup()
  render(<CashHistoryWorkspace port={port} scopeKey="cash" target={link} />)
  const selected = await screen.findByText('employee-1')
  const receipt = screen.getByLabelText('เลขใบเสร็จ') as HTMLInputElement
  const ids = ['รหัสรอบโต๊ะ', 'รหัสโต๊ะ ณ คิดเงิน', 'รหัสชุดออเดอร์เดิม', 'รหัสพนักงานที่รับเงินเดิม', 'รหัสรอบร้านเดิม', 'รหัสกะเดิม']
  const fields = ids.map(label => screen.getByLabelText(label) as HTMLInputElement)
  for (const field of fields) {
    expect(field.hasAttribute('maxlength')).toBe(false)
    fireEvent.change(field, { target: { value: 'A'.repeat(257) } })
  }
  await user.clear(receipt)
  await user.paste('R'.repeat(129))
  const submit = screen.getByRole('button', { name: 'ค้นหาธุรกรรม' })
  await user.click(submit)
  expect(receipt.value).toBe('R'.repeat(129))
  expect(document.activeElement).toBe(receipt)
  expect(document.getElementById(receipt.getAttribute('aria-describedby')!)?.textContent).toContain('129/128')
  for (const field of fields) {
    expect(field.getAttribute('aria-invalid')).toBe('true')
    expect(document.getElementById(field.getAttribute('aria-describedby')!)?.textContent).toContain('257/256')
  }
  await user.click(submit)
  expect(document.activeElement).toBe(receipt)
  fireEvent.change(receipt, { target: { value: 'R'.repeat(128) } })
  expect(receipt.hasAttribute('aria-describedby')).toBe(false)
  await user.click(submit)
  expect(document.activeElement).toBe(fields[0])
  await user.click(screen.getByRole('button', { name: 'คืนค่าตัวกรองเงินสดที่ใช้ค้นหา' }))
  expect(receipt.value).toBe(link.receipt)
  expect(fields[0].value).toBe(link.tableSessionId)
  expect(selected.isConnected).toBe(true)
  expect(port.cashHistory).toHaveBeenCalledOnce()
  expect(port.cashHistoryDetail).toHaveBeenCalledOnce()
})

it('applies the complete trimmed receipt and order batch at their contract limits', async () => {
  const port = ports()
  render(<CashHistoryWorkspace port={port} scopeKey="cash" />)
  await screen.findByRole('button', { name: /TEST-001/ })
  const receiptNumber = 'R'.repeat(128), orderBatchId = 'A'.repeat(256)
  fireEvent.change(screen.getByLabelText('เลขใบเสร็จ'), { target: { value: ' ' + receiptNumber + ' ' } })
  fireEvent.change(screen.getByLabelText('รหัสชุดออเดอร์เดิม'), { target: { value: ' ' + orderBatchId + ' ' } })
  fireEvent.click(screen.getByRole('button', { name: 'ค้นหาธุรกรรม' }))
  expect(port.cashHistory.mock.calls[1][0]).toMatchObject({ receiptNumber, orderBatchId })
})

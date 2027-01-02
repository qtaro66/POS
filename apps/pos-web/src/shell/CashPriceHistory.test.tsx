import { HistoryBillScope } from './HistoryBillLinks.tsx'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { createOrderingClient } from '../api/orderingClient.ts'
import { cashItemizedDetail } from '../api/cashHistoryTestFixtures.ts'
import { parseCashPriceHistory, type CashPriceSource } from '../api/cashPriceHistoryContracts.ts'
import { CashPriceHistory } from './CashPriceHistory.tsx'
const identity = { serviceOrigin: 'https://branch.test', branchId: 'branch', deviceId: 'D', employeeId: 'VIEWER', deviceCredential: 'v1.device', employeeSessionToken: 'v1.session' }
const action = (n = 1) => '20000000-0000-4000-8000-' + String(n).padStart(12, '0')
const state = (base = 100) => ({ kind: 'FixedAmount', requestedValue: 10, eligibleBase: base, requestedAmount: 10, appliedAmount: Math.min(base, 10) })
const item = (source: CashPriceSource = 'Discount', n = 1) => ({ actionRequestId: action(n), source, deviceId: 'OLD-D', requesterEmployeeId: 'OLD-E', approverEmployeeId: 'APPROVER', tableVersion: n + 1, committedAt: '2026-11-24T02:00:00Z', discount: source === 'Discount' ? { orderLineId: null, before: state(), after: { kind: null, requestedValue: null, eligibleBase: 100, requestedAmount: 0, appliedAmount: 0 } } : null, price: source === 'PriceOverride' ? { orderLineId: 'ORIGINAL-CANCELLED-LINE', masterUnitPrice: 100, previousUnitPrice: 100, effectiveUnitPrice: 0, reason: 'Recorded price', beforeLineDiscount: state(), afterLineDiscount: state(0), beforeBillDiscount: state(), afterBillDiscount: state(0) } : null, draftPrice: source === 'DraftPrice' ? { previousActionRequestId: null, draftLineId: action(100 + n), sellableItemId: 'ITEM', masterUnitPrice: 100, previousUnitPrice: 100, effectiveUnitPrice: 0, reason: 'Recorded draft' } : null })
const page = (source: CashPriceSource = 'Discount') => ({ schemaVersion: 1, branchId: 'branch', asOf: '2026-11-24T03:00:00Z', requestId: 'CASH-1', tableSessionId: 'SESSION-1', paymentRequestId: 'PREPARE-1', paymentPendingVersion: 30, source, items: [item(source)], nextCursor: null as string | null })
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } })
function harness() {
  const calls: { url: URL; init: RequestInit }[] = [], state = { mode: 'ok', pages: false }
  const client = createOrderingClient(identity, { fetch: async (input, init) => {
    const url = new URL(String(input)); calls.push({ url, init: init! }); if (state.mode === '503') return json({}, 503)
    const source = url.searchParams.get('source') as CashPriceSource, value = page(source); if (state.mode === 'foreign') value.branchId = 'OTHER'
    if (state.pages) { value.items = url.searchParams.has('cursor') ? [item(source, state.mode === 'duplicate' ? 1 : 11)] : Array.from({ length: 10 }, (_, i) => item(source, i + 1)); value.nextCursor = url.searchParams.has('cursor') ? null : 'NEXT' }
    if (state.mode === 'empty' && url.searchParams.has('cursor')) value.items = []
    return json(value)
  } }); return { client, calls, state }
}
it.each(['Discount', 'PriceOverride', 'DraftPrice'] as const)('binds and freezes exact %s facts independently of paid items and current prices', source => {
  const raw = page(source), value = parseCashPriceHistory(raw, cashItemizedDetail(), { source }); expect(Object.isFrozen(value.items[0])).toBe(true); raw.items[0].approverEmployeeId = 'CHANGED'; expect(value.items[0].approverEmployeeId).toBe('APPROVER')
  for (const patch of [{ branchId: 'OTHER' }, { requestId: 'OTHER' }, { tableSessionId: 'OTHER' }, { paymentRequestId: 'OTHER' }, { paymentPendingVersion: 2 }, { source: 'Other' }, { items: [item(source), item(source)] }, { nextCursor: 'NEXT' }, { pin: 'PRIVATE' }]) expect(() => parseCashPriceHistory({ ...page(source), ...patch }, cashItemizedDetail(), { source })).toThrow()
})
it('rejects private fields, changed discount rules, invalid prices and post-payment evidence', () => {
  for (const source of ['Discount', 'PriceOverride', 'DraftPrice'] as const) for (const patch of [{ command: {} }, { tableVersion: 30 }, { requesterEmployeeId: '' }]) expect(() => parseCashPriceHistory({ ...page(source), items: [{ ...item(source), ...patch }] }, cashItemizedDetail(), { source })).toThrow()
  const price = item('PriceOverride').price!; expect(() => parseCashPriceHistory({ ...page('PriceOverride'), items: [{ ...item('PriceOverride'), price: { ...price, effectiveUnitPrice: -1 } }] }, cashItemizedDetail(), { source: 'PriceOverride' })).toThrow()
  expect(() => parseCashPriceHistory({ ...page('PriceOverride'), items: [{ ...item('PriceOverride'), price: { ...price, afterLineDiscount: { ...state(0), requestedValue: 99 } } }] }, cashItemizedDetail(), { source: 'PriceOverride' })).toThrow()
  expect(() => parseCashPriceHistory({ ...page('DraftPrice'), items: [{ ...item('DraftPrice'), draftPrice: { ...item('DraftPrice').draftPrice!, consumption: {} } }] }, cashItemizedDetail(), { source: 'DraftPrice' })).toThrow()
})
it('validates query and immutable cash subject before encoded GET transport without PIN/body', async () => {
  const { client, calls } = harness(); expect((await client.cashPriceHistory(cashItemizedDetail())).kind).toBe('ok')
  expect(calls[0].url.pathname).toBe('/api/v1/ordering/transaction-history/cash-sales/CASH-1/price-history'); expect(calls[0].init.method).toBe('GET'); expect(calls[0].init.body).toBeUndefined()
  for (const query of [{ source: 'Other' }, { limit: 0 }, { limit: 21 }, { cursor: '' }, { pin: 'PRIVATE' }]) expect((await client.cashPriceHistory(cashItemizedDetail(), query as never)).kind).toBe('unavailable')
  expect((await client.cashPriceHistory({ ...cashItemizedDetail(), branchId: 'OTHER' })).kind).toBe('unavailable'); expect((await client.cashPriceHistory({ ...cashItemizedDetail(), bill: null })).kind).toBe('unavailable'); expect(calls).toHaveLength(1)
})
it('switches all three sources and displays original actors, zero price and approval facts read-only', async () => {
  const { client } = harness(); render(<CashPriceHistory read={client.cashPriceHistory} subject={cashItemizedDetail()} />)
  await screen.findByText('ส่วนลดทั้งบิล'); fireEvent.click(screen.getByRole('button', { name: 'หลักฐานเปลี่ยนราคาหลังส่ง' })); await screen.findByText('เหตุผลเดิม: Recorded price'); expect(screen.getByText(/ราคาหลังเปลี่ยน 0/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'หลักฐานอนุมัติราคาก่อนส่ง' })); await screen.findByText('เหตุผลเดิม: Recorded draft'); expect(screen.getByText(/ผู้อนุมัติ APPROVER/)).toBeTruthy(); expect(screen.queryByRole('textbox')).toBeNull(); expect(screen.queryByRole('button', { name: /^(ยืนยัน|คืนเงิน|ใช้ราคา)/ })).toBeNull()
})
it.each(['503', 'foreign'])('rejects %s and permits explicit source refresh', async mode => {
  const { client, state } = harness(); state.mode = mode; render(<CashPriceHistory read={client.cashPriceHistory} subject={cashItemizedDetail()} />)
  await screen.findByRole('alert'); state.mode = 'ok'; fireEvent.click(screen.getByRole('button', { name: 'อ่านหลักฐานส่วนลดและราคาใหม่' })); await screen.findByText('ส่วนลดทั้งบิล')
})
it.each(['duplicate', 'empty'])('retains bounded prior rows and stops on a %s continuation', async mode => {
  const { client, state } = harness(); state.pages = true; state.mode = mode; render(<CashPriceHistory read={client.cashPriceHistory} subject={cashItemizedDetail()} />)
  await waitFor(() => expect(document.querySelectorAll('.cash-price-history-list > li')).toHaveLength(10)); fireEvent.click(screen.getByRole('button', { name: 'อ่านหลักฐานส่วนลดหรือราคาเพิ่มเติม' })); await screen.findByRole('alert'); expect(document.querySelectorAll('.cash-price-history-list > li')).toHaveLength(10)
})
it('ignores late source results after switching to a new source', async () => {
  let release!: (value: Awaited<ReturnType<ReturnType<typeof createOrderingClient>['cashPriceHistory']>>) => void
  const s = cashItemizedDetail(), read = vi.fn<ReturnType<typeof createOrderingClient>['cashPriceHistory']>((_subject, query) => query?.source === 'Discount' ? new Promise(resolve => { release = resolve }) : Promise.resolve({ kind: 'ok', value: parseCashPriceHistory(page('DraftPrice'), s, { source: 'DraftPrice' }) }))
  render(<CashPriceHistory read={read} subject={s} />); fireEvent.click(screen.getByRole('button', { name: 'หลักฐานอนุมัติราคาก่อนส่ง' })); await screen.findByText('เหตุผลเดิม: Recorded draft')
  await act(async () => release({ kind: 'ok', value: parseCashPriceHistory(page(), s) })); expect(screen.queryByText('ส่วนลดทั้งบิล')).toBeNull()
})
it('ignores late results from a replaced owner', async () => {
  let release!: (value: Awaited<ReturnType<ReturnType<typeof createOrderingClient>['cashPriceHistory']>>) => void
  const s = cashItemizedDetail(), old = vi.fn(() => new Promise<Awaited<ReturnType<ReturnType<typeof createOrderingClient>['cashPriceHistory']>>>(resolve => { release = resolve })), { client } = harness()
  const view = render(<CashPriceHistory read={old} subject={s} />); view.rerender(<CashPriceHistory read={client.cashPriceHistory} subject={s} />); await screen.findByText('ส่วนลดทั้งบิล')
  const stale = page(); stale.items[0].approverEmployeeId = 'STALE'; await act(async () => release({ kind: 'ok', value: parseCashPriceHistory(stale, s) })); expect(screen.queryByText(/ผู้อนุมัติ STALE/)).toBeNull()
})

it('keeps whole-bill discounts and pre-submit approvals unlinked', async () => {
  const { client } = harness()
  const inspect = vi.fn()
  render(<CashPriceHistory read={client.cashPriceHistory} subject={cashItemizedDetail()} onInspectOrderLine={inspect} />)
  await screen.findByText('ส่วนลดทั้งบิล')
  expect(screen.queryByRole('button', { name: 'ดูข้อมูลตอนส่งรายการนี้' })).toBeNull()
  fireEvent.click(screen.getByText('หลักฐานอนุมัติราคาก่อนส่ง'))
  await screen.findByText('เหตุผลเดิม: Recorded draft')
  expect(screen.queryByRole('button', { name: 'ดูข้อมูลตอนส่งรายการนี้' })).toBeNull()
  expect(inspect).not.toHaveBeenCalled()
})

it('links a historical override absent from paid lines and preserves the expanded evidence', async () => {
  const { client, calls } = harness()
  const inspect = vi.fn()
  render(<CashPriceHistory read={client.cashPriceHistory} subject={cashItemizedDetail()} onInspectOrderLine={inspect} />)
  fireEvent.click(screen.getByText('หลักฐานเปลี่ยนราคาหลังส่ง'))
  const origin = await screen.findByRole('button', { name: 'ดูข้อมูลตอนส่งรายการนี้' })
  const details = screen.getByText('ส่วนลดที่บันทึกตอนเปลี่ยนราคา').closest('details')!
  details.open = true
  const before = calls.length
  fireEvent.click(origin)
  expect(inspect).toHaveBeenCalledExactlyOnceWith('ORIGINAL-CANCELLED-LINE', origin)
  expect(details.open).toBe(true)
  expect(calls).toHaveLength(before)
})

it('binds each cash discount to its own submitted line and never to its action id', async () => {
  const { client } = harness()
  const inspect = vi.fn()
  const linked = ['LINE-A', 'LINE-B'].map((orderLineId, i) => ({
    ...item('Discount', i + 1), discount: { ...item().discount!, orderLineId },
  }))
  const read: typeof client.cashPriceHistory = async subject => ({
    kind: 'ok', value: parseCashPriceHistory({ ...page(), items: linked }, subject, {}),
  })
  render(<CashPriceHistory read={read} subject={cashItemizedDetail()} onInspectOrderLine={inspect} />)
  const origins = await screen.findAllByRole('button', { name: 'ดูข้อมูลตอนส่งรายการนี้' })
  fireEvent.click(origins[1])
  expect(inspect).toHaveBeenCalledExactlyOnceWith('LINE-B', origins[1])
})

it('does not present a local bill jump for a whole-bill discount, draft or missing override target', async () => {
  const { client } = harness()
  const detail = cashItemizedDetail()
  render(<HistoryBillScope lines={detail.bill?.items}>
    <CashPriceHistory read={client.cashPriceHistory} subject={detail} />
  </HistoryBillScope>)
  await screen.findByText('ส่วนลดทั้งบิล')
  expect(screen.queryByText('ดูรายการนี้ในบิล')).toBeNull()
  fireEvent.click(screen.getByText('หลักฐานอนุมัติราคาก่อนส่ง'))
  await screen.findByText('เหตุผลเดิม: Recorded draft')
  expect(screen.queryByText('ดูรายการนี้ในบิล')).toBeNull()
  expect(screen.queryByText('ไม่พบรหัสรายการนี้ในรายการสินค้าที่บันทึกในบิล')).toBeNull()
  fireEvent.click(screen.getByText('หลักฐานเปลี่ยนราคาหลังส่ง'))
  await screen.findByText('ไม่พบรหัสรายการนี้ในรายการสินค้าที่บันทึกในบิล')
  expect(screen.getByText('เหตุผลเดิม: Recorded price')).toBeTruthy()
  expect(screen.queryByText('ดูรายการนี้ในบิล')).toBeNull()
})

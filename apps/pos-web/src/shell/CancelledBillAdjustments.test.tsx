import { HistoryBillLine, HistoryBillScope } from './HistoryBillLinks.tsx'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { createOrderingClient } from '../api/orderingClient.ts'
import { parseCancelledBillDetail } from '../api/cancelledBillHistoryContracts.ts'
import { parseCancelledBillAdjustments, type AdjustmentSource } from '../api/cancelledBillAdjustmentContracts.ts'
import { CancelledBillAdjustments } from './CancelledBillAdjustments.tsx'
const identity = { serviceOrigin: 'https://branch.test', branchId: 'B', deviceId: 'D', employeeId: 'VIEWER', deviceCredential: 'v1.device', employeeSessionToken: 'v1.session' }
const id = '11111111-2222-4333-8444-555555555555', scope = { ...identity }
const baseSubject = () => parseCancelledBillDetail({ schemaVersion: 1, branchId: 'B', observedAt: '2026-12-07T02:00:00Z', receipt: { schemaVersion: 1, branchId: 'B', deviceId: 'OLD-D', requesterEmployeeId: 'OLD-E', initiatorEmployeeId: 'OLD-E', approverEmployeeId: 'APPROVER', command: { schemaVersion: 1, commandRequestId: id, tableSessionId: 'S', expectedVersion: 1, reason: null }, tableId: 'A01', previousStatus: 'Ordering', status: 'Cancelled', historicalLineCount: 1, previousAmountDue: 0, tableVersion: 2, committedAt: '2026-12-07T01:00:00Z' }, lines: [{ orderLineId: 'LINE', sellableItemId: 'ITEM', displayName: 'Recorded', originalQuantity: 3, activeQuantity: 0, status: 'Cancelled', unitPrice: 20, masterUnitPrice: 100, fulfillmentType: 'DineIn', comment: null }] }, scope, id)
const subject = () => { const v = baseSubject(); return parseCancelledBillDetail({ ...v, lines: v.lines.map(line => ({ ...line, originalQuantity: 30 })), receipt: { ...v.receipt, command: { ...v.receipt.command, expectedVersion: 9 }, tableVersion: 10 } }, scope, id) }
const actionId = (n = 1) => '20000000-0000-4000-8000-' + String(n).padStart(12, '0')
const state = (base = 100) => ({ kind: 'FixedAmount', requestedValue: 20, eligibleBase: base, requestedAmount: 20, appliedAmount: Math.min(20, base) })
const item = (source: AdjustmentSource = 'Discount', n = 1) => ({ actionRequestId: actionId(n), source, deviceId: 'OLD-D', requesterEmployeeId: 'OLD-E', approverEmployeeId: 'APPROVER', tableVersion: 2, committedAt: '2026-12-07T01:00:00Z', discount: source === 'Discount' ? { orderLineId: 'LINE', before: { kind: null, requestedValue: null, eligibleBase: 100, requestedAmount: 0, appliedAmount: 0 }, after: state() } : null, price: source === 'PriceOverride' ? { orderLineId: 'LINE', masterUnitPrice: 100, previousUnitPrice: 100, effectiveUnitPrice: 0, reason: 'Recorded price reason', beforeLineDiscount: state(), afterLineDiscount: state(0), beforeBillDiscount: state(), afterBillDiscount: state(0) } : null })
const page = (source: AdjustmentSource = 'Discount') => ({ schemaVersion: 1, branchId: 'B', asOf: '2026-12-07T02:00:00Z', commandRequestId: id, tableSessionId: 'S', source, items: [item(source)], nextCursor: null as string | null })
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } })
function harness() {
  const calls: { url: URL; init: RequestInit }[] = [], state = { mode: 'ok', pages: false }
  const client = createOrderingClient(identity, { fetch: async (input, init) => {
    const url = new URL(String(input)); calls.push({ url, init: init! }); if (state.mode === '503') return json({}, 503)
    const source = url.searchParams.get('source') as AdjustmentSource, v = page(source); if (state.mode === 'foreign') v.branchId = 'OTHER'
    if (state.pages) { v.items = url.searchParams.has('cursor') ? [item(source, state.mode === 'duplicate' ? 1 : 11)] : Array.from({ length: 10 }, (_, i) => item(source, i + 1)); v.nextCursor = url.searchParams.has('cursor') ? null : 'NEXT' }
    if (state.mode === 'empty' && url.searchParams.has('cursor')) v.items = []
    return json(v)
  } }); return { client, state, calls }
}
it('strictly binds exact subject/source/actors/version fields and freezes detached discount evidence', () => {
  const raw = page(), value = parseCancelledBillAdjustments(raw, subject(), {}); raw.items[0].discount!.after.requestedValue = 99; expect(value.items[0].discount?.after.requestedValue).toBe(20); expect(Object.isFrozen(value.items[0].discount?.after)).toBe(true)
  for (const change of [{ branchId: 'OTHER' }, { commandRequestId: 'OTHER' }, { tableSessionId: 'OTHER' }, { source: 'PriceOverride' }, { pin: 'PRIVATE' }, { items: [item(), item()] }, { nextCursor: 'NEXT' }, { items: [{ ...item(), tableVersion: 10 }] }, { items: [{ ...item(), command: 'PRIVATE' }] }]) expect(() => parseCancelledBillAdjustments({ ...page(), ...change }, subject(), {})).toThrow()
})
it('validates historical bill/line discount removal and rejects foreign targets or contradictory amounts', () => {
  const removed = { ...item(), discount: { orderLineId: null, before: state(), after: { kind: null, requestedValue: null, eligibleBase: 100, requestedAmount: 0, appliedAmount: 0 } } }
  expect(parseCancelledBillAdjustments({ ...page(), items: [removed] }, subject(), {}).items[0].discount?.after.kind).toBeNull()
  for (const bad of [{ ...item().discount!, orderLineId: 'FOREIGN' }, { ...item().discount!, after: { ...state(), appliedAmount: 999 } }, { ...item().discount!, after: { ...state(), pin: 'PRIVATE' } }]) expect(() => parseCancelledBillAdjustments({ ...page(), items: [{ ...item(), discount: bad }] }, subject(), {})).toThrow()
})
it('retains zero base-item price and recorded discount effects without permitting changed rules or private fields', () => {
  expect(parseCancelledBillAdjustments(page('PriceOverride'), subject(), { source: 'PriceOverride' }).items[0].price?.effectiveUnitPrice).toBe(0)
  const original = item('PriceOverride').price!
  for (const bad of [{ ...original, orderLineId: 'FOREIGN' }, { ...original, effectiveUnitPrice: -1 }, { ...original, receipt: 'PRIVATE' }, { ...original, afterLineDiscount: { ...state(0), kind: null, requestedValue: null, requestedAmount: 0 } }]) expect(() => parseCancelledBillAdjustments({ ...page('PriceOverride'), items: [{ ...item('PriceOverride'), price: bad }] }, subject(), { source: 'PriceOverride' })).toThrow()
})
it('uses source-bound GET transport and validates caller query/scope before network access', async () => {
  const { client, calls } = harness(); expect((await client.cancelledBillAdjustments(subject())).kind).toBe('ok'); expect((await client.cancelledBillAdjustments(subject(), { source: 'PriceOverride' })).kind).toBe('ok'); expect(calls.every(c => c.init.method === 'GET' && c.init.body === undefined && !c.url.searchParams.has('pin'))).toBe(true); expect(calls[1].url.searchParams.get('source')).toBe('PriceOverride')
  for (const q of [{ limit: 21 }, { cursor: '' }, { pin: 'PRIVATE' }]) expect((await client.cancelledBillAdjustments(subject(), q)).kind).toBe('unavailable'); expect((await client.cancelledBillAdjustments({ ...subject(), branchId: 'OTHER' })).kind).toBe('unavailable'); expect(calls).toHaveLength(2)
})
it('shows separate recorded sources, approver, zero price and no mutation or PIN controls', async () => {
  const { client } = harness(); const { container } = render(<CancelledBillAdjustments read={client.cancelledBillAdjustments} subject={subject()} />); await screen.findByText(/ผู้อนุมัติ APPROVER/); expect(screen.getByText(/หลังเปลี่ยน: จำนวนเงิน 20/)).toBeTruthy(); fireEvent.click(screen.getByRole('button', { name: 'หลักฐานเปลี่ยนราคาหลังส่ง' })); await screen.findByText('ราคาสินค้าจาก Master ที่บันทึก 100 · ราคาเดิม 100 · ราคาหลังเปลี่ยน 0'); expect(container.querySelector('input[type=password]')).toBeNull(); expect(screen.queryByRole('button', { name: /^(ยืนยัน|เปลี่ยนราคา|ใช้ส่วนลด|คืนเงิน)/ })).toBeNull()
})
it.each(['503', 'foreign'])('fails closed for %s and refreshes explicitly', async mode => {
  const { client, state } = harness(); state.mode = mode; render(<CancelledBillAdjustments read={client.cancelledBillAdjustments} subject={subject()} />); expect((await screen.findByRole('alert')).textContent).toContain('ยังอ่านหลักฐานส่วนลดหรือราคาไม่ได้'); state.mode = 'ok'; fireEvent.click(screen.getByRole('button', { name: 'อ่านหลักฐานส่วนลดและราคาใหม่' })); await screen.findByText(/หลังเปลี่ยน: จำนวนเงิน 20/)
})
it.each(['duplicate', 'empty'])('rejects %s source continuation and retains prior rows until refresh', async mode => {
  const { client, state } = harness(); state.pages = true; const { container } = render(<CancelledBillAdjustments read={client.cancelledBillAdjustments} subject={subject()} />); await screen.findByRole('button', { name: 'อ่านหลักฐานส่วนลดหรือราคาเพิ่มเติม' }); state.mode = mode; fireEvent.click(screen.getByRole('button', { name: 'อ่านหลักฐานส่วนลดหรือราคาเพิ่มเติม' })); await screen.findByRole('alert'); expect(container.querySelectorAll('.cancelled-adjustments-list > li')).toHaveLength(10); state.mode = 'ok'; fireEvent.click(screen.getByRole('button', { name: 'อ่านหลักฐานส่วนลดและราคาใหม่' })); await screen.findByRole('button', { name: 'อ่านหลักฐานส่วนลดหรือราคาเพิ่มเติม' }); fireEvent.click(screen.getByRole('button', { name: 'อ่านหลักฐานส่วนลดหรือราคาเพิ่มเติม' })); await waitFor(() => expect(container.querySelectorAll('.cancelled-adjustments-list > li')).toHaveLength(11))
})
it('does not substitute a late Discount source after switching to PriceOverride', async () => {
  const { client } = harness(); let release!: () => void; const hold = new Promise<void>(resolve => { release = resolve }), selected = subject()
  const read = vi.fn(async (...args: Parameters<typeof client.cancelledBillAdjustments>) => { if (args[1]?.source === 'Discount') { await hold; return { kind: 'ok' as const, value: parseCancelledBillAdjustments(page(), selected, {}) } }; return client.cancelledBillAdjustments(...args) })
  render(<CancelledBillAdjustments read={read} subject={selected} />); await waitFor(() => expect(read).toHaveBeenCalledOnce()); fireEvent.click(screen.getByRole('button', { name: 'หลักฐานเปลี่ยนราคาหลังส่ง' })); await screen.findByText('ราคาสินค้าจาก Master ที่บันทึก 100 · ราคาเดิม 100 · ราคาหลังเปลี่ยน 0'); await act(async () => { release(); await hold }); expect(screen.queryByText(/หลังเปลี่ยน: จำนวนเงิน 20/)).toBeNull()
})
it('discards a late old owner response instead of replacing current source evidence', async () => {
  const { client } = harness(); let release!: () => void; const hold = new Promise<void>(resolve => { release = resolve }), selected = subject(); const delayed = vi.fn(async () => { await hold; return { kind: 'ok' as const, value: parseCancelledBillAdjustments({ ...page(), items: [{ ...item(), requesterEmployeeId: 'OLD-OWNER' }] }, selected, {}) } })
  const view = render(<CancelledBillAdjustments read={delayed} subject={selected} />); view.rerender(<CancelledBillAdjustments read={client.cancelledBillAdjustments} subject={selected} />); await screen.findByText(/ผู้ทำรายการ OLD-E/); await act(async () => { release(); await hold }); expect(screen.queryByText(/ผู้ทำรายการ OLD-OWNER/)).toBeNull()
})

it('returns each repeated discounted line to the exact action on the appended page', async () => {
  const { client, state, calls } = harness()
  state.pages = true
  const inspect = vi.fn()
  render(<CancelledBillAdjustments read={client.cancelledBillAdjustments} subject={subject()} onInspectOrderLine={inspect} />)
  fireEvent.click(await screen.findByText('อ่านหลักฐานส่วนลดหรือราคาเพิ่มเติม'))
  await screen.findByText(new RegExp(actionId(11)))
  const origins = screen.getAllByRole('button', { name: 'ดูข้อมูลตอนส่งรายการนี้' })
  expect(origins).toHaveLength(11)
  fireEvent.click(origins[10])
  expect(inspect).toHaveBeenCalledExactlyOnceWith('LINE', origins[10])
  expect(calls).toHaveLength(2)
  fireEvent.click(screen.getByText('หลักฐานเปลี่ยนราคาหลังส่ง'))
  await screen.findAllByText('เหตุผลเดิม: Recorded price reason')
  expect(origins[10].isConnected).toBe(false)
  const firstPrice = screen.getAllByRole('button', { name: 'ดูข้อมูลตอนส่งรายการนี้' })[0]
  fireEvent.click(firstPrice)
  expect(inspect).toHaveBeenLastCalledWith('LINE', firstPrice)
})

it('keeps a valid long cancellation identifier visible without truncating it into a search', async () => {
  const { client } = harness()
  const lineId = 'L'.repeat(257)
  const bill = subject()
  const selected = { ...bill, lines: bill.lines.map(line => ({ ...line, orderLineId: lineId })) }
  const discount = { ...item().discount!, orderLineId: lineId }
  const read: typeof client.cancelledBillAdjustments = async detail => ({
    kind: 'ok', value: parseCancelledBillAdjustments({ ...page(), items: [{ ...item(), discount }] }, detail, {}),
  })
  render(<CancelledBillAdjustments read={read} subject={selected} onInspectOrderLine={vi.fn()} />)
  await screen.findByText('ส่วนลดรายการ ' + lineId)
  expect(screen.getByText('รหัสรายการนี้ใช้ค้นหาออร์เดอร์เดิมไม่ได้')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'ดูข้อมูลตอนส่งรายการนี้' })).toBeNull()
})

it('keeps adjustments readable without an original order reader', async () => {
  const { client } = harness()
  render(<CancelledBillAdjustments read={client.cancelledBillAdjustments} subject={subject()} />)
  await screen.findByText('ส่วนลดรายการ LINE')
  expect(screen.queryByRole('button', { name: 'ดูข้อมูลตอนส่งรายการนี้' })).toBeNull()
})

it.each(['Discount', 'PriceOverride'] as const)('returns to the exact %s action on a later page without order readers', async source => {
  const { client, state, calls } = harness()
  state.pages = true
  const detail = subject()
  render(<HistoryBillScope lines={detail.lines}>
    <ul><HistoryBillLine lineId="LINE">Captured item</HistoryBillLine></ul>
    <CancelledBillAdjustments read={client.cancelledBillAdjustments} subject={detail} />
  </HistoryBillScope>)
  if (source === 'PriceOverride') fireEvent.click(screen.getByText('หลักฐานเปลี่ยนราคาหลังส่ง'))
  fireEvent.click(await screen.findByText('อ่านหลักฐานส่วนลดหรือราคาเพิ่มเติม'))
  await screen.findByText(new RegExp(actionId(11)), { selector: 'p' })
  const count = calls.length
  const origin = screen.getAllByRole('button', { name: 'ดูรายการนี้ในบิล' })[10]
  fireEvent.click(screen.getByText('หลักฐานที่โหลดแล้วสำหรับรายการนี้ (11)'))
  fireEvent.click(screen.getByRole('button', { name: new RegExp(actionId(11)) }))
  expect(document.activeElement).toBe(origin)
  fireEvent.click(origin)
  expect(document.activeElement).toBe(screen.getByText('Captured item'))
  fireEvent.click(screen.getByText(source === 'Discount' ? 'กลับไปยังหลักฐานส่วนลด' : 'กลับไปยังหลักฐานการเปลี่ยนราคา'))
  expect(document.activeElement).toBe(origin)
  expect(calls).toHaveLength(count)
  expect(screen.queryByText('ดูข้อมูลตอนส่งรายการนี้')).toBeNull()
})

it('keeps focus on the bill when adjustment evidence was replaced with a different source', async () => {
  const { client } = harness()
  const detail = subject()
  render(<HistoryBillScope lines={detail.lines}>
    <ul><HistoryBillLine lineId="LINE">Captured item</HistoryBillLine></ul>
    <CancelledBillAdjustments read={client.cancelledBillAdjustments} subject={detail} />
  </HistoryBillScope>)
  fireEvent.click(await screen.findByText('ดูรายการนี้ในบิล'))
  fireEvent.click(screen.getByText('หลักฐานเปลี่ยนราคาหลังส่ง'))
  await screen.findByText('เหตุผลเดิม: Recorded price reason')
  fireEvent.click(screen.getByText('กลับไปยังหลักฐานส่วนลด'))
  expect(document.activeElement).toBe(screen.getByText('Captured item'))
  expect(screen.queryByText('กลับไปยังหลักฐานส่วนลด')).toBeNull()
})

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { createOrderingClient } from '../api/orderingClient.ts'
import { parseCancelledBillDetail } from '../api/cancelledBillHistoryContracts.ts'
import { parseCancelledBillDraftPrices } from '../api/cancelledBillDraftPriceContracts.ts'
import { CancelledBillDraftPrices } from './CancelledBillDraftPrices.tsx'
const identity = { serviceOrigin: 'https://branch.test', branchId: 'B', deviceId: 'D', employeeId: 'VIEWER', deviceCredential: 'v1.device', employeeSessionToken: 'v1.session' }
const id = '11111111-2222-4333-8444-555555555555', action = (n = 1) => '20000000-0000-4000-8000-' + String(n).padStart(12, '0')
const subject = () => parseCancelledBillDetail({ schemaVersion: 1, branchId: 'B', observedAt: '2026-12-07T02:00:00Z', receipt: { schemaVersion: 1, branchId: 'B', deviceId: 'OLD-D', requesterEmployeeId: 'OLD-E', initiatorEmployeeId: 'OLD-E', approverEmployeeId: 'APPROVER', command: { schemaVersion: 1, commandRequestId: id, tableSessionId: 'S', expectedVersion: 20, reason: null }, tableId: 'A01', previousStatus: 'Ordering', status: 'Cancelled', historicalLineCount: 0, previousAmountDue: 0, tableVersion: 21, committedAt: '2026-12-07T01:00:00Z' }, lines: [] }, identity, id)
const item = (n = 1) => ({ actionRequestId: action(n), previousActionRequestId: null as string | null, draftLineId: action(100 + n), sellableItemId: 'ITEM', deviceId: 'OLD-D', requesterEmployeeId: 'OLD-E', approverEmployeeId: 'APPROVER', tableVersion: n + 1, committedAt: '2026-12-07T01:00:00Z', masterUnitPrice: 100, previousUnitPrice: 100, effectiveUnitPrice: 0, reason: 'Recorded draft reason' })
const page = () => ({ schemaVersion: 1, branchId: 'B', asOf: '2026-12-07T02:00:00Z', commandRequestId: id, tableSessionId: 'S', items: [item()], nextCursor: null as string | null })
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } })
function harness() {
  const calls: { url: URL; init: RequestInit }[] = [], state = { mode: 'ok', pages: false }
  const client = createOrderingClient(identity, { fetch: async (input, init) => {
    const url = new URL(String(input)); calls.push({ url, init: init! }); if (state.mode === '503') return json({}, 503)
    const value = page(); if (state.mode === 'foreign') value.branchId = 'OTHER'
    if (state.pages) { value.items = url.searchParams.has('cursor') ? [item(state.mode === 'duplicate' ? 1 : 11)] : Array.from({ length: 10 }, (_, i) => item(i + 1)); value.nextCursor = url.searchParams.has('cursor') ? null : 'NEXT' }
    if (state.mode === 'empty' && url.searchParams.has('cursor')) value.items = []
    return json(value)
  } }); return { client, calls, state }
}
it('binds closed subject and immutable facts, retains zero prices and freezes detached records', () => {
  const raw = page(), value = parseCancelledBillDraftPrices(raw, subject()); raw.items[0].reason = 'Changed'
  expect(value.items[0].reason).toBe('Recorded draft reason'); expect(value.items[0].effectiveUnitPrice).toBe(0)
  expect(Object.isFrozen(value.items)).toBe(true); expect(Object.isFrozen(value.items[0])).toBe(true)
  for (const patch of [{ branchId: 'OTHER' }, { tableSessionId: 'OTHER' }, { commandRequestId: action(9) }, { pin: 'PRIVATE' }, { nextCursor: 'NEXT' }, { items: [item(), item()] }]) expect(() => parseCancelledBillDraftPrices({ ...page(), ...patch }, subject())).toThrow()
})
it('rejects private fields, invalid prices/actors/draft identifiers and future versions', () => {
  for (const patch of [{ command: {} }, { consumption: {} }, { previousUnitPrice: 9 }, { effectiveUnitPrice: -1 }, { masterUnitPrice: Infinity }, { draftLineId: 'ORDER-LINE' }, { actionRequestId: 'BAD' }, { previousActionRequestId: action() }, { deviceId: '' }, { tableVersion: 21 }, { reason: ' bad ' }, { reason: 'bad\u0001' }]) expect(() => parseCancelledBillDraftPrices({ ...page(), items: [{ ...item(), ...patch }] }, subject())).toThrow()
})
it('checks in-page predecessor owner, target, price and monotonic version bindings', () => {
  const parent = item(), child = { ...item(2), draftLineId: parent.draftLineId, previousActionRequestId: parent.actionRequestId, previousUnitPrice: 0, effectiveUnitPrice: 150 }
  expect(parseCancelledBillDraftPrices({ ...page(), items: [child, parent] }, subject()).items).toHaveLength(2)
  for (const patch of [{ draftLineId: action(99) }, { sellableItemId: 'OTHER' }, { requesterEmployeeId: 'OTHER' }, { previousUnitPrice: 1 }, { tableVersion: 2 }]) expect(() => parseCancelledBillDraftPrices({ ...page(), items: [{ ...child, ...patch }, parent] }, subject())).toThrow()
})
it('uses sanitized GET and rejects foreign subjects and invalid query before network access', async () => {
  const { client, calls } = harness(); expect((await client.cancelledBillDraftPrices(subject())).kind).toBe('ok')
  expect(calls[0].url.pathname.endsWith('/' + id + '/draft-prices')).toBe(true); expect(calls[0].init.method).toBe('GET'); expect(calls[0].init.body).toBeUndefined()
  for (const query of [{ limit: 0 }, { limit: 21 }, { cursor: '' }, { pin: 'PRIVATE' }]) expect((await client.cancelledBillDraftPrices(subject(), query)).kind).toBe('unavailable')
  expect((await client.cancelledBillDraftPrices({ ...subject(), branchId: 'OTHER' })).kind).toBe('unavailable'); expect(calls).toHaveLength(1)
})
it('displays original actors and draft reference without inferring a submitted order or capability', async () => {
  const { client } = harness(); render(<CancelledBillDraftPrices read={client.cancelledBillDraftPrices} subject={subject()} />)
  await screen.findByText(/ราคาที่อนุมัติ 0/); expect(screen.getByText(/ผู้อนุมัติ APPROVER/)).toBeTruthy(); expect(screen.getByText(/รายการตะกร้าเดิม/)).toBeTruthy()
  expect(screen.queryByRole('textbox')).toBeNull(); expect(screen.queryByRole('button', { name: /ยืนยัน|คืนเงิน|เปลี่ยนราคา/ })).toBeNull()
})
it.each(['503', 'foreign'])('rejects %s source, then permits explicit refresh', async mode => {
  const { client, state } = harness(); state.mode = mode; render(<CancelledBillDraftPrices read={client.cancelledBillDraftPrices} subject={subject()} />)
  await screen.findByRole('alert'); expect(screen.queryByText('เหตุผลเดิม: Recorded draft reason')).toBeNull(); state.mode = 'ok'
  fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติอนุมัติราคาใหม่' })); await screen.findByText('เหตุผลเดิม: Recorded draft reason')
})
it.each(['duplicate', 'empty'])('retains prior bounded evidence and blocks continuation after %s pages', async mode => {
  const { client, state } = harness(); state.pages = true; state.mode = mode
  render(<CancelledBillDraftPrices read={client.cancelledBillDraftPrices} subject={subject()} />)
  await waitFor(() => expect(document.querySelectorAll('.cancelled-draft-prices-list > li')).toHaveLength(10))
  fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติอนุมัติราคาเพิ่มเติม' })); await screen.findByRole('alert')
  expect(document.querySelectorAll('.cancelled-draft-prices-list > li')).toHaveLength(10); expect(screen.getByRole('button', { name: 'อ่านประวัติอนุมัติราคาเพิ่มเติม' }).hasAttribute('disabled')).toBe(true)
})
it('ignores late results from a replaced read owner', async () => {
  let release!: (value: Awaited<ReturnType<ReturnType<typeof createOrderingClient>['cancelledBillDraftPrices']>>) => void
  const old = vi.fn(() => new Promise<Awaited<ReturnType<ReturnType<typeof createOrderingClient>['cancelledBillDraftPrices']>>>(resolve => { release = resolve }))
  const { client } = harness(), s = subject(); const view = render(<CancelledBillDraftPrices read={old} subject={s} />)
  view.rerender(<CancelledBillDraftPrices read={client.cancelledBillDraftPrices} subject={s} />); await screen.findByText('เหตุผลเดิม: Recorded draft reason')
  await act(async () => release({ kind: 'ok', value: parseCancelledBillDraftPrices({ ...page(), items: [{ ...item(), reason: 'STALE' }] }, s) }))
  expect(screen.queryByText('เหตุผลเดิม: STALE')).toBeNull()
})
it('shows valid empty evidence without synthesizing draft prices from captured lines', async () => {
  const read = vi.fn(async () => ({ kind: 'ok' as const, value: parseCancelledBillDraftPrices({ ...page(), items: [] }, subject()) }))
  render(<CancelledBillDraftPrices read={read} subject={subject()} />); await screen.findByText('ไม่พบหลักฐานอนุมัติราคาก่อนส่งในข้อมูลสาขาที่อ่านได้')
})

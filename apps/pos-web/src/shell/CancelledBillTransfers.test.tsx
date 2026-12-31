import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { createOrderingClient } from '../api/orderingClient.ts'
import { parseCancelledBillDetail } from '../api/cancelledBillHistoryContracts.ts'
import { parseCancelledBillTransfers } from '../api/cancelledBillTransferContracts.ts'
import { CancelledBillTransfers } from './CancelledBillTransfers.tsx'
const identity = { serviceOrigin: 'https://branch.test', branchId: 'B', deviceId: 'D', employeeId: 'VIEWER', deviceCredential: 'v1.device', employeeSessionToken: 'v1.session' }
const id = '11111111-2222-4333-8444-555555555555', scope = { ...identity }
const baseSubject = () => parseCancelledBillDetail({ schemaVersion: 1, branchId: 'B', observedAt: '2026-12-07T02:00:00Z', receipt: { schemaVersion: 1, branchId: 'B', deviceId: 'OLD-D', requesterEmployeeId: 'OLD-E', initiatorEmployeeId: 'OLD-E', approverEmployeeId: 'APPROVER', command: { schemaVersion: 1, commandRequestId: id, tableSessionId: 'S', expectedVersion: 1, reason: null }, tableId: 'A01', previousStatus: 'Ordering', status: 'Cancelled', historicalLineCount: 1, previousAmountDue: 0, tableVersion: 2, committedAt: '2026-12-07T01:00:00Z' }, lines: [{ orderLineId: 'LINE', sellableItemId: 'ITEM', displayName: 'Recorded', originalQuantity: 3, activeQuantity: 0, status: 'Cancelled', unitPrice: 20, masterUnitPrice: 100, fulfillmentType: 'DineIn', comment: null }] }, scope, id)
const subject = () => { const v = baseSubject(); return parseCancelledBillDetail({ ...v, lines: v.lines.map(line => ({ ...line, originalQuantity: 30 })), receipt: { ...v.receipt, command: { ...v.receipt.command, expectedVersion: 9 }, tableVersion: 10 } }, scope, id) }
const transferId = (n = 1) => '10000000-0000-4000-8000-' + String(n).padStart(12, '0')
const line = () => ({ sourceOrderLineId: 'LINE', destinationOrderLineId: 'DEST', displayName: '<script>Original</script>', availableQuantity: 30, movedQuantity: 1, remainingQuantity: 29, notifyQuantity: 1, fulfillmentType: 'DineIn', comment: 'Original note', options: [{ optionId: 'OPT', displayName: 'Original option', quantityPerItem: 2 }] })
const item = (n = 1) => ({ transferRequestId: transferId(n), direction: 'Outgoing', employeeId: 'OLD-E', deviceId: 'OLD-D', sourceSessionId: 'S', destinationSessionId: 'OTHER', sourceTableId: 'A01', destinationTableId: 'A02', sourceVersion: 2, destinationVersion: 2, committedAt: '2026-12-07T01:00:00Z', reason: 'Recorded transfer reason', lines: [line()] })
const page = () => ({ schemaVersion: 1, branchId: 'B', asOf: '2026-12-07T02:00:00Z', commandRequestId: id, tableSessionId: 'S', items: [item()], nextCursor: null as string | null })
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } })
function harness() {
  const calls: { url: URL; init: RequestInit }[] = [], state = { mode: 'ok', pages: false }
  const client = createOrderingClient(identity, { fetch: async (input, init) => {
    const url = new URL(String(input)); calls.push({ url, init: init! }); if (state.mode === '503') return json({}, 503)
    const v = page(); if (state.mode === 'foreign') v.branchId = 'OTHER'
    if (state.pages) { v.items = url.searchParams.has('cursor') ? [item(state.mode === 'duplicate' ? 1 : 11)] : Array.from({ length: 10 }, (_, i) => item(i + 1)); v.nextCursor = url.searchParams.has('cursor') ? null : 'NEXT' }
    if (state.mode === 'empty' && url.searchParams.has('cursor')) v.items = []
    return json(v)
  } }); return { client, calls, state }
}
it('strictly binds direction, subject and captured lines and freezes detached original options', () => {
  const raw = page(), v = parseCancelledBillTransfers(raw, subject(), {}); raw.items[0].lines[0].options[0].displayName = 'CHANGED'; expect(v.items[0].lines[0].options[0].displayName).toBe('Original option'); expect(Object.isFrozen(v.items[0].lines[0].options)).toBe(true)
  for (const change of [{ branchId: 'OTHER' }, { commandRequestId: 'OTHER' }, { tableSessionId: 'OTHER' }, { previewToken: 'PRIVATE' }, { items: [item(), item()] }, { nextCursor: 'NEXT' }, { items: [{ ...item(), direction: 'Incoming' }] }, { items: [{ ...item(), sourceVersion: 10 }] }, { items: [{ ...item(), previewToken: 'PRIVATE' }] }]) expect(() => parseCancelledBillTransfers({ ...page(), ...change }, subject(), {})).toThrow()
})
it('validates conserved counts, original line membership and exact option fields without monetary capability', () => {
  for (const bad of [{ ...line(), sourceOrderLineId: 'FOREIGN' }, { ...line(), availableQuantity: 31, remainingQuantity: 30 }, { ...line(), remainingQuantity: 0 }, { ...line(), notifyQuantity: 2 }, { ...line(), unitPrice: 10 }, { ...line(), options: [{ ...line().options[0], previewToken: 'PRIVATE' }] }]) expect(() => parseCancelledBillTransfers({ ...page(), items: [{ ...item(), lines: [bad] }] }, subject(), {})).toThrow()
})
it('binds incoming movement to captured destination quantity rather than source line or current table', () => {
  const incoming = { ...item(), direction: 'Incoming', sourceSessionId: 'OTHER', destinationSessionId: 'S', lines: [{ ...line(), sourceOrderLineId: 'SOURCE', destinationOrderLineId: 'LINE', movedQuantity: 30, remainingQuantity: 0 }] }
  expect(parseCancelledBillTransfers({ ...page(), items: [incoming] }, subject(), {}).items[0].direction).toBe('Incoming')
  expect(() => parseCancelledBillTransfers({ ...page(), items: [{ ...incoming, lines: [{ ...incoming.lines[0], movedQuantity: 29, remainingQuantity: 1 }] }] }, subject(), {})).toThrow()
})
it('uses only bounded pin-free GET transport and rejects caller scope/query before network access', async () => {
  const { client, calls } = harness(); expect((await client.cancelledBillTransfers(subject())).kind).toBe('ok'); expect(calls[0].url.pathname).toContain('/' + id + '/transfers'); expect(calls[0].url.searchParams.get('limit')).toBe('10'); expect(calls[0].init.method).toBe('GET'); expect(calls[0].init.body).toBeUndefined()
  for (const q of [{ limit: 21 }, { cursor: '' }, { pin: 'PRIVATE' }]) expect((await client.cancelledBillTransfers(subject(), q)).kind).toBe('unavailable')
  expect((await client.cancelledBillTransfers({ ...subject(), branchId: 'OTHER' })).kind).toBe('unavailable'); expect(calls).toHaveLength(1)
})
it('shows original actors, line options and escaped notes without PIN or transfer controls', async () => {
  const { client } = harness(), { container } = render(<CancelledBillTransfers read={client.cancelledBillTransfers} subject={subject()} />); await screen.findByText('เหตุผลเดิม: Recorded transfer reason'); expect(screen.getByText('Original option ×2 ต่อหน่วย')).toBeTruthy(); expect(screen.getByText('หมายเหตุเดิม: Original note')).toBeTruthy(); expect(container.querySelector('script')).toBeNull(); expect(container.querySelector('input[type=password]')).toBeNull(); expect(screen.queryByRole('button', { name: /^(ยืนยัน|ย้าย|พิมพ์|คืนเงิน)/ })).toBeNull()
})
it.each(['503', 'foreign'])('fails closed for %s and refreshes explicitly', async mode => {
  const { client, state } = harness(); state.mode = mode; render(<CancelledBillTransfers read={client.cancelledBillTransfers} subject={subject()} />); expect((await screen.findByRole('alert')).textContent).toContain('ยังอ่านหลักฐานการย้าย'); state.mode = 'ok'; fireEvent.click(screen.getByRole('button', { name: 'อ่านหลักฐานการย้ายใหม่' })); await screen.findByText('เหตุผลเดิม: Recorded transfer reason')
})
it.each(['duplicate', 'empty'])('rejects %s continuation and preserves prior movement rows until refresh', async mode => {
  const { client, state } = harness(); state.pages = true; const { container } = render(<CancelledBillTransfers read={client.cancelledBillTransfers} subject={subject()} />); await screen.findByRole('button', { name: 'อ่านหลักฐานการย้ายเพิ่มเติม' }); state.mode = mode; fireEvent.click(screen.getByRole('button', { name: 'อ่านหลักฐานการย้ายเพิ่มเติม' })); await screen.findByRole('alert'); expect(container.querySelectorAll('.cancelled-transfers-list > li')).toHaveLength(10); state.mode = 'ok'; fireEvent.click(screen.getByRole('button', { name: 'อ่านหลักฐานการย้ายใหม่' })); await screen.findByRole('button', { name: 'อ่านหลักฐานการย้ายเพิ่มเติม' }); fireEvent.click(screen.getByRole('button', { name: 'อ่านหลักฐานการย้ายเพิ่มเติม' })); await waitFor(() => expect(container.querySelectorAll('.cancelled-transfers-list > li')).toHaveLength(11))
})
it('does not substitute a late old owner read for current evidence', async () => {
  const { client } = harness(); let release!: () => void; const hold = new Promise<void>(resolve => { release = resolve }), selected = subject(); const read = vi.fn(async () => { await hold; return { kind: 'ok' as const, value: parseCancelledBillTransfers({ ...page(), items: [{ ...item(), reason: 'OLD' }] }, selected, {}) } })
  const view = render(<CancelledBillTransfers read={read} subject={selected} />); view.rerender(<CancelledBillTransfers read={client.cancelledBillTransfers} subject={selected} />); await screen.findByText('เหตุผลเดิม: Recorded transfer reason'); await act(async () => { release(); await hold }); expect(screen.queryByText('เหตุผลเดิม: OLD')).toBeNull()
})
it('ignores an aborted first traversal after explicit refresh', async () => {
  const { client } = harness(); let release!: () => void; const hold = new Promise<void>(resolve => { release = resolve }), selected = subject(); let first = true
  const read = vi.fn(async (...args: Parameters<typeof client.cancelledBillTransfers>) => { if (first) { first = false; await hold; return { kind: 'ok' as const, value: parseCancelledBillTransfers({ ...page(), items: [{ ...item(), reason: 'OLD' }] }, selected, {}) } }; return client.cancelledBillTransfers(...args) })
  render(<CancelledBillTransfers read={read} subject={selected} />); await waitFor(() => expect(read).toHaveBeenCalledOnce()); fireEvent.click(screen.getByRole('button', { name: 'อ่านหลักฐานการย้ายใหม่' })); await screen.findByText('เหตุผลเดิม: Recorded transfer reason'); await act(async () => { release(); await hold }); expect(screen.queryByText('เหตุผลเดิม: OLD')).toBeNull()
})

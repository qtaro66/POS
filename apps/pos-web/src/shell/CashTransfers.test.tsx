import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { createOrderingClient } from '../api/orderingClient.ts'
import { cashItemizedDetail } from '../api/cashHistoryTestFixtures.ts'
import { parseCashTransfers } from '../api/cashTransferContracts.ts'
import { CashTransfers } from './CashTransfers.tsx'
const identity = { serviceOrigin: 'https://branch.test', branchId: 'branch', deviceId: 'D', employeeId: 'VIEWER', deviceCredential: 'v1.device', employeeSessionToken: 'v1.session' }
const id = 'CASH-1'
const subject = cashItemizedDetail
const transferId = (n = 1) => '10000000-0000-4000-8000-' + String(n).padStart(12, '0')
const line = () => ({ sourceOrderLineId: 'LINE', destinationOrderLineId: 'DEST', displayName: '<script>Original</script>', availableQuantity: 30, movedQuantity: 1, remainingQuantity: 29, notifyQuantity: 1, fulfillmentType: 'DineIn', comment: 'Original note', options: [{ optionId: 'OPT', displayName: 'Original option', quantityPerItem: 2 }] })
const item = (n = 1) => ({ transferRequestId: transferId(n), direction: 'Outgoing', employeeId: 'OLD-E', deviceId: 'OLD-D', sourceSessionId: 'SESSION-1', destinationSessionId: 'OTHER', sourceTableId: 'A01', destinationTableId: 'A02', sourceVersion: 2, destinationVersion: 2, committedAt: '2026-12-07T01:00:00Z', reason: 'Recorded transfer reason', lines: [line()] })
const page = () => ({ schemaVersion: 1, branchId: 'branch', asOf: '2026-12-07T02:00:00Z', requestId: id, tableSessionId: 'SESSION-1', paymentRequestId: 'PREPARE-1', paymentPendingVersion: 10, items: [item()], nextCursor: null as string | null })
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
it('strictly binds direction, captured cash subject and payment and freezes detached original options', () => {
  const raw = page(), v = parseCashTransfers(raw, subject(), {}); raw.items[0].lines[0].options[0].displayName = 'CHANGED'; expect(v.items[0].lines[0].options[0].displayName).toBe('Original option'); expect(Object.isFrozen(v.items[0].lines[0].options)).toBe(true)
  for (const change of [{ branchId: 'OTHER' }, { requestId: 'OTHER' }, { paymentRequestId: 'OTHER' }, { tableSessionId: 'OTHER' }, { previewToken: 'PRIVATE' }, { items: [item(), item()] }, { nextCursor: 'NEXT' }, { items: [{ ...item(), direction: 'Incoming' }] }, { items: [{ ...item(), sourceVersion: 10 }] }, { items: [{ ...item(), previewToken: 'PRIVATE' }] }]) expect(() => parseCashTransfers({ ...page(), ...change }, subject(), {})).toThrow()
})
it('validates conserved counts, immutable original lines and exact option fields without monetary capability', () => {
  for (const bad of [{ ...line(), remainingQuantity: 0 }, { ...line(), notifyQuantity: 2 }, { ...line(), unitPrice: 10 }, { ...line(), options: [{ ...line().options[0], previewToken: 'PRIVATE' }] }]) expect(() => parseCashTransfers({ ...page(), items: [{ ...item(), lines: [bad] }] }, subject(), {})).toThrow()
})
it('binds incoming movement to original session and its own version ceiling', () => {
  const incoming = { ...item(), sourceVersion: 999, direction: 'Incoming', sourceSessionId: 'OTHER', destinationSessionId: 'SESSION-1', lines: [{ ...line(), sourceOrderLineId: 'SOURCE', destinationOrderLineId: 'LINE', movedQuantity: 30, remainingQuantity: 0 }] }
  expect(parseCashTransfers({ ...page(), items: [incoming] }, subject(), {}).items[0].direction).toBe('Incoming')
  expect(() => parseCashTransfers({ ...page(), items: [{ ...incoming, destinationVersion: 10 }] }, subject(), {})).toThrow()
})
it('uses only bounded pin-free GET transport and rejects caller scope/query before network access', async () => {
  const { client, calls } = harness(); expect((await client.cashTransfers(subject())).kind).toBe('ok'); expect(calls[0].url.pathname).toContain('/' + id + '/transfers'); expect(calls[0].url.searchParams.get('limit')).toBe('10'); expect(calls[0].init.method).toBe('GET'); expect(calls[0].init.body).toBeUndefined()
  for (const q of [{ limit: 21 }, { cursor: '' }, { pin: 'PRIVATE' }]) expect((await client.cashTransfers(subject(), q)).kind).toBe('unavailable')
  expect((await client.cashTransfers({ ...subject(), branchId: 'OTHER' })).kind).toBe('unavailable'); expect(calls).toHaveLength(1)
})
it('shows original actors, line options and escaped notes without PIN or transfer controls', async () => {
  const { client } = harness(), { container } = render(<CashTransfers read={client.cashTransfers} subject={subject()} />); await screen.findByText('เหตุผลเดิม: Recorded transfer reason'); expect(screen.getByText('Original option ×2 ต่อหน่วย')).toBeTruthy(); expect(screen.getByText('หมายเหตุเดิม: Original note')).toBeTruthy(); expect(container.querySelector('script')).toBeNull(); expect(container.querySelector('input[type=password]')).toBeNull(); expect(screen.queryByRole('button', { name: /^(ยืนยัน|ย้าย|พิมพ์|คืนเงิน)/ })).toBeNull()
})
it.each(['503', 'foreign'])('fails closed for %s and refreshes explicitly', async mode => {
  const { client, state } = harness(); state.mode = mode; render(<CashTransfers read={client.cashTransfers} subject={subject()} />); expect((await screen.findByRole('alert')).textContent).toContain('ยังอ่านหลักฐานการย้าย'); state.mode = 'ok'; fireEvent.click(screen.getByRole('button', { name: 'อ่านหลักฐานการย้ายใหม่' })); await screen.findByText('เหตุผลเดิม: Recorded transfer reason')
})
it.each(['duplicate', 'empty'])('rejects %s continuation and preserves prior movement rows until refresh', async mode => {
  const { client, state } = harness(); state.pages = true; const { container } = render(<CashTransfers read={client.cashTransfers} subject={subject()} />); await screen.findByRole('button', { name: 'อ่านหลักฐานการย้ายเพิ่มเติม' }); state.mode = mode; fireEvent.click(screen.getByRole('button', { name: 'อ่านหลักฐานการย้ายเพิ่มเติม' })); await screen.findByRole('alert'); expect(container.querySelectorAll('.cancelled-transfers-list > li')).toHaveLength(10); state.mode = 'ok'; fireEvent.click(screen.getByRole('button', { name: 'อ่านหลักฐานการย้ายใหม่' })); await screen.findByRole('button', { name: 'อ่านหลักฐานการย้ายเพิ่มเติม' }); fireEvent.click(screen.getByRole('button', { name: 'อ่านหลักฐานการย้ายเพิ่มเติม' })); await waitFor(() => expect(container.querySelectorAll('.cancelled-transfers-list > li')).toHaveLength(11))
})
it('does not substitute a late old owner read for current evidence', async () => {
  const { client } = harness(); let release!: () => void; const hold = new Promise<void>(resolve => { release = resolve }), selected = subject(); const read = vi.fn(async () => { await hold; return { kind: 'ok' as const, value: parseCashTransfers({ ...page(), items: [{ ...item(), reason: 'OLD' }] }, selected, {}) } })
  const view = render(<CashTransfers read={read} subject={selected} />); view.rerender(<CashTransfers read={client.cashTransfers} subject={selected} />); await screen.findByText('เหตุผลเดิม: Recorded transfer reason'); await act(async () => { release(); await hold }); expect(screen.queryByText('เหตุผลเดิม: OLD')).toBeNull()
})
it('ignores an aborted first traversal after explicit refresh', async () => {
  const { client } = harness(); let release!: () => void; const hold = new Promise<void>(resolve => { release = resolve }), selected = subject(); let first = true
  const read = vi.fn(async (...args: Parameters<typeof client.cashTransfers>) => { if (first) { first = false; await hold; return { kind: 'ok' as const, value: parseCashTransfers({ ...page(), items: [{ ...item(), reason: 'OLD' }] }, selected, {}) } }; return client.cashTransfers(...args) })
  render(<CashTransfers read={read} subject={selected} />); await waitFor(() => expect(read).toHaveBeenCalledOnce()); fireEvent.click(screen.getByRole('button', { name: 'อ่านหลักฐานการย้ายใหม่' })); await screen.findByText('เหตุผลเดิม: Recorded transfer reason'); await act(async () => { release(); await hold }); expect(screen.queryByText('เหตุผลเดิม: OLD')).toBeNull()
})

it('distinguishes a valid empty source from unavailable evidence', async () => {
  const read = vi.fn(async () => ({ kind: 'ok' as const, value: parseCashTransfers({ ...page(), items: [] }, subject(), {}) })); render(<CashTransfers read={read} subject={subject()} />)
  await screen.findByText('ไม่พบหลักฐานการย้ายที่เกี่ยวข้องในข้อมูลสาขาที่อ่านได้'); expect(screen.queryByRole('alert')).toBeNull(); expect(screen.queryByRole('button', { name: 'อ่านหลักฐานการย้ายเพิ่มเติม' })).toBeNull()
})
it('rejects a changed payment version on continuation and preserves earlier facts', async () => {
  const read = vi.fn().mockResolvedValueOnce({ kind: 'ok', value: { ...page(), items: Array.from({ length: 10 }, (_, i) => item(i + 1)), nextCursor: 'NEXT' } }).mockResolvedValueOnce({ kind: 'ok', value: { ...page(), paymentPendingVersion: 11, items: [item(11)] } })
  const { container } = render(<CashTransfers read={read} subject={subject()} />); fireEvent.click(await screen.findByRole('button', { name: 'อ่านหลักฐานการย้ายเพิ่มเติม' })); await screen.findByRole('alert'); expect(container.querySelectorAll('.cancelled-transfers-list > li')).toHaveLength(10)
})

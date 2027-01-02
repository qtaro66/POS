import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { createOrderingClient } from '../api/orderingClient.ts'
import { parseCancelledBillDetail } from '../api/cancelledBillHistoryContracts.ts'
import { parseCancelledBillOrderPage, parseCancelledBillOrderDetail } from '../api/cancelledBillOrderContracts.ts'
import { CancelledBillOrders } from './CancelledBillOrders.tsx'
const identity = { serviceOrigin: 'https://branch.test', branchId: 'B', deviceId: 'D', employeeId: 'VIEWER', deviceCredential: 'v1.device', employeeSessionToken: 'v1.session' }
const id = '11111111-2222-4333-8444-555555555555', scope = { ...identity }
const subject = () => parseCancelledBillDetail({ schemaVersion: 1, branchId: 'B', observedAt: '2026-12-07T02:00:00Z', receipt: { schemaVersion: 1, branchId: 'B', deviceId: 'OLD-D', requesterEmployeeId: 'OLD-E', initiatorEmployeeId: 'OLD-E', approverEmployeeId: 'APPROVER', command: { schemaVersion: 1, commandRequestId: id, tableSessionId: 'S', expectedVersion: 1, reason: null }, tableId: 'A01', previousStatus: 'Ordering', status: 'Cancelled', historicalLineCount: 1, previousAmountDue: 0, tableVersion: 2, committedAt: '2026-12-07T01:00:00Z' }, lines: [{ orderLineId: 'LINE', sellableItemId: 'ITEM', displayName: 'Recorded', originalQuantity: 3, activeQuantity: 0, status: 'Cancelled', unitPrice: 20, masterUnitPrice: 100, fulfillmentType: 'DineIn', comment: null }] }, scope, id)
const item = (n = 1) => ({ snapshotId: 'SNAP:' + n, orderBatchId: 'BATCH-' + n, submittedRequestId: 'SUBMIT-' + n, tableSessionId: 'S', tableId: 'OLD-TABLE', productionStationId: 'KITCHEN', submittedAt: '2026-12-07T00:00:00Z', lineCount: 1, orderLineIds: ['LINE'] })
const page = () => ({ schemaVersion: 1, branchId: 'B', asOf: '2026-12-07T02:00:00Z', commandRequestId: id, tableSessionId: 'S', items: [item()], nextCursor: null as string | null })
const detail = (n = 1) => ({ ...page(), items: undefined, nextCursor: undefined, snapshot: item(n), lines: [{ orderLineId: 'LINE', lineSequence: 1, displayName: '<script>Original</script>', quantity: 3, fulfillmentType: 'Takeaway', comment: 'Original note', options: [{ optionGroupId: 'GROUP', displayName: 'Original option', quantityPerItem: 2 }] }] })
function savedDetail(n = 1) { const { items: _items, nextCursor: _next, ...value } = detail(n); void _items; void _next; return value }
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
function harness() {
  const calls: { url: URL; init: RequestInit }[] = [], state = { mode: 'ok', pages: false }
  const client = createOrderingClient(identity, { fetch: async (input, init) => {
    const url = new URL(String(input)); calls.push({ url, init: init! }); if (state.mode === '503') return json({}, 503)
    if (url.pathname.endsWith('/print-evidence')) { const { items: _items, nextCursor: _cursor, ...value } = page(); void _items; void _cursor; return json({ ...value, snapshotId: decodeURIComponent(url.pathname.split('/').at(-2)!), job: null }) }
    if (!url.pathname.endsWith('/production-orders')) return state.mode === 'badDetail' ? json({ ...savedDetail(), tableSessionId: 'OTHER' }) : json(savedDetail(Number(decodeURIComponent(url.pathname).split(':').at(-1))))
    const value = page(); if (state.mode === 'foreign') value.branchId = 'OTHER'
    if (state.pages) { value.items = url.searchParams.has('cursor') ? [item(state.mode === 'duplicate' ? 1 : 21)] : Array.from({ length: 20 }, (_, n) => item(n + 1)); value.nextCursor = url.searchParams.has('cursor') ? null : 'NEXT' }
    return json(value)
  } }); return { client, state, calls }
}
it('validates exact detached frozen order envelopes and captured-line membership', () => {
  const raw = page(), value = parseCancelledBillOrderPage(raw, subject(), {}); raw.items[0].tableId = 'CHANGED'; expect(value.items[0].tableId).toBe('OLD-TABLE'); expect(Object.isFrozen(value.items[0].orderLineIds)).toBe(true)
  for (const change of [{ branchId: 'OTHER' }, { commandRequestId: 'OTHER' }, { tableSessionId: 'OTHER' }, { pin: 'PRIVATE' }, { asOf: 'bad' }, { items: [item(), item()] }, { items: [{ ...item(), pin: 'PRIVATE' }] }, { items: [{ ...item(), orderLineIds: ['FOREIGN'] }] }, { nextCursor: 'NEXT' }]) expect(() => parseCancelledBillOrderPage({ ...page(), ...change }, subject(), {})).toThrow()
})
it('retains immutable original options and rejects quantities, foreign lines, extra private fields and changed snapshot IDs', () => {
  const raw = savedDetail(), parsed = parseCancelledBillOrderDetail(raw, subject(), 'SNAP:1'); raw.lines[0].options[0].displayName = 'CHANGED'; expect(parsed.lines[0].options[0].displayName).toBe('Original option'); expect(Object.isFrozen(parsed.lines[0].options[0])).toBe(true)
  for (const change of [{ snapshot: { ...item(), snapshotId: 'OTHER' } }, { lines: [{ ...savedDetail().lines[0], quantity: 4 }] }, { lines: [{ ...savedDetail().lines[0], pin: 'PRIVATE' }] }, { lines: [{ ...savedDetail().lines[0], options: [{ ...savedDetail().lines[0].options[0], pin: 'PRIVATE' }] }] }]) expect(() => parseCancelledBillOrderDetail({ ...savedDetail(), ...change }, subject(), 'SNAP:1')).toThrow()
})
it('uses encoded GET-only routes and rejects invalid query or subject before network access', async () => {
  const { client, calls } = harness(); expect((await client.cancelledBillOrders(subject())).kind).toBe('ok'); expect((await client.cancelledBillOrderDetail(subject(), 'SNAP:1')).kind).toBe('ok'); expect(calls[1].url.pathname).toContain('SNAP%3A1'); expect(calls.every(c => c.init.method === 'GET' && c.init.body === undefined && !c.url.searchParams.has('pin'))).toBe(true)
  for (const query of [{ limit: 0 }, { limit: 51 }, { cursor: '' }, { pin: 'PRIVATE' }]) expect((await client.cancelledBillOrders(subject(), query)).kind).toBe('unavailable')
  expect((await client.cancelledBillOrders({ ...subject(), branchId: 'OTHER' })).kind).toBe('unavailable'); expect(calls).toHaveLength(2)
})
it('shows original snapshot options and escaped notes with no mutation or PIN controls', async () => {
  const { client } = harness(); const { container } = render(<CancelledBillOrders port={client} subject={subject()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'ดูออร์เดอร์เดิม KITCHEN · BATCH-1' })); await screen.findByText('<script>Original</script>'); expect(screen.getByText('Original option ×2 ต่อหน่วย')).toBeTruthy(); expect(screen.getByText('หมายเหตุเดิม: Original note')).toBeTruthy(); expect(container.querySelector('script')).toBeNull(); expect(container.querySelector('input[type=password]')).toBeNull(); expect(screen.queryByRole('button', { name: /^(พิมพ์|ยกเลิกบิล|คืนเงิน)/ })).toBeNull()
})
it.each(['503', 'foreign'])('fails closed for %s and refreshes without paid-amount claims', async mode => {
  const { client, state } = harness(); state.mode = mode; render(<CancelledBillOrders port={client} subject={subject()} />); expect((await screen.findByRole('alert')).textContent).toContain('ยังอ่านออร์เดอร์ของบิลยกเลิกไม่ได้'); expect(screen.queryByText(/ยอดชำระที่บันทึก/)).toBeNull(); state.mode = 'ok'; fireEvent.click(screen.getByRole('button', { name: 'อ่านออร์เดอร์เดิมใหม่' })); await screen.findByRole('button', { name: 'ดูออร์เดอร์เดิม KITCHEN · BATCH-1' })
})
it('appends anchored pages and preserves first page on a duplicate continuation', async () => {
  const { client, state } = harness(); state.pages = true; const { container } = render(<CancelledBillOrders port={client} subject={subject()} />); await screen.findByRole('button', { name: 'อ่านออร์เดอร์เพิ่มเติม' }); state.mode = 'duplicate'; fireEvent.click(screen.getByRole('button', { name: 'อ่านออร์เดอร์เพิ่มเติม' })); await screen.findByRole('alert'); expect(container.querySelectorAll('.cancelled-bill-orders-list > li')).toHaveLength(20); expect((screen.getByRole('button', { name: 'อ่านออร์เดอร์เพิ่มเติม' }) as HTMLButtonElement).disabled).toBe(true); state.mode = 'ok'; fireEvent.click(screen.getByRole('button', { name: 'อ่านออร์เดอร์เดิมใหม่' })); await waitFor(() => expect(screen.queryByRole('alert')).toBeNull()); fireEvent.click(screen.getByRole('button', { name: 'อ่านออร์เดอร์เพิ่มเติม' })); await waitFor(() => expect(container.querySelectorAll('.cancelled-bill-orders-list > li')).toHaveLength(21))
})
it('rejects changed detail while retaining the selected list', async () => {
  const { client, state } = harness(); state.mode = 'badDetail'; render(<CancelledBillOrders port={client} subject={subject()} />); fireEvent.click(await screen.findByRole('button', { name: 'ดูออร์เดอร์เดิม KITCHEN · BATCH-1' })); expect((await screen.findByRole('alert')).textContent).toContain('ยังอ่านรายละเอียดออร์เดอร์นี้ไม่ได้'); expect(screen.queryByText('Original option ×2 ต่อหน่วย')).toBeNull()
})
it('ignores a late detail after selecting a different snapshot', async () => {
  const { client, state } = harness(); state.pages = true; let release!: () => void; const pending = new Promise<void>(resolve => { release = resolve }), read = vi.fn(async (_s: ReturnType<typeof subject>, snapshotId: string) => { if (snapshotId === 'SNAP:1') await pending; return { kind: 'ok' as const, value: parseCancelledBillOrderDetail(savedDetail(Number(snapshotId.split(':').at(-1))), subject(), snapshotId) } }); const port = { ...client, cancelledBillOrderDetail: read }
  render(<CancelledBillOrders port={port} subject={subject()} />); fireEvent.click(await screen.findByRole('button', { name: 'ดูออร์เดอร์เดิม KITCHEN · BATCH-1' })); fireEvent.click(screen.getByRole('button', { name: 'ดูออร์เดอร์เดิม KITCHEN · BATCH-2' })); const panel = await screen.findByRole('region', { name: 'รายละเอียดออร์เดอร์บิลยกเลิก' }); await within(panel).findByText(/ชุด BATCH-2/); await act(async () => { release(); await pending }); expect(within(panel).queryByText(/ชุด BATCH-1 ·/)).toBeNull()
})
it('hides old-owner results and discards an aborted list read when transport changes', async () => {
  const { client } = harness(); let release!: () => void; const pending = new Promise<void>(resolve => { release = resolve }), delayed = { ...client, cancelledBillOrders: vi.fn(async () => { await pending; return { kind: 'ok' as const, value: parseCancelledBillOrderPage(page(), subject(), {}) } }) }; const selected = subject(); const view = render(<CancelledBillOrders port={delayed} subject={selected} />); view.rerender(<CancelledBillOrders port={client} subject={selected} />); await screen.findByRole('button', { name: 'ดูออร์เดอร์เดิม KITCHEN · BATCH-1' }); await act(async () => { release(); await pending }); expect(client).toBeTruthy(); expect(screen.queryByRole('alert')).toBeNull()
})

const rowButton = (n: number) => screen.getByRole('button', { name: 'ดูออร์เดอร์เดิม KITCHEN · BATCH-' + n })
const action = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement

it('moves across two loaded pages of cancelled orders, retaining the draft and avoiding new list reads', async () => {
  const { client, state, calls } = harness()
  state.pages = true
  render(<CancelledBillOrders port={client} subject={subject()} />)
  const more = await screen.findByRole('button', { name: 'อ่านออร์เดอร์เพิ่มเติม' })
  fireEvent.change(screen.getByLabelText('ชุดออร์เดอร์เดิมของบิลยกเลิก'), { target: { value: 'DRAFT' } })
  fireEvent.click(rowButton(20))
  await screen.findByText(/ชุด BATCH-20 ·/)
  expect(action('ออร์เดอร์ถัดไป').disabled).toBe(true)
  more.focus()
  fireEvent.click(more)
  await screen.findByText('ออร์เดอร์ที่ 20 จาก 21 ที่โหลดแล้ว')
  expect(document.activeElement).toBe(rowButton(21))
  expect(rowButton(20).getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(action('ออร์เดอร์ถัดไป'))
  await screen.findByText(/ชุด BATCH-21 ·/)
  expect(document.activeElement).toBe(screen.getByText('ข้อมูลออร์เดอร์ตอนส่ง'))
  fireEvent.click(action('ออร์เดอร์ก่อนหน้า'))
  await screen.findByText(/ชุด BATCH-20 ·/)
  fireEvent.click(action('ปิดรายละเอียดออร์เดอร์'))
  expect(document.activeElement).toBe(rowButton(20))
  expect(rowButton(20).getAttribute('aria-pressed')).toBe('false')
  expect(screen.getByDisplayValue('DRAFT')).toBeTruthy()
  expect(calls.filter(c => c.url.pathname.endsWith('/production-orders'))).toHaveLength(2)
  expect(calls.every(c => c.init.method === 'GET')).toBe(true)
})

it('retires an interrupted order on close and ignores the late reply', async () => {
  const { client } = harness()
  let release!: () => void
  const waiting = new Promise<void>(resolve => { release = resolve })
  const load = vi.fn(async (_subject: ReturnType<typeof subject>, _id: string, _signal?: AbortSignal) => {
    await waiting
    return { kind: 'ok' as const, value: parseCancelledBillOrderDetail(savedDetail(), subject(), 'SNAP:1') }
  })
  const print = vi.fn()
  render(<CancelledBillOrders port={{ ...client, cancelledBillOrderDetail: load, cancelledBillPrintEvidence: print }} subject={subject()} />)
  const row = await screen.findByRole('button', { name: /ดูออร์เดอร์เดิม/ })
  fireEvent.click(row)
  expect(screen.queryByText('ออร์เดอร์ถัดไป')).toBeNull()
  fireEvent.click(action('ปิดรายละเอียดออร์เดอร์'))
  expect(load.mock.calls[0][2]?.aborted).toBe(true)
  await act(async () => { release(); await waiting })
  expect(document.activeElement).toBe(row)
  expect(screen.queryByText('ข้อมูลออร์เดอร์ตอนส่ง')).toBeNull()
  expect(print).not.toHaveBeenCalled()
})

it('retries the same failed original without applying draft filters', async () => {
  const { client, state, calls } = harness()
  render(<CancelledBillOrders port={client} subject={subject()} />)
  const row = await screen.findByRole('button', { name: /ดูออร์เดอร์เดิม/ })
  state.mode = 'badDetail'
  fireEvent.click(row)
  await screen.findByRole('alert')
  expect(screen.queryByText(/ชุด BATCH-1 ·/)).toBeNull()
  state.mode = 'ok'
  fireEvent.change(screen.getByLabelText('ชุดออร์เดอร์เดิมของบิลยกเลิก'), { target: { value: 'EDIT' } })
  fireEvent.click(action('อ่านรายละเอียดออร์เดอร์นี้ใหม่'))
  await screen.findByText(/ชุด BATCH-1 ·/)
  expect(document.activeElement).toBe(screen.getByText('ข้อมูลออร์เดอร์ตอนส่ง'))
  expect(screen.getByDisplayValue('EDIT')).toBeTruthy()
  expect(calls[1].url.href).toBe(calls[2].url.href)
  expect(calls.filter(c => c.url.pathname.endsWith('/production-orders'))).toHaveLength(1)
})

it('keeps the last valid order selected when a rejected page requires refresh', async () => {
  const { client, state } = harness()
  state.pages = true
  render(<CancelledBillOrders port={client} subject={subject()} />)
  const more = await screen.findByRole('button', { name: 'อ่านออร์เดอร์เพิ่มเติม' })
  fireEvent.click(rowButton(20))
  await screen.findByText(/ชุด BATCH-20 ·/)
  state.mode = 'duplicate'
  more.focus()
  fireEvent.click(more)
  await screen.findByRole('alert')
  expect(document.activeElement).toBe(screen.getByRole('alert'))
  expect(action('ออร์เดอร์ถัดไป').disabled).toBe(true)
  expect(screen.getByText('ออร์เดอร์ที่ 20 จาก 20 ที่โหลดแล้ว')).toBeTruthy()
  fireEvent.click(action('ปิดรายละเอียดออร์เดอร์'))
  expect(document.activeElement).toBe(rowButton(20))
})

it('does not reopen an old selection if a cancelled order reader returns', async () => {
  const { client } = harness()
  const original = subject()
  const view = render(<CancelledBillOrders port={client} subject={original} />)
  fireEvent.click(await screen.findByRole('button', { name: /ดูออร์เดอร์เดิม/ }))
  await screen.findByText(/ชุด BATCH-1 ·/)
  view.rerender(<CancelledBillOrders port={harness().client} subject={original} />)
  view.rerender(<CancelledBillOrders port={client} subject={original} />)
  expect((await screen.findByRole('button', { name: /ดูออร์เดอร์เดิม/ })).getAttribute('aria-pressed')).toBe('false')
  expect(screen.queryByText('ข้อมูลออร์เดอร์ตอนส่ง')).toBeNull()
})

it('keeps the full cancelled snapshot under an applied line filter and resets on clear', async () => {
  const source = subject()
  const bill = parseCancelledBillDetail({ ...source, receipt: { ...source.receipt, historicalLineCount: 2 },
    lines: [...source.lines, { ...source.lines[0], orderLineId: 'SECOND' }] }, scope, id)
  const snapshot = { ...item(), lineCount: 2, orderLineIds: ['LINE', 'SECOND'] }
  const original = savedDetail()
  const second = { ...original.lines[0], orderLineId: 'SECOND', lineSequence: 7, displayName: 'Another line' }
  const calls: URL[] = []
  const client = createOrderingClient(identity, { fetch: async input => {
    const url = new URL(String(input))
    calls.push(url)
    if (url.pathname.endsWith('/production-orders')) {
      const orderLineId = url.searchParams.get('orderLineId')
      return json({ ...page(), items: [snapshot], criteria: { orderLineId, orderBatchId: null, productionStationId: null, limit: 20 } })
    }
    return json({ ...original, snapshot, lines: [...original.lines, second] })
  } })
  render(<CancelledBillOrders port={{ cancelledBillOrders: client.cancelledBillOrders, cancelledBillOrderDetail: client.cancelledBillOrderDetail }} subject={bill} />)
  await screen.findByRole('button', { name: /ดูออร์เดอร์เดิม/ })
  const filter = screen.getByLabelText('รหัสรายการเดิมของบิลยกเลิก')
  fireEvent.change(filter, { target: { value: ' SECOND ' } })
  fireEvent.click(action('ค้นหาออร์เดอร์บิลยกเลิก'))
  fireEvent.click(await screen.findByRole('button', { name: /ดูออร์เดอร์เดิม/ }))
  await screen.findByText('ตรงกับรายการที่ 2 จาก 2 ในออร์เดอร์')
  expect(screen.getByText('<script>Original</script>')).toBeTruthy()
  fireEvent.change(filter, { target: { value: 'LINE' } })
  fireEvent.click(action('แสดงเฉพาะรายการที่ค้นหา'))
  expect(screen.queryByText('<script>Original</script>')).toBeNull()
  expect(screen.getByText('รหัสรายการ SECOND · ลำดับเดิม 7')).toBeTruthy()
  expect(screen.getByText('Original option ×2 ต่อหน่วย')).toBeTruthy()
  fireEvent.click(action('ไปยังรายการที่ค้นหา'))
  expect(document.activeElement).toBe(screen.getByText('Another line').closest('li'))
  fireEvent.click(action('กลับไปยังตัวเลือกรายการ'))
  expect(document.activeElement).toBe(action('ไปยังรายการที่ค้นหา'))
  expect(calls).toHaveLength(3)
  fireEvent.click(action('ล้างตัวกรองออร์เดอร์บิลยกเลิก'))
  fireEvent.click(await screen.findByRole('button', { name: /ดูออร์เดอร์เดิม/ }))
  await screen.findByText('Another line')
  expect(screen.getByText('<script>Original</script>')).toBeTruthy()
  expect(screen.queryByText('ตรงกับรหัสรายการที่ค้นหา')).toBeNull()
  expect(calls).toHaveLength(5)
})

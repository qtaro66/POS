import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { createOrderingClient } from '../api/orderingClient.ts'
import { parseCancelledBillDetail } from '../api/cancelledBillHistoryContracts.ts'
import { parseCancelledBillEventPage } from '../api/cancelledBillEventContracts.ts'
import { CancelledBillEvents } from './CancelledBillEvents.tsx'

const identity = { serviceOrigin: 'https://branch.test', branchId: 'B', deviceId: 'D', employeeId: 'VIEWER', deviceCredential: 'v1.device', employeeSessionToken: 'v1.session' }
const id = '11111111-2222-4333-8444-555555555555', scope = { ...identity }
const subject = () => parseCancelledBillDetail({ schemaVersion: 1, branchId: 'B', observedAt: '2026-12-07T02:00:00Z', receipt: { schemaVersion: 1, branchId: 'B', deviceId: 'OLD-D', requesterEmployeeId: 'OLD-E', initiatorEmployeeId: 'OLD-E', approverEmployeeId: 'APPROVER', command: { schemaVersion: 1, commandRequestId: id, tableSessionId: 'S', expectedVersion: 1, reason: null }, tableId: 'A01', previousStatus: 'Ordering', status: 'Cancelled', historicalLineCount: 1, previousAmountDue: 0, tableVersion: 2, committedAt: '2026-12-07T01:00:00Z' }, lines: [{ orderLineId: 'LINE', sellableItemId: 'ITEM', displayName: 'Recorded', originalQuantity: 3, activeQuantity: 0, status: 'Cancelled', unitPrice: 20, masterUnitPrice: 100, fulfillmentType: 'DineIn', comment: null }] }, scope, id)
const event = (n = 1) => ({ eventId: 'session:AUDIT-' + n, source: 'Session', requestId: 'OPEN-' + n, occurredAt: '2026-12-07T00:00:00Z', employeeId: 'OLD-E', deviceId: 'OLD-D', session: { action: 'OpenTable', previousStatus: null, currentStatus: 'Ordering', previousTableId: 'A01', currentTableId: 'A01', tableVersion: 1, reason: '<script>recorded</script>' }, cancellation: null })
const cancellation = () => ({ eventId: 'cancellation:CHECK', source: 'Cancellation', requestId: 'CHECK', occurredAt: '2026-12-07T00:00:00Z', employeeId: 'OLD-CASHIER', deviceId: null, session: null, cancellation: { outcome: 'PartiallyConfirmed', lines: [{ orderLineId: 'LINE', requestedQuantity: 3, notCancelledQuantity: 2, checked: { notStarted: 1, inProgress: 1, completed: 1, notApplicable: 0 }, cancelled: { notStarted: 1, inProgress: 0, completed: 0, notApplicable: 0 } }] } })
const page = (source = 'Session') => ({ schemaVersion: 1, branchId: 'B', asOf: '2026-12-07T02:00:00Z', commandRequestId: id, tableSessionId: 'S', source, events: source === 'Session' ? [event()] : [cancellation()], nextCursor: null as string | null })
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
function harness() {
  const calls: { url: URL; init: RequestInit }[] = [], state = { mode: 'ok', pages: false }
  const client = createOrderingClient(identity, { fetch: async (input, init) => {
    const url = new URL(String(input)); calls.push({ url, init: init! }); if (state.mode === '503') return json({}, 503)
    const value = page(url.searchParams.get('source')!); if (state.mode === 'foreign') value.branchId = 'OTHER'
    if (state.pages && value.source === 'Session') { value.events = url.searchParams.has('cursor') ? [event(state.mode === 'duplicate' ? 1 : 21)] : Array.from({ length: 20 }, (_, n) => event(n + 1)); value.nextCursor = url.searchParams.has('cursor') ? null : 'NEXT' }
    return json(value)
  } }); return { client, state, calls }
}
it('strictly binds exact event fields and freezes detached subject/source-specific evidence', () => {
  const raw = page(), value = parseCancelledBillEventPage(raw, subject(), {}); raw.events[0].employeeId = 'CHANGED'; expect(value.events[0].employeeId).toBe('OLD-E'); expect(Object.isFrozen(value.events[0].session)).toBe(true)
  for (const change of [{ branchId: 'OTHER' }, { commandRequestId: 'OTHER' }, { tableSessionId: 'OTHER' }, { source: 'Cancellation' }, { pin: 'PRIVATE' }, { asOf: 'bad' }, { events: [event(), event()] }, { events: [{ ...event(), pin: 'PRIVATE' }] }, { events: [{ ...event(), session: { ...event().session, tableVersion: 3 } }] }, { events: [{ ...event(), session: { ...event().session, pin: 'PRIVATE' } }] }]) expect(() => parseCancelledBillEventPage({ ...page(), ...change }, subject(), {})).toThrow()
})
it('validates D06 conservation, original quantity and captured line membership with no inferred money', () => {
  expect(parseCancelledBillEventPage(page('Cancellation'), subject(), { source: 'Cancellation' }).events[0].cancellation?.lines[0].notCancelledQuantity).toBe(2)
  const raw = page('Cancellation'), valid = cancellation()
  for (const line of [{ ...valid.cancellation.lines[0], orderLineId: 'FOREIGN' }, { ...valid.cancellation.lines[0], requestedQuantity: 4 }, { ...valid.cancellation.lines[0], notCancelledQuantity: 0 }, { ...valid.cancellation.lines[0], checked: { ...valid.cancellation.lines[0].checked, pin: 'PRIVATE' } }]) expect(() => parseCancelledBillEventPage({ ...raw, events: [{ ...valid, cancellation: { ...valid.cancellation, lines: [line] } }] }, subject(), { source: 'Cancellation' })).toThrow()
})
it('performs GET-only authenticated no-store transport and rejects invalid queries before a request', async () => {
  const h = harness(); expect((await h.client.cancelledBillEvents(subject())).kind).toBe('ok'); expect((await h.client.cancelledBillEvents(subject(), { limit: 51 })).kind).toBe('unavailable'); expect((await h.client.cancelledBillEvents(subject(), { pin: 'PRIVATE' } as object)).kind).toBe('unavailable'); expect(h.calls).toHaveLength(1); expect(h.calls[0].init.method).toBe('GET'); expect(h.calls[0].init.body).toBeUndefined(); expect(h.calls[0].init.cache).toBe('no-store'); expect(h.calls[0].url.pathname).toContain(id + '/events'); expect(h.calls[0].url.searchParams.has('pin')).toBe(false)
})
it('renders recorded state transitions and switches explicitly to D06 counts without mutation or PIN', async () => {
  const h = harness(); render(<CancelledBillEvents read={h.client.cancelledBillEvents} subject={subject()} />); await screen.findByText('เปิดโต๊ะ'); expect(screen.getByText('เหตุผลที่บันทึก: <script>recorded</script>')).toBeDefined(); expect(document.querySelector('script')).toBeNull(); fireEvent.click(screen.getByRole('button', { name: 'หลักฐานยืนยันการยกเลิก' })); await screen.findByText('ยืนยันยกเลิกบางส่วน'); expect(screen.getByText(/ขอยกเลิก 3 · ยังไม่ได้ยกเลิกในหลักฐานนี้ 2/)).toBeDefined(); expect(h.calls.at(-1)!.url.searchParams.get('source')).toBe('Cancellation'); expect(h.calls.every(call => call.init.method === 'GET')).toBe(true); expect(screen.queryByLabelText(/PIN/)).toBeNull()
})
it.each(['503', 'foreign'])('keeps %s events unavailable with accurate unpaid labels and explicit refresh', async mode => {
  const h = harness(); h.state.mode = mode; render(<CancelledBillEvents read={h.client.cancelledBillEvents} subject={subject()} />); await screen.findByText('ยังอ่านหลักฐานบิลยกเลิกไม่ได้ กรุณาอ่านหลักฐานใหม่'); expect(screen.queryByText(/ยอดชำระที่บันทึกยังคงเดิม/)).toBeNull(); h.state.mode = 'ok'; fireEvent.click(screen.getByRole('button', { name: 'อ่านหลักฐานใหม่' })); await screen.findByText('เปิดโต๊ะ')
})
it('appends stable source pages without repeating their event identities', async () => {
  const h = harness(); h.state.pages = true; render(<CancelledBillEvents read={h.client.cancelledBillEvents} subject={subject()} />); fireEvent.click(await screen.findByRole('button', { name: 'อ่านหลักฐานเพิ่มเติม' })); await waitFor(() => expect(screen.getAllByText('เปิดโต๊ะ')).toHaveLength(21)); expect(h.calls[1].url.searchParams.get('cursor')).toBe('NEXT')
})
it('rejects repeated continuation events while keeping already proven rows', async () => {
  const h = harness(); h.state.pages = true; h.state.mode = 'duplicate'; render(<CancelledBillEvents read={h.client.cancelledBillEvents} subject={subject()} />); fireEvent.click(await screen.findByRole('button', { name: 'อ่านหลักฐานเพิ่มเติม' })); await screen.findByText('ยังอ่านหลักฐานหน้าถัดไปไม่ได้ กรุณาอ่านหลักฐานใหม่'); expect(screen.getAllByText('เปิดโต๊ะ')).toHaveLength(20)
})
it('ignores a late old-source response after the operator switches source', async () => {
  const h = harness(); let resolve!: (value: Awaited<ReturnType<typeof h.client.cancelledBillEvents>>) => void; const pending = new Promise<Awaited<ReturnType<typeof h.client.cancelledBillEvents>>>(done => { resolve = done }), original = h.client.cancelledBillEvents
  const read = vi.fn((value: ReturnType<typeof subject>, query: Parameters<typeof original>[1], signal?: AbortSignal) => query?.source === 'Session' ? pending : original(value, query, signal))
  render(<CancelledBillEvents read={read} subject={subject()} />); fireEvent.click(screen.getByRole('button', { name: 'หลักฐานยืนยันการยกเลิก' })); await screen.findByText('ยืนยันยกเลิกบางส่วน'); await act(async () => { resolve({ kind: 'ok', value: parseCancelledBillEventPage(page(), subject(), {}) }); await pending }); expect(screen.queryByText('เปิดโต๊ะ')).toBeNull()
})
it('clears old event ownership when the history subject changes', async () => {
  const h = harness(), saved = subject(), view = render(<CancelledBillEvents read={h.client.cancelledBillEvents} subject={saved} />); await screen.findByText('เปิดโต๊ะ'); const other = { ...saved, receipt: { ...saved.receipt, command: { ...saved.receipt.command, commandRequestId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' } } }
  h.state.mode = '503'; view.rerender(<CancelledBillEvents read={h.client.cancelledBillEvents} subject={other} />); await within(screen.getByRole('region', { name: 'เหตุการณ์บิลยกเลิก' })).findByRole('alert'); expect(screen.queryByText('เปิดโต๊ะ')).toBeNull()
})

it('links only confirmed cancellation evidence to the exact original line', async () => {
  const { client, calls } = harness()
  const inspect = vi.fn()
  render(<CancelledBillEvents read={client.cancelledBillEvents} subject={subject()} onInspectOrderLine={inspect} />)
  await screen.findByText('เปิดโต๊ะ')
  expect(screen.queryByRole('button', { name: 'ดูข้อมูลตอนส่งรายการนี้' })).toBeNull()
  fireEvent.click(screen.getByText('หลักฐานยืนยันการยกเลิก'))
  const origin = await screen.findByRole('button', { name: 'ดูข้อมูลตอนส่งรายการนี้' })
  fireEvent.click(origin)
  expect(inspect).toHaveBeenCalledExactlyOnceWith('LINE', origin)
  expect(calls).toHaveLength(2)
})

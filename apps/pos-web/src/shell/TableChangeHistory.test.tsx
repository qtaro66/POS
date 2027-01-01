import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { cashItemizedDetail } from '../api/cashHistoryTestFixtures.ts'
import { parseCancelledBillDetail } from '../api/cancelledBillHistoryContracts.ts'
import { createOrderingClient } from '../api/orderingClient.ts'
import { parseTableChangeHistory, tableChangeReference, type TableChangeSubject, type TableChangeQuery } from '../api/tableChangeHistoryContracts.ts'
import { TableChangeHistory } from './TableChangeHistory.tsx'

const identity = { serviceOrigin: 'https://branch.test', branchId: 'branch', deviceId: 'D', employeeId: 'VIEWER', deviceCredential: 'v1.device', employeeSessionToken: 'v1.session' }
const cancelId = '11111111-2222-4333-8444-555555555555', time = '2026-12-14T01:00:00Z'
function subject(kind: TableChangeSubject['kind'] = 'CashSale'): TableChangeSubject {
  if (kind === 'CashSale') return { kind, detail: cashItemizedDetail() }
  return { kind, detail: parseCancelledBillDetail({ schemaVersion: 1, branchId: 'branch', observedAt: time, receipt: { schemaVersion: 1, branchId: 'branch', deviceId: 'OLD-D', requesterEmployeeId: 'OLD-E', initiatorEmployeeId: 'OLD-E', approverEmployeeId: 'APPROVER', command: { schemaVersion: 1, commandRequestId: cancelId, tableSessionId: 'SESSION-1', expectedVersion: 99, reason: null }, tableId: 'A02', previousStatus: 'Ordering', status: 'Cancelled', historicalLineCount: 1, previousAmountDue: 0, tableVersion: 100, committedAt: time }, lines: [{ orderLineId: 'FINAL-LINE', sellableItemId: 'ITEM', displayName: 'Final recorded item', originalQuantity: 1, activeQuantity: 0, status: 'Cancelled', unitPrice: 20, masterUnitPrice: 100, fulfillmentType: 'DineIn', comment: null }] }, identity, cancelId) }
}
const line = () => ({ orderLineId: 'OLD-LINE', displayName: '<script>Old item</script>', quantity: 3, notifyQuantity: 1, productionStationId: 'KITCHEN', productionStationName: 'Original station', comment: 'Original\nnote', options: [{ displayName: '<script>Old option</script>', quantityPerItem: 2 }] })
const item = (n = 1) => ({ requestId: 'MOVE-' + n, transferEventId: 'TRF-' + String(n).padStart(6, '0'), sourceTableId: n % 2 ? 'A01' : 'A02', destinationTableId: n % 2 ? 'A02' : 'A01', tableVersion: 100 - n, employeeId: 'RECORDED-E', deviceId: 'RECORDED-D', committedAt: time, reason: 'Original move reason', lines: [line()] })
function page(s = subject()) { const r = tableChangeReference(s); return { schemaVersion: 1 as const, branchId: 'branch', asOf: time, subjectKind: s.kind, subjectRequestId: r.requestId, tableSessionId: r.session, boundaryVersion: 100, paymentRequestId: r.payment, items: [item()], nextCursor: null as string | null } }
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } })
function harness(s = subject()) {
  const calls: { url: URL; init: RequestInit }[] = [], state = { failure: '', pages: false, duplicate: false, boundary: false, empty: false }
  const client = createOrderingClient(identity, { fetch: async (input, init) => {
    const url = new URL(String(input)); calls.push({ url, init: init! }); if (state.failure === 'http') return json({}, 503)
    const v = page(s); if (state.failure === 'protocol') v.branchId = 'OTHER'; if (state.empty) v.items = []
    if (state.pages) { v.items = url.searchParams.has('cursor') ? [item(state.duplicate ? 1 : 11)] : Array.from({ length: 10 }, (_, i) => item(i + 1)); v.nextCursor = url.searchParams.has('cursor') ? null : 'NEXT' }
    if (state.empty && url.searchParams.has('cursor')) v.items = []
    if (state.boundary && url.searchParams.has('cursor')) v.boundaryVersion++
    return json(v)
  } }); return { client, calls, state }
}
it.each(['CashSale', 'CancelledBill'] as const)('binds %s to its real root and detached original snapshots without reconstructing final lines', kind => {
  const s = subject(kind), raw = page(s), result = parseTableChangeHistory(raw, s); raw.items[0].lines[0].options[0].displayName = 'CHANGED'
  expect(result.items[0].lines[0].options[0].displayName).toBe('<script>Old option</script>'); expect(Object.isFrozen(result.items[0].lines[0].options)).toBe(true); expect(result.paymentRequestId === null).toBe(kind === 'CancelledBill'); expect(result.items[0].lines[0].orderLineId).toBe('OLD-LINE')
})
it('rejects foreign roots, cross-kind/payment identities, finalization changes and private fields', () => {
  const s = subject('CancelledBill')
  for (const patch of [{ branchId: 'OTHER' }, { subjectKind: 'CashSale' }, { subjectRequestId: 'OTHER' }, { tableSessionId: 'OTHER' }, { boundaryVersion: 101 }, { paymentRequestId: 'OTHER' }, { pin: 'PRIVATE' }, { nextCursor: 'NEXT' }]) expect(() => parseTableChangeHistory({ ...page(s), ...patch }, s)).toThrow()
})
it('rejects repeated identities, impossible snapshots and unproven line capabilities', () => {
  const s = subject()
  for (const bad of [{ ...item(), tableVersion: 100 }, { ...item(), tableVersion: -1 }, { ...item(), sourceTableId: 'A02' }, { ...item(), payload: 'PRIVATE' }, { ...item(), lines: [line(), line()] }, { ...item(), lines: [{ ...line(), quantity: 0 }] }, { ...item(), lines: [{ ...line(), notifyQuantity: 4 }] }, { ...item(), lines: [{ ...line(), productionStationId: null }] }, { ...item(), lines: [{ ...line(), options: [{ ...line().options[0], unitPrice: 10 }] }] }]) expect(() => parseTableChangeHistory({ ...page(), items: [bad] }, s)).toThrow()
  expect(() => parseTableChangeHistory({ ...page(), items: [item(), item()] }, s)).toThrow()
})
it.each(['CashSale', 'CancelledBill'] as const)('sends bounded bodyless PIN-free %s GETs and rejects bad inputs before transport', async kind => {
  const s = subject(kind), { client, calls } = harness(s); expect((await client.tableChangeHistory(s)).kind).toBe('ok')
  expect(calls[0].url.pathname).toBe('/api/v1/ordering/transaction-history/' + (kind === 'CashSale' ? 'cash-sales/' : 'cancelled-bills/') + encodeURIComponent(tableChangeReference(s).requestId) + '/table-changes'); expect(calls[0].url.searchParams.get('limit')).toBe('10'); expect(calls[0].init.method).toBe('GET'); expect(calls[0].init.body).toBeUndefined()
  for (const q of [{ limit: 21 }, { limit: 0 }, { cursor: '' }, { pin: 'PRIVATE' }]) expect((await client.tableChangeHistory(s, q as TableChangeQuery)).kind).toBe('unavailable')
  expect((await client.tableChangeHistory({ ...s, detail: { ...s.detail, branchId: 'OTHER' } } as TableChangeSubject)).kind).toBe('unavailable'); expect(calls).toHaveLength(1)
})
it('encodes reserved cash request characters and rejects legacy missing bill proof', async () => {
  const base = subject(); if (base.kind !== 'CashSale') throw new Error(); const s = { ...base, detail: { ...base.detail, transaction: { ...base.detail.transaction, requestId: 'CASH/SPACE 1' } } }, { client, calls } = harness(s)
  expect((await client.tableChangeHistory(s)).kind).toBe('ok'); expect(calls[0].url.pathname).toContain('CASH%2FSPACE%201')
  expect((await client.tableChangeHistory({ ...s, detail: { ...s.detail, bill: null } })).kind).toBe('unavailable'); expect(calls).toHaveLength(1)
})
it.each(['CashSale', 'CancelledBill'] as const)('shows original %s facts read-only and does not reload for a new wrapper around the same detail', async kind => {
  const s = subject(kind), { client, calls } = harness(s), view = render(<TableChangeHistory {...s} read={client.tableChangeHistory} />)
  await screen.findByText('ผู้ทำรายการ RECORDED-E · เครื่อง RECORDED-D'); fireEvent.click(screen.getByText('ดูรายการตอนเปลี่ยนโต๊ะ 1 รายการ')); expect(screen.getByText('<script>Old item</script>')).toBeTruthy(); expect(document.querySelector('script')).toBeNull(); expect(screen.queryByRole('button', { name: /^(พิมพ์|ส่งซ้ำ|ยืนยัน|คืนเงิน|ยกเลิกบิล)/ })).toBeNull(); expect(document.querySelector('input[type=password]')).toBeNull()
  view.rerender(<TableChangeHistory {...{ ...s }} read={client.tableChangeHistory} />); await act(async () => {}); expect(calls).toHaveLength(1)
})
it('distinguishes a valid empty history from an empty original snapshot', async () => {
  const s = subject(), { client, state } = harness(s); state.empty = true; const view = render(<TableChangeHistory {...s} read={client.tableChangeHistory} />); await screen.findByText('ไม่พบการเปลี่ยนโต๊ะที่บันทึกสำหรับบิลนี้'); view.unmount()
  const read = vi.fn().mockResolvedValue({ kind: 'ok', value: { ...page(s), items: [{ ...item(), lines: [] }] } }); render(<TableChangeHistory {...s} read={read} />); fireEvent.click(await screen.findByText('ดูรายการตอนเปลี่ยนโต๊ะ 0 รายการ')); expect(screen.getByText('ตอนเปลี่ยนโต๊ะยังไม่มีรายการที่บันทึก')).toBeTruthy()
})
it.each(['http', 'protocol'])('fails closed for %s and refreshes explicitly', async failure => {
  const s = subject(), { client, state } = harness(s); state.failure = failure; render(<TableChangeHistory {...s} read={client.tableChangeHistory} />); await screen.findByRole('alert'); expect(screen.queryByText(/RECORDED-E/)).toBeNull(); state.failure = ''; fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติเปลี่ยนโต๊ะใหม่' })); await screen.findByText(/RECORDED-E/)
})
it.each(['duplicate', 'empty'])('preserves prior rows on %s continuation and traverses all pages after refresh', async mode => {
  const s = subject(), { client, state } = harness(s); state.pages = true; const { container } = render(<TableChangeHistory {...s} read={client.tableChangeHistory} />); await screen.findByRole('button', { name: 'อ่านประวัติเปลี่ยนโต๊ะเพิ่มเติม' }); state.duplicate = mode === 'duplicate'; state.empty = mode === 'empty'; fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติเปลี่ยนโต๊ะเพิ่มเติม' })); await screen.findByRole('alert'); expect(container.querySelectorAll('.table-change-history-list > li')).toHaveLength(10)
  state.duplicate = false; state.empty = false; fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติเปลี่ยนโต๊ะใหม่' })); fireEvent.click(await screen.findByRole('button', { name: 'อ่านประวัติเปลี่ยนโต๊ะเพิ่มเติม' })); await waitFor(() => expect(container.querySelectorAll('.table-change-history-list > li')).toHaveLength(11))
})
it('pins the server-proved cash boundary between pages and preserves rows on changed observations', async () => {
  const s = subject(), { client, state } = harness(s); state.pages = true; const { container } = render(<TableChangeHistory {...s} read={client.tableChangeHistory} />); await screen.findByRole('button', { name: 'อ่านประวัติเปลี่ยนโต๊ะเพิ่มเติม' }); state.boundary = true; fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติเปลี่ยนโต๊ะเพิ่มเติม' })); await screen.findByRole('alert'); expect(container.querySelectorAll('.table-change-history-list > li')).toHaveLength(10)
})
it('drops an aborted first page after explicit refresh', async () => {
  const s = subject(); let release!: () => void; const hold = new Promise<void>(r => { release = r }), old = page(s); old.items[0].reason = 'OLD-SOURCE'
  const read = vi.fn().mockImplementationOnce(async () => { await hold; return { kind: 'ok', value: old } }).mockResolvedValue({ kind: 'ok', value: page(s) })
  render(<TableChangeHistory {...s} read={read} />); await waitFor(() => expect(read).toHaveBeenCalledOnce()); fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติเปลี่ยนโต๊ะใหม่' })); await screen.findByText('เหตุผลเดิม: Original move reason'); await act(async () => { release(); await hold }); expect(screen.queryByText('เหตุผลเดิม: OLD-SOURCE')).toBeNull()
})
it('isolates replacement readers and roots from obsolete responses', async () => {
  const a = subject(), b = subject('CancelledBill'); let release!: () => void; const hold = new Promise<void>(r => { release = r }), old = vi.fn(async () => { await hold; return { kind: 'notFound' as const } }), { client } = harness(b)
  const view = render(<TableChangeHistory {...a} read={old} />); await waitFor(() => expect(old).toHaveBeenCalledOnce()); view.rerender(<TableChangeHistory {...b} read={client.tableChangeHistory} />); await screen.findByText(/RECORDED-E/); await act(async () => { release(); await hold }); expect(screen.queryByRole('alert')).toBeNull(); expect(screen.queryByRole('region', { name: 'ประวัติเปลี่ยนโต๊ะของบิลเงินสด' })).toBeNull()
})
it('drops a late continuation when its parent page is refreshed', async () => {
  const s = subject(); let release!: () => void; const hold = new Promise<void>(r => { release = r }), { client, state } = harness(s); state.pages = true
  const read = vi.fn(async (v: TableChangeSubject, q: TableChangeQuery = {}, signal?: AbortSignal) => { if (q.cursor) { await hold; const p = page(s); p.items = [{ ...item(11), reason: 'OLD-PAGE' }]; return { kind: 'ok' as const, value: p } }; return client.tableChangeHistory(v, q, signal) })
  const { container } = render(<TableChangeHistory {...s} read={read} />); fireEvent.click(await screen.findByRole('button', { name: 'อ่านประวัติเปลี่ยนโต๊ะเพิ่มเติม' })); await waitFor(() => expect(read).toHaveBeenCalledTimes(2)); fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติเปลี่ยนโต๊ะใหม่' })); await waitFor(() => expect(read).toHaveBeenCalledTimes(3)); await act(async () => { release(); await hold }); expect(screen.queryByText('เหตุผลเดิม: OLD-PAGE')).toBeNull(); expect(container.querySelectorAll('.table-change-history-list > li')).toHaveLength(10)
})

it('rejects discontinuous table chains, conflicting notified station names and empty continuations', () => {
  const s = subject(); expect(() => parseTableChangeHistory({ ...page(s), items: [item(), { ...item(2), destinationTableId: 'A03' }] }, s)).toThrow()
  expect(() => parseTableChangeHistory({ ...page(s), items: [{ ...item(), lines: [line(), { ...line(), orderLineId: 'SECOND', productionStationName: 'Different name' }] }] }, s)).toThrow()
  expect(() => parseTableChangeHistory({ ...page(s), items: [] }, s, { cursor: 'NEXT' })).toThrow()
})

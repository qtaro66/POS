import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { parseCancelledBillDetail } from '../api/cancelledBillHistoryContracts.ts'
const cancelId = '11111111-2222-4333-8444-555555555555'
const subject = () => parseCancelledBillDetail({ schemaVersion: 1, branchId: 'branch', observedAt: '2026-12-13T01:00:00Z', receipt: { schemaVersion: 1, branchId: 'branch', deviceId: 'OLD-D', requesterEmployeeId: 'OLD-E', initiatorEmployeeId: 'OLD-E', approverEmployeeId: 'APPROVER', command: { schemaVersion: 1, commandRequestId: cancelId, tableSessionId: 'SESSION-1', expectedVersion: 9, reason: null }, tableId: 'A01', previousStatus: 'Ordering', status: 'Cancelled', historicalLineCount: 1, previousAmountDue: 0, tableVersion: 10, committedAt: '2026-12-13T00:30:00Z' }, lines: [{ orderLineId: 'PAID', sellableItemId: 'ITEM', displayName: 'Recorded', originalQuantity: 1, activeQuantity: 0, status: 'Cancelled', unitPrice: 20, masterUnitPrice: 100, fulfillmentType: 'DineIn', comment: null }] }, { serviceOrigin: 'https://branch.test', branchId: 'branch', deviceId: 'D', employeeId: 'VIEWER' }, cancelId)

import { parseCancelledBillTransfers } from '../api/cancelledBillTransferContracts.ts'
import { parseCancelledTransferPrint, parseCancelledTransferPrintAttempts } from '../api/cancelledTransferPrintContracts.ts'
import { createOrderingClient } from '../api/orderingClient.ts'
import { CancelledTransferPrint } from './CancelledTransferPrint.tsx'

const id = '10000000-0000-4000-8000-000000000001'
const transfer = () => parseCancelledBillTransfers({ schemaVersion: 1, branchId: 'branch', asOf: '2026-12-13T01:00:00Z', commandRequestId: cancelId, tableSessionId: 'SESSION-1', items: [{ transferRequestId: id, direction: 'Incoming', employeeId: 'OLD-E', deviceId: 'OLD-D', sourceSessionId: 'OTHER', destinationSessionId: 'SESSION-1', sourceTableId: 'A02', destinationTableId: 'A01', sourceVersion: 999, destinationVersion: 2, committedAt: '2026-11-24T01:00:00Z', reason: 'Recorded', lines: [{ sourceOrderLineId: 'ORIGINAL', destinationOrderLineId: 'PAID', displayName: 'Original', availableQuantity: 3, movedQuantity: 1, remainingQuantity: 2, notifyQuantity: 1, fulfillmentType: 'DineIn', comment: null, options: [] }] }], nextCursor: null }, subject(), {}).items[0]
const attempt = (n = 1) => ({ printAttemptId: 'ATTEMPT-' + n, status: 'Unknown', startedAt: '2026-12-13T00:00:00Z', firstByteAt: '2026-12-13T00:00:01Z', finishedAt: '2026-12-13T00:00:02Z', automaticRetryAllowed: false })
const job = () => ({ schemaVersion: 1, requestId: id, transferEventId: 'TRF-000001', tableSessionId: 'OTHER', printJobId: 'JOB-1', targetStationId: null, status: 'Unknown', attemptCount: 1, latestAttempt: attempt() })
const page = () => ({ schemaVersion: 1, branchId: 'branch', asOf: '2026-12-13T01:00:00Z', commandRequestId: cancelId, tableSessionId: 'SESSION-1', finalizationVersion: 10, transferRequestId: id, transferEventId: 'TRF-000001', jobs: [job()] })
const attemptsPage = () => { const { transferEventId: _event, jobs: _jobs, ...root } = page(); void _event; void _jobs; return { ...root, history: { schemaVersion: 1, requestId: id, tableSessionId: 'OTHER', transferEventId: 'TRF-000001', printJobId: 'JOB-1', targetStationId: null, totalCount: 1, items: [attempt()], nextCursor: null as string | null } } }
const identity = { serviceOrigin: 'https://branch.test', branchId: 'branch', deviceId: 'D', employeeId: 'VIEWER', deviceCredential: 'v1.device', employeeSessionToken: 'v1.session' }
function harness() {
  const calls: { url: URL; init: RequestInit }[] = [], state = { error: false, malformed: false, pages: false, duplicate: false }
  const client = createOrderingClient(identity, { fetch: async (input, init) => {
    const url = new URL(String(input)); calls.push({ url, init: init! }); if (state.error) return new Response('{}', { status: 503 })
    const value = url.pathname.endsWith('/print-evidence') ? page() : attemptsPage()
    if (state.malformed) value.branchId = 'OTHER'
    if ('history' in value && state.pages) { value.history.items = url.searchParams.has('cursor') ? [attempt(state.duplicate ? 1 : 21)] : Array.from({ length: 20 }, (_, i) => attempt(i + 1)); value.history.totalCount = 21; value.history.nextCursor = url.searchParams.has('cursor') ? null : 'NEXT' }
    return new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } })
  } }); return { client, calls, state }
}
it('binds cancelled destination and original notice source independently and freezes detached facts', () => {
  const raw = page(), proof = parseCancelledTransferPrint(raw, subject(), transfer()); raw.jobs[0].latestAttempt.printAttemptId = 'CHANGED'
  expect(proof.tableSessionId).toBe('SESSION-1'); expect(proof.jobs[0].tableSessionId).toBe('OTHER'); expect(proof.jobs[0].latestAttempt!.printAttemptId).toBe('ATTEMPT-1'); expect(Object.isFrozen(proof.jobs[0].latestAttempt)).toBe(true)
  expect(parseCancelledTransferPrintAttempts(attemptsPage(), subject(), transfer(), proof, 'JOB-1').history.tableSessionId).toBe('OTHER')
})
it('rejects foreign roots, missing cashier, duplicate stations, impossible attempts and private fields', () => {
  for (const patch of [{ branchId: 'OTHER' }, { commandRequestId: 'OTHER' }, { paymentRequestId: 'OTHER' }, { tableSessionId: 'OTHER' }, { transferRequestId: 'OTHER' }, { finalizationVersion: 2 }, { transferEventId: 'OTHER' }, { payload: 'PRIVATE' }, { jobs: [] }, { jobs: [job(), { ...job(), printJobId: 'OTHER' }] }, { jobs: [{ ...job(), latestAttempt: { ...attempt(), automaticRetryAllowed: true } }] }, { jobs: [{ ...job(), tableSessionId: 'SESSION-1' }] }, { jobs: [{ ...job(), host: 'PRIVATE' }] }]) expect(() => parseCancelledTransferPrint({ ...page(), ...patch }, subject(), transfer())).toThrow()
})
it('rejects attempts from another job/event/finalization and inconsistent timestamps without exposing capabilities', () => {
  const proof = parseCancelledTransferPrint(page(), subject(), transfer()), v = attemptsPage()
  for (const patch of [{ finalizationVersion: 11 }, { history: { ...v.history, printJobId: 'OTHER' } }, { history: { ...v.history, transferEventId: 'TRF-000002' } }, { history: { ...v.history, items: [attempt(), attempt()], totalCount: 2 } }, { history: { ...v.history, items: [{ ...attempt(), finishedAt: '2026-12-12T00:00:00Z' }] } }]) expect(() => parseCancelledTransferPrintAttempts({ ...v, ...patch }, subject(), transfer(), proof, 'JOB-1')).toThrow()
})
it('validates subject/reference/query before bounded GET transport without PIN or body', async () => {
  const { client, calls } = harness(), s = subject(), t = transfer(), result = await client.cancelledTransferPrint(s, t); expect(result.kind).toBe('ok'); if (result.kind !== 'ok') throw new Error()
  expect((await client.cancelledTransferPrintAttempts(s, t, result.value, 'JOB-1')).kind).toBe('ok'); expect(calls[1].url.searchParams.get('limit')).toBe('20'); expect(calls.every(c => c.init.method === 'GET' && c.init.body === undefined && !c.url.searchParams.has('pin'))).toBe(true)
  for (const q of [{ limit: 51 }, { cursor: '' }, { pin: 'PRIVATE' }]) expect((await client.cancelledTransferPrintAttempts(s, t, result.value, 'JOB-1', q)).kind).toBe('unavailable')
  expect((await client.cancelledTransferPrint({ ...s, branchId: 'OTHER' }, t)).kind).toBe('unavailable'); expect((await client.cancelledTransferPrint({ ...s, receipt: { ...s.receipt, tableVersion: 99 } }, t)).kind).toBe('unavailable'); expect((await client.cancelledTransferPrintAttempts(s, t, result.value, 'FOREIGN')).kind).toBe('unavailable'); expect(calls).toHaveLength(2)
})
it('loads evidence and attempts explicitly with Unknown caution and no print or retry controls', async () => {
  const { client, calls } = harness(); render(<CancelledTransferPrint subject={subject()} transfer={transfer()} read={client.cancelledTransferPrint} attempts={client.cancelledTransferPrintAttempts} />); expect(calls).toHaveLength(0)
  fireEvent.click(screen.getByRole('button', { name: 'อ่านหลักฐานใบแจ้งย้าย' })); await screen.findByText('แคชเชียร์ · ไม่ทราบผล ห้ามส่งซ้ำเอง'); expect(calls).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติการส่งงานนี้' })); await screen.findByText(/ไม่ทราบผล ห้ามส่งซ้ำเอง · ATTEMPT-1/); expect(screen.queryByRole('button', { name: /^(พิมพ์|ส่งซ้ำ|ยืนยัน|คืนเงิน)/ })).toBeNull(); expect(document.querySelector('input[type=password]')).toBeNull()
})
it.each(['error', 'malformed'] as const)('fails closed on %s and refreshes explicitly', async mode => {
  const { client, state } = harness(); state[mode] = true; render(<CancelledTransferPrint subject={subject()} transfer={transfer()} read={client.cancelledTransferPrint} attempts={client.cancelledTransferPrintAttempts} />)
  fireEvent.click(screen.getByRole('button', { name: 'อ่านหลักฐานใบแจ้งย้าย' })); await screen.findByRole('alert'); expect(screen.queryByText('Transfer TRF-000001')).toBeNull(); state[mode] = false; fireEvent.click(screen.getByRole('button', { name: 'อ่านหลักฐานใบแจ้งย้าย' })); await screen.findByText('Transfer TRF-000001')
})
it('preserves prior attempts on duplicate continuation then refreshes the entire attempt set', async () => {
  const { client, state } = harness(); state.pages = true; const { container } = render(<CancelledTransferPrint subject={subject()} transfer={transfer()} read={client.cancelledTransferPrint} attempts={client.cancelledTransferPrintAttempts} />)
  fireEvent.click(screen.getByRole('button', { name: 'อ่านหลักฐานใบแจ้งย้าย' })); fireEvent.click(await screen.findByRole('button', { name: 'อ่านประวัติการส่งงานนี้' })); await screen.findByText('จำนวนครั้งในชุดประวัตินี้: 21'); state.duplicate = true; fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติการส่งใบแจ้งย้ายเพิ่มเติม' })); await screen.findByRole('alert'); expect(container.querySelectorAll('.cash-transfer-attempts > li')).toHaveLength(20)
  state.duplicate = false; fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติการส่งงานนี้' })); await screen.findByRole('button', { name: 'อ่านประวัติการส่งใบแจ้งย้ายเพิ่มเติม' }); fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติการส่งใบแจ้งย้ายเพิ่มเติม' })); await waitFor(() => expect(container.querySelectorAll('.cash-transfer-attempts > li')).toHaveLength(21))
})
it('discards a late aborted evidence read after explicit refresh', async () => {
  let release!: () => void; const hold = new Promise<void>(resolve => { release = resolve }), proof = parseCancelledTransferPrint(page(), subject(), transfer())
  const read = vi.fn().mockImplementationOnce(async () => { await hold; return { kind: 'ok', value: { ...proof, transferEventId: 'TRF-999999', jobs: proof.jobs.map(j => ({ ...j, transferEventId: 'TRF-999999' })) } } }).mockResolvedValue({ kind: 'ok', value: proof })
  const { client } = harness(); render(<CancelledTransferPrint subject={subject()} transfer={transfer()} read={read} attempts={client.cancelledTransferPrintAttempts} />); fireEvent.click(screen.getByRole('button', { name: 'อ่านหลักฐานใบแจ้งย้าย' })); await waitFor(() => expect(read).toHaveBeenCalledOnce()); fireEvent.click(screen.getByRole('button', { name: 'อ่านหลักฐานใบแจ้งย้าย' })); await screen.findByText('Transfer TRF-000001'); await act(async () => { release(); await hold }); expect(screen.queryByText('Transfer TRF-999999')).toBeNull()
})

it('distinguishes a valid empty attempt ledger from an unavailable source', async () => {
  const s = subject(), t = transfer(), proof = parseCancelledTransferPrint({ ...page(), jobs: [{ ...job(), status: 'PrintQueued', attemptCount: 0, latestAttempt: null }] }, s, t)
  const read = vi.fn().mockResolvedValue({ kind: 'ok', value: proof }), attempts = vi.fn().mockResolvedValue({ kind: 'ok', value: { ...attemptsPage(), history: { ...attemptsPage().history, totalCount: 0, items: [] } } })
  render(<CancelledTransferPrint subject={s} transfer={t} read={read} attempts={attempts} />); fireEvent.click(screen.getByRole('button', { name: 'อ่านหลักฐานใบแจ้งย้าย' })); fireEvent.click(await screen.findByRole('button', { name: 'อ่านประวัติการส่งงานนี้' })); await screen.findByText('ยังไม่มีความพยายามส่งที่บันทึก'); expect(screen.queryByRole('alert')).toBeNull()
})
it('isolates a replacement read owner from an old in-flight proof', async () => {
  const s = subject(), t = transfer(); let release!: () => void; const hold = new Promise<void>(resolve => { release = resolve })
  const old = vi.fn(async () => { await hold; return { kind: 'notFound' as const } }), { client } = harness()
  const view = render(<CancelledTransferPrint subject={s} transfer={t} read={old} attempts={client.cancelledTransferPrintAttempts} />); fireEvent.click(screen.getByRole('button', { name: 'อ่านหลักฐานใบแจ้งย้าย' })); await waitFor(() => expect(old).toHaveBeenCalledOnce()); view.rerender(<CancelledTransferPrint subject={s} transfer={t} read={client.cancelledTransferPrint} attempts={client.cancelledTransferPrintAttempts} />); await screen.findByText('Transfer TRF-000001'); await act(async () => { release(); await hold }); expect(screen.queryByRole('alert')).toBeNull()
})
it('drops late attempts when the parent evidence is refreshed', async () => {
  const s = subject(), t = transfer(), { client } = harness(); let release!: () => void; const hold = new Promise<void>(resolve => { release = resolve })
  const read = vi.fn().mockImplementationOnce(async () => { await hold; const v = attemptsPage(); v.history.items = [{ ...attempt(), printAttemptId: 'OLD-ATTEMPT' }]; return { kind: 'ok', value: v } }).mockImplementation(client.cancelledTransferPrintAttempts)
  render(<CancelledTransferPrint subject={s} transfer={t} read={client.cancelledTransferPrint} attempts={read} />); fireEvent.click(screen.getByRole('button', { name: 'อ่านหลักฐานใบแจ้งย้าย' })); fireEvent.click(await screen.findByRole('button', { name: 'อ่านประวัติการส่งงานนี้' })); await waitFor(() => expect(read).toHaveBeenCalledOnce()); fireEvent.click(screen.getByRole('button', { name: 'อ่านหลักฐานใบแจ้งย้าย' })); fireEvent.click(await screen.findByRole('button', { name: 'อ่านประวัติการส่งงานนี้' })); await screen.findByText(/ไม่ทราบผล ห้ามส่งซ้ำเอง · ATTEMPT-1/); await act(async () => { release(); await hold }); expect(screen.queryByText(/OLD-ATTEMPT/)).toBeNull()
})

it.each(['truncated', 'spuriousMore'] as const)('preserves original attempts after a %s continuation', async fault => {
 const s = subject(), t = transfer(), { client } = harness(), first = attemptsPage(), last = attemptsPage(), total = fault === 'truncated' ? 22 : 40
 first.history = { ...first.history, totalCount: total, items: Array.from({ length: 20 }, (_, i) => attempt(i + 1)), nextCursor: 'NEXT' }
 last.history = { ...last.history, totalCount: total, items: fault === 'truncated' ? [attempt(21)] : Array.from({ length: 20 }, (_, i) => attempt(i + 21)), nextCursor: fault === 'truncated' ? null : 'AFTER' }
 const read = vi.fn().mockResolvedValueOnce({ kind: 'ok', value: first }).mockResolvedValueOnce({ kind: 'ok', value: last })
 const { container } = render(<CancelledTransferPrint subject={s} transfer={t} read={client.cancelledTransferPrint} attempts={read} />)
 fireEvent.click(screen.getByRole('button', { name: 'อ่านหลักฐานใบแจ้งย้าย' })); fireEvent.click(await screen.findByRole('button', { name: 'อ่านประวัติการส่งงานนี้' })); await screen.findByRole('button', { name: 'อ่านประวัติการส่งใบแจ้งย้ายเพิ่มเติม' }); fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติการส่งใบแจ้งย้ายเพิ่มเติม' })); await screen.findByRole('alert'); expect(container.querySelectorAll('.cash-transfer-attempts > li')).toHaveLength(20); expect(screen.getByRole('button', { name: 'อ่านประวัติการส่งใบแจ้งย้ายเพิ่มเติม' }).hasAttribute('disabled')).toBe(true)
})

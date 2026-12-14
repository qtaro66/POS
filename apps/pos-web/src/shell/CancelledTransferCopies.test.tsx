import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { createOrderingClient } from '../api/orderingClient.ts'
import { parseCancelledBillDetail } from '../api/cancelledBillHistoryContracts.ts'
const cancelId = '11111111-2222-4333-8444-555555555555'
const subject = () => parseCancelledBillDetail({ schemaVersion: 1, branchId: 'branch', observedAt: '2026-12-13T01:00:00Z', receipt: { schemaVersion: 1, branchId: 'branch', deviceId: 'OLD-D', requesterEmployeeId: 'OLD-E', initiatorEmployeeId: 'OLD-E', approverEmployeeId: 'APPROVER', command: { schemaVersion: 1, commandRequestId: cancelId, tableSessionId: 'SESSION-1', expectedVersion: 9, reason: null }, tableId: 'A01', previousStatus: 'Ordering', status: 'Cancelled', historicalLineCount: 1, previousAmountDue: 0, tableVersion: 10, committedAt: '2026-12-13T00:30:00Z' }, lines: [{ orderLineId: 'PAID', sellableItemId: 'ITEM', displayName: 'Recorded', originalQuantity: 1, activeQuantity: 0, status: 'Cancelled', unitPrice: 20, masterUnitPrice: 100, fulfillmentType: 'DineIn', comment: null }] }, { serviceOrigin: 'https://branch.test', branchId: 'branch', deviceId: 'D', employeeId: 'VIEWER' }, cancelId)

import { parseCancelledBillTransfers } from '../api/cancelledBillTransferContracts.ts'
import { parseCancelledTransferPrint } from '../api/cancelledTransferPrintContracts.ts'
import { parseCancelledTransferCopies, parseCancelledTransferCopyAttempts } from '../api/cancelledTransferCopyContracts.ts'
import { CancelledTransferCopies } from './CancelledTransferCopies.tsx'
const id = '10000000-0000-4000-8000-000000000001', time = '2026-12-13T00:00:00Z'
const transfer = () => parseCancelledBillTransfers({ schemaVersion: 1, branchId: 'branch', asOf: time, commandRequestId: cancelId, tableSessionId: 'SESSION-1', items: [{ transferRequestId: id, direction: 'Incoming', employeeId: 'OLD-E', deviceId: 'OLD-D', sourceSessionId: 'OTHER', destinationSessionId: 'SESSION-1', sourceTableId: 'A02', destinationTableId: 'A01', sourceVersion: 999, destinationVersion: 2, committedAt: time, reason: 'Recorded', lines: [{ sourceOrderLineId: 'ORIGINAL', destinationOrderLineId: 'PAID', displayName: 'Original', availableQuantity: 3, movedQuantity: 1, remainingQuantity: 2, notifyQuantity: 1, fulfillmentType: 'DineIn', comment: null, options: [] }] }], nextCursor: null }, subject(), {}).items[0]
const attempt = (n = 1) => ({ printAttemptId: 'COPY-ATTEMPT-' + n, status: 'Unknown', startedAt: '2026-12-13T00:00:01Z', firstByteAt: '2026-12-13T00:00:02Z', finishedAt: '2026-12-13T00:00:03Z', automaticRetryAllowed: false })
const proof = () => parseCancelledTransferPrint({ schemaVersion: 1, branchId: 'branch', asOf: time, commandRequestId: cancelId, tableSessionId: 'SESSION-1', finalizationVersion: 10, transferRequestId: id, transferEventId: 'TRF-000001', jobs: [{ schemaVersion: 1, requestId: id, transferEventId: 'TRF-000001', tableSessionId: 'OTHER', printJobId: 'ORIGINAL-JOB', targetStationId: null, status: 'Unknown', attemptCount: 1, latestAttempt: attempt() }] }, subject(), transfer())
const copy = (n = 1) => ({ commandRequestId: '20000000-0000-4000-8000-' + String(n).padStart(12, '0'), reprintPrintJobId: 'notice-copy:' + n.toString(16).toUpperCase().padStart(64, '0'), employeeId: 'RECORDED-EMPLOYEE', deviceId: 'RECORDED-DEVICE', reason: '<script>Recorded copy</script>\nInspected original', printerInspected: true, duplicateRiskAccepted: true, resolution: 'DuplicateRiskAccepted', queuedAt: time, status: 'Unknown', attemptCount: 1, latestAttempt: attempt() })
const page = () => ({ schemaVersion: 1, branchId: 'branch', asOf: time, commandRequestId: cancelId, tableSessionId: 'SESSION-1', finalizationVersion: 10, transferRequestId: id, transferEventId: 'TRF-000001', noticeTableSessionId: 'OTHER', originalPrintJobId: 'ORIGINAL-JOB', targetStationId: null, totalCount: 1, items: [copy()], nextCursor: null as string | null })
const child = () => ({ schemaVersion: 1, branchId: 'branch', asOf: time, commandRequestId: cancelId, tableSessionId: 'SESSION-1', finalizationVersion: 10, transferRequestId: id, originalPrintJobId: 'ORIGINAL-JOB', copy: copy(), history: { schemaVersion: 1, requestId: id, transferEventId: 'TRF-000001', tableSessionId: 'OTHER', printJobId: copy().reprintPrintJobId, targetStationId: null, totalCount: 1, items: [attempt()], nextCursor: null as string | null } })
const parsedCopy = () => parseCancelledTransferCopies(page(), subject(), transfer(), proof(), 'ORIGINAL-JOB').items[0]
const identity = { serviceOrigin: 'https://branch.test', branchId: 'branch', deviceId: 'D', employeeId: 'VIEWER', deviceCredential: 'v1.device', employeeSessionToken: 'v1.session' }
function harness() {
  const calls: { url: URL; init: RequestInit }[] = [], state = { error: false, malformed: false, empty: false, copies: false, attempts: false, duplicate: false }
  const client = createOrderingClient(identity, { fetch: async (input, init) => {
    const url = new URL(String(input)); calls.push({ url, init: init! }); if (state.error) return new Response('{}', { status: 503, headers: { 'content-type': 'application/json' } })
    const v = url.pathname.endsWith('/attempts') ? child() : page(); if (state.malformed) v.branchId = 'OTHER'
    if ('items' in v) { if (state.empty) { v.items = []; v.totalCount = 0 }; if (state.copies) { v.totalCount = 21; v.items = url.searchParams.has('cursor') ? [copy(state.duplicate ? 1 : 21)] : Array.from({ length: 20 }, (_, i) => copy(i + 1)); v.nextCursor = url.searchParams.has('cursor') ? null : 'COPY_NEXT' }; if (state.attempts) v.items = [{ ...copy(), attemptCount: 21 }] }
    if ('history' in v && state.attempts) { v.copy.attemptCount = 21; v.history.totalCount = 21; v.history.items = url.searchParams.has('cursor') ? [attempt(state.duplicate ? 1 : 21)] : Array.from({ length: 20 }, (_, i) => attempt(i + 1)); v.history.nextCursor = url.searchParams.has('cursor') ? null : 'ATTEMPT_NEXT' }
    return new Response(JSON.stringify(v), { status: 200, headers: { 'content-type': 'application/json' } })
  } }); return { client, calls, state }
}
function renderHistory(client: ReturnType<typeof createOrderingClient>) { return render(<CancelledTransferCopies subject={subject()} transfer={transfer()} proof={proof()} job="ORIGINAL-JOB" read={client.cancelledTransferCopies} attempts={client.cancelledTransferCopyAttempts} />) }
it('preserves incoming/source/original/copy identities and detached immutable audit facts', () => {
  const raw = page(), v = parseCancelledTransferCopies(raw, subject(), transfer(), proof(), 'ORIGINAL-JOB'); raw.items[0].reason = 'CHANGED'; raw.items[0].latestAttempt.printAttemptId = 'CHANGED'
  expect(v.tableSessionId).toBe('SESSION-1'); expect(v.noticeTableSessionId).toBe('OTHER'); expect(v.items[0].reason).toContain('Recorded copy'); expect(v.items[0].latestAttempt!.printAttemptId).toBe('COPY-ATTEMPT-1'); expect(Object.isFrozen(v.items[0])).toBe(true)
})
it('rejects foreign roots, private fields, forged audit flags, duplicate copies and impossible attempts', () => {
  for (const patch of [{ branchId: 'OTHER' }, { paymentRequestId: 'OTHER' }, { finalizationVersion: 11 }, { originalPrintJobId: 'OTHER' }, { noticeTableSessionId: 'SESSION-1' }, { transferEventId: 'OTHER' }, { receipt: {} }, { items: [copy(), copy()], totalCount: 2 }, { items: [{ ...copy(), printerInspected: false }] }, { items: [{ ...copy(), duplicateRiskAccepted: false }] }, { items: [{ ...copy(), resolution: 'Other' }] }, { items: [{ ...copy(), reprintPrintJobId: 'OTHER' }] }, { items: [{ ...copy(), latestAttempt: { ...attempt(), automaticRetryAllowed: true } }] }]) expect(() => parseCancelledTransferCopies({ ...page(), ...patch }, subject(), transfer(), proof(), 'ORIGINAL-JOB')).toThrow()
})
it('allows fresh copy status observations but rejects changed immutable facts and foreign child history', () => {
  const c = parsedCopy(), v = child(); expect(parseCancelledTransferCopyAttempts(v, subject(), transfer(), proof(), 'ORIGINAL-JOB', c).history.printJobId).toBe(c.reprintPrintJobId)
  for (const patch of [{ copy: { ...v.copy, employeeId: 'OTHER' } }, { copy: { ...v.copy, reason: 'OTHER' } }, { history: { ...v.history, printJobId: 'ORIGINAL-JOB' } }, { history: { ...v.history, tableSessionId: 'SESSION-1' } }, { history: { ...v.history, totalCount: 2 } }]) expect(() => parseCancelledTransferCopyAttempts({ ...v, ...patch }, subject(), transfer(), proof(), 'ORIGINAL-JOB', c)).toThrow()
  const queued = { ...copy(), status: 'PrintQueued', attemptCount: 0, latestAttempt: null }; const selected = parseCancelledTransferCopies({ ...page(), items: [queued] }, subject(), transfer(), proof(), 'ORIGINAL-JOB').items[0]
  expect(parseCancelledTransferCopyAttempts(v, subject(), transfer(), proof(), 'ORIGINAL-JOB', selected).copy.status).toBe('Unknown')
})
it('validates all references and queries before encoded bounded pin-free GET requests', async () => {
  const { client, calls } = harness(), s = subject(), t = transfer(), p = proof(), c = parsedCopy()
  expect((await client.cancelledTransferCopies(s, t, p, 'ORIGINAL-JOB')).kind).toBe('ok'); expect((await client.cancelledTransferCopyAttempts(s, t, p, 'ORIGINAL-JOB', c)).kind).toBe('ok'); expect(calls[1].url.pathname).toContain(encodeURIComponent(c.reprintPrintJobId)); expect(calls.every(c => c.init.method === 'GET' && c.init.body === undefined && c.url.searchParams.get('limit') === '20' && !c.url.searchParams.has('pin'))).toBe(true)
  for (const q of [{ limit: 51 }, { cursor: '' }, { pin: 'PRIVATE' }]) expect((await client.cancelledTransferCopies(s, t, p, 'ORIGINAL-JOB', q)).kind).toBe('unavailable')
  expect((await client.cancelledTransferCopies({ ...s, branchId: 'OTHER' }, t, p, 'ORIGINAL-JOB')).kind).toBe('unavailable'); expect((await client.cancelledTransferCopyAttempts(s, t, p, 'ORIGINAL-JOB', { ...c, reprintPrintJobId: 'OTHER' })).kind).toBe('unavailable'); expect((await client.cancelledTransferCopies(s, t, p, c.reprintPrintJobId)).kind).toBe('unavailable'); expect(calls).toHaveLength(2)
})
it('loads copy audit and child attempts explicitly without PIN, confirmation or print controls', async () => {
  const { client, calls } = harness(), { container } = renderHistory(client); expect(calls).toHaveLength(0); fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติสำเนาใบแจ้งย้าย' })); await screen.findByText(/เหตุผลเดิม: <script>Recorded copy/); expect(container.querySelector('script')).toBeNull(); expect(calls).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติการส่งของสำเนานี้' })); await screen.findByText(/ไม่ทราบผล ห้ามส่งซ้ำเอง · COPY-ATTEMPT-1/); expect(screen.queryByRole('button', { name: /^(พิมพ์|ส่งซ้ำ|ยืนยัน|คืนเงิน)/ })).toBeNull(); expect(container.querySelector('input')).toBeNull()
})
it('distinguishes valid empty copy history from an unavailable ledger', async () => {
  const { client, state } = harness(); state.empty = true; renderHistory(client); fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติสำเนาใบแจ้งย้าย' })); await screen.findByText('ยังไม่มีสำเนาใบแจ้งย้ายที่บันทึกสำหรับงานต้นฉบับนี้'); expect(screen.queryByRole('alert')).toBeNull()
})
it.each(['error', 'malformed'] as const)('fails closed for %s and refreshes the copy source', async mode => {
  const { client, state } = harness(); state[mode] = true; renderHistory(client); fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติสำเนาใบแจ้งย้าย' })); await screen.findByRole('alert'); expect(screen.queryByText(/ผู้สั่ง RECORDED/)).toBeNull(); state[mode] = false; fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติสำเนาใบแจ้งย้าย' })); await screen.findByText(/ผู้สั่ง RECORDED-EMPLOYEE/)
})
it('keeps prior copies on duplicate continuation and permits a fresh successful traversal', async () => {
  const { client, state } = harness(); state.copies = true; const { container } = renderHistory(client); fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติสำเนาใบแจ้งย้าย' })); await screen.findByRole('button', { name: 'อ่านประวัติสำเนาเพิ่มเติม' }); state.duplicate = true; fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติสำเนาเพิ่มเติม' })); await screen.findByRole('alert'); expect(container.querySelectorAll('.cash-transfer-copies > li')).toHaveLength(20)
  state.duplicate = false; fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติสำเนาใบแจ้งย้าย' })); fireEvent.click(await screen.findByRole('button', { name: 'อ่านประวัติสำเนาเพิ่มเติม' })); await waitFor(() => expect(container.querySelectorAll('.cash-transfer-copies > li')).toHaveLength(21))
})
it('keeps prior copy attempts on duplicate continuation and refreshes only that copy', async () => {
  const { client, state } = harness(); state.attempts = true; const { container } = renderHistory(client); fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติสำเนาใบแจ้งย้าย' })); fireEvent.click(await screen.findByRole('button', { name: 'อ่านประวัติการส่งของสำเนานี้' })); await screen.findByRole('button', { name: 'อ่านประวัติการส่งสำเนาเพิ่มเติม' }); state.duplicate = true; fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติการส่งสำเนาเพิ่มเติม' })); await screen.findByRole('alert'); expect(container.querySelectorAll('.cash-copy-attempts > li')).toHaveLength(20)
  state.duplicate = false; fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติการส่งของสำเนานี้' })); fireEvent.click(await screen.findByRole('button', { name: 'อ่านประวัติการส่งสำเนาเพิ่มเติม' })); await waitFor(() => expect(container.querySelectorAll('.cash-copy-attempts > li')).toHaveLength(21))
})
it('drops an aborted copy-source read after explicit refresh', async () => {
  let release!: () => void; const hold = new Promise<void>(resolve => { release = resolve }), { client } = harness(), s = subject(), t = transfer(), p = proof()
  const read = vi.fn().mockImplementationOnce(async () => { await hold; return { kind: 'ok', value: { ...page(), items: [{ ...copy(), reason: 'OLD-SOURCE' }] } } }).mockImplementation(client.cancelledTransferCopies)
  render(<CancelledTransferCopies subject={s} transfer={t} proof={p} job="ORIGINAL-JOB" read={read} attempts={client.cancelledTransferCopyAttempts} />); fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติสำเนาใบแจ้งย้าย' })); await waitFor(() => expect(read).toHaveBeenCalledOnce()); fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติสำเนาใบแจ้งย้าย' })); await screen.findByText(/ผู้สั่ง RECORDED-EMPLOYEE/); await act(async () => { release(); await hold }); expect(screen.queryByText('เหตุผลเดิม: OLD-SOURCE')).toBeNull()
})
it('isolates a replacement reader from an obsolete owner response', async () => {
  let release!: () => void; const hold = new Promise<void>(resolve => { release = resolve }), { client } = harness(), s = subject(), t = transfer(), p = proof(), old = vi.fn(async () => { await hold; return { kind: 'notFound' as const } })
  const view = render(<CancelledTransferCopies subject={s} transfer={t} proof={p} job="ORIGINAL-JOB" read={old} attempts={client.cancelledTransferCopyAttempts} />); fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติสำเนาใบแจ้งย้าย' })); await waitFor(() => expect(old).toHaveBeenCalledOnce()); view.rerender(<CancelledTransferCopies subject={s} transfer={t} proof={p} job="ORIGINAL-JOB" read={client.cancelledTransferCopies} attempts={client.cancelledTransferCopyAttempts} />); await screen.findByText(/ผู้สั่ง RECORDED-EMPLOYEE/); await act(async () => { release(); await hold }); expect(screen.queryByRole('alert')).toBeNull()
})
it('drops child attempts after refreshing their parent copy list', async () => {
  let release!: () => void; const hold = new Promise<void>(resolve => { release = resolve }), { client } = harness(), s = subject(), t = transfer(), p = proof()
  const read = vi.fn().mockImplementationOnce(async () => { await hold; const v = child(); v.history.items = [{ ...attempt(), printAttemptId: 'OLD-CHILD' }]; return { kind: 'ok', value: v } }).mockImplementation(client.cancelledTransferCopyAttempts)
  render(<CancelledTransferCopies subject={s} transfer={t} proof={p} job="ORIGINAL-JOB" read={client.cancelledTransferCopies} attempts={read} />); fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติสำเนาใบแจ้งย้าย' })); fireEvent.click(await screen.findByRole('button', { name: 'อ่านประวัติการส่งของสำเนานี้' })); await waitFor(() => expect(read).toHaveBeenCalledOnce()); fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติสำเนาใบแจ้งย้าย' })); fireEvent.click(await screen.findByRole('button', { name: 'อ่านประวัติการส่งของสำเนานี้' })); await screen.findByText(/ไม่ทราบผล ห้ามส่งซ้ำเอง · COPY-ATTEMPT-1/); await act(async () => { release(); await hold }); expect(screen.queryByText(/OLD-CHILD/)).toBeNull()
})

it.each(['truncated', 'spuriousMore'] as const)('preserves recorded copy rows after a %s continuation', async fault => {
 const { client } = harness(), total = fault === 'truncated' ? 22 : 40, first = { ...page(), totalCount: total, items: Array.from({ length: 20 }, (_, i) => copy(i + 1)), nextCursor: 'NEXT' }, last = { ...page(), totalCount: total, items: fault === 'truncated' ? [copy(21)] : Array.from({ length: 20 }, (_, i) => copy(i + 21)), nextCursor: fault === 'truncated' ? null : 'AFTER' }
 const read = vi.fn().mockResolvedValueOnce({ kind: 'ok', value: first }).mockResolvedValueOnce({ kind: 'ok', value: last })
 const { container } = render(<CancelledTransferCopies subject={subject()} transfer={transfer()} proof={proof()} job="ORIGINAL-JOB" read={read} attempts={client.cancelledTransferCopyAttempts} />)
 fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติสำเนาใบแจ้งย้าย' })); await screen.findByRole('button', { name: 'อ่านประวัติสำเนาเพิ่มเติม' }); fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติสำเนาเพิ่มเติม' })); await screen.findByRole('alert'); expect(container.querySelectorAll('.cash-transfer-copies > li')).toHaveLength(20)
})
it.each(['truncated', 'spuriousMore'] as const)('preserves copy attempt rows after a %s continuation', async fault => {
 const { client } = harness(), total = fault === 'truncated' ? 22 : 40, first = child(), last = child()
 first.copy.attemptCount = total; last.copy.attemptCount = total
 first.history = { ...first.history, totalCount: total, items: Array.from({ length: 20 }, (_, i) => attempt(i + 1)), nextCursor: 'NEXT' }
 last.history = { ...last.history, totalCount: total, items: fault === 'truncated' ? [attempt(21)] : Array.from({ length: 20 }, (_, i) => attempt(i + 21)), nextCursor: fault === 'truncated' ? null : 'AFTER' }
 const read = vi.fn().mockResolvedValueOnce({ kind: 'ok', value: first }).mockResolvedValueOnce({ kind: 'ok', value: last })
 const { container } = render(<CancelledTransferCopies subject={subject()} transfer={transfer()} proof={proof()} job="ORIGINAL-JOB" read={client.cancelledTransferCopies} attempts={read} />)
 fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติสำเนาใบแจ้งย้าย' })); fireEvent.click(await screen.findByRole('button', { name: 'อ่านประวัติการส่งของสำเนานี้' })); await screen.findByRole('button', { name: 'อ่านประวัติการส่งสำเนาเพิ่มเติม' }); fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติการส่งสำเนาเพิ่มเติม' })); await screen.findByRole('alert'); expect(container.querySelectorAll('.cash-copy-attempts > li')).toHaveLength(20)
})

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { createOrderingClient } from '../api/orderingClient.ts'
import { parseCancelledBillDetail } from '../api/cancelledBillHistoryContracts.ts'
import { parseCancelledBillOrderDetail } from '../api/cancelledBillOrderContracts.ts'
import { parseCancelledBillPrintEvidence, parseCancelledBillPrintAttempts } from '../api/cancelledBillPrintContracts.ts'
import { CancelledBillPrintEvidence } from './CancelledBillPrintEvidence.tsx'
const identity = { serviceOrigin: 'https://branch.test', branchId: 'B', deviceId: 'D', employeeId: 'VIEWER', deviceCredential: 'v1.device', employeeSessionToken: 'v1.session' }
const id = '11111111-2222-4333-8444-555555555555', scope = { ...identity }
const subject = () => parseCancelledBillDetail({ schemaVersion: 1, branchId: 'B', observedAt: '2026-12-07T02:00:00Z', receipt: { schemaVersion: 1, branchId: 'B', deviceId: 'OLD-D', requesterEmployeeId: 'OLD-E', initiatorEmployeeId: 'OLD-E', approverEmployeeId: 'APPROVER', command: { schemaVersion: 1, commandRequestId: id, tableSessionId: 'S', expectedVersion: 1, reason: null }, tableId: 'A01', previousStatus: 'Ordering', status: 'Cancelled', historicalLineCount: 1, previousAmountDue: 0, tableVersion: 2, committedAt: '2026-12-07T01:00:00Z' }, lines: [{ orderLineId: 'LINE', sellableItemId: 'ITEM', displayName: 'Recorded', originalQuantity: 3, activeQuantity: 0, status: 'Cancelled', unitPrice: 20, masterUnitPrice: 100, fulfillmentType: 'DineIn', comment: null }] }, scope, id)
const item = (n = 1) => ({ snapshotId: 'SNAP:' + n, orderBatchId: 'BATCH-' + n, submittedRequestId: 'SUBMIT-' + n, tableSessionId: 'S', tableId: 'OLD-TABLE', productionStationId: 'KITCHEN', submittedAt: '2026-12-07T00:00:00Z', lineCount: 1, orderLineIds: ['LINE'] })
const order = (n = 1) => parseCancelledBillOrderDetail({ schemaVersion: 1, branchId: 'B', asOf: '2026-12-07T02:00:00Z', commandRequestId: id, tableSessionId: 'S', snapshot: item(n), lines: [{ orderLineId: 'LINE', lineSequence: 1, displayName: 'Original', quantity: 3, fulfillmentType: 'DineIn', comment: null, options: [] }] }, subject(), 'SNAP:' + n)
const job = () => ({ printJobId: 'JOB:1', requestId: 'SUBMIT-1', snapshotId: 'SNAP:1', productionStationId: 'KITCHEN', status: 'Unknown' as const, attemptCount: 1, createdAt: '2026-12-07T00:00:00Z', isReprint: false, originalPrintJobId: null })
const evidence = () => ({ schemaVersion: 1, branchId: 'B', asOf: '2026-12-07T02:00:00Z', commandRequestId: id, tableSessionId: 'S', snapshotId: 'SNAP:1', job: job() })
const attempt = (n = 1) => ({ printAttemptId: 'ATTEMPT:' + n, attemptNumber: n, status: 'Unknown' as const, automaticRetryAllowed: false, startedAt: '2026-12-07T00:00:00Z', firstByteAt: '2026-12-07T00:00:01Z', finishedAt: '2026-12-07T00:00:02Z' })
const page = () => ({ ...evidence(), items: [attempt()], nextCursor: null as string | null })
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } })
function harness() {
  const calls: { url: URL; init: RequestInit }[] = [], state = { mode: 'ok', pages: false }
  const client = createOrderingClient(identity, { fetch: async (input, init) => {
    const url = new URL(String(input)); calls.push({ url, init: init! }); if (state.mode === '503') return json({}, 503)
    if (url.pathname.endsWith('/print-evidence')) return json(state.mode === 'null' ? { ...evidence(), job: null } : state.mode === 'foreign' ? { ...evidence(), branchId: 'OTHER' } : evidence())
    const v = page(); if (state.mode === 'badAttempts') v.items[0].automaticRetryAllowed = true
    if (state.pages) { v.job = { ...job(), attemptCount: 21 }; v.items = url.searchParams.has('cursor') ? [attempt(state.mode === 'duplicate' ? 1 : 21)] : Array.from({ length: 20 }, (_, i) => attempt(i + 1)); v.nextCursor = url.searchParams.has('cursor') ? null : 'NEXT' }
    if (state.mode === 'empty' && url.searchParams.has('cursor')) v.items = []
    return json(v)
  } }); return { client, state, calls }
}
it('validates exact scoped original jobs and freezes detached evidence without private fields', () => {
  const raw = evidence(), value = parseCancelledBillPrintEvidence(raw, subject(), order()); raw.job.printJobId = 'CHANGED'; expect(value.job?.printJobId).toBe('JOB:1'); expect(Object.isFrozen(value.job)).toBe(true)
  for (const change of [{ branchId: 'OTHER' }, { commandRequestId: 'OTHER' }, { tableSessionId: 'OTHER' }, { snapshotId: 'OTHER' }, { pin: 'PRIVATE' }, { job: { ...job(), printerHost: 'PRIVATE' } }, { job: { ...job(), productionStationId: 'OTHER' } }, { job: { ...job(), requestId: 'OTHER' } }, { job: { ...job(), isReprint: true } }]) expect(() => parseCancelledBillPrintEvidence({ ...evidence(), ...change }, subject(), order())).toThrow()
  expect(() => parseCancelledBillPrintEvidence(evidence(), subject(), { ...order(), commandRequestId: 'OTHER' })).toThrow()
})
it('validates Unknown no-retry semantics, terminal times, counts and exact attempt fields', () => {
  const raw = page(), value = parseCancelledBillPrintAttempts(raw, subject(), order(), job(), {}); raw.items[0].printAttemptId = 'CHANGED'; expect(value.items[0].printAttemptId).toBe('ATTEMPT:1'); expect(Object.isFrozen(value.items[0])).toBe(true)
  for (const bad of [{ ...attempt(), automaticRetryAllowed: true }, { ...attempt(), finishedAt: null }, { ...attempt(), attemptNumber: 2 }, { ...attempt(), workerId: 'PRIVATE' }]) expect(() => parseCancelledBillPrintAttempts({ ...page(), items: [bad] }, subject(), order(), job(), {})).toThrow()
  for (const change of [{ items: [attempt(), attempt()] }, { job: { ...job(), createdAt: '2026-12-07T00:01:00Z' } }, { nextCursor: 'NEXT' }]) expect(() => parseCancelledBillPrintAttempts({ ...page(), ...change }, subject(), order(), job(), {})).toThrow()
})
it('uses path-encoded GET-only reads and validates subject/order/job/query before transport', async () => {
  const { client, calls } = harness(); expect((await client.cancelledBillPrintEvidence(subject(), order())).kind).toBe('ok'); expect((await client.cancelledBillPrintAttempts(subject(), order(), job())).kind).toBe('ok'); expect(calls.every(c => c.init.method === 'GET' && c.init.body === undefined && !c.url.searchParams.has('pin'))).toBe(true); expect(calls[1].url.pathname).toContain('SNAP%3A1/print-evidence/JOB%3A1/attempts')
  expect((await client.cancelledBillPrintEvidence({ ...subject(), branchId: 'OTHER' }, order())).kind).toBe('unavailable'); expect((await client.cancelledBillPrintEvidence(subject(), { ...order(), tableSessionId: 'OTHER' })).kind).toBe('unavailable'); expect((await client.cancelledBillPrintAttempts(subject(), order(), { ...job(), requestId: 'OTHER' })).kind).toBe('unavailable'); expect((await client.cancelledBillPrintAttempts(subject(), order(), job(), { cursor: '' })).kind).toBe('unavailable'); expect(calls).toHaveLength(2)
})
it('displays recorded Unknown and attempt facts with no print/retry/PIN actions', async () => {
  const { client } = harness(); const { container } = render(<CancelledBillPrintEvidence port={client} subject={subject()} order={order()} />); await screen.findByText('ครั้งที่ 1 · ไม่ทราบผล (Unknown)'); expect(screen.getByText(/สิทธิ์ retry ก่อนส่งที่บันทึก: ไม่อนุญาต/)).toBeTruthy(); expect(container.querySelector('input[type=password]')).toBeNull(); expect(screen.queryByRole('button', { name: /พิมพ์ซ้ำ|ส่งใหม่|retry|ยืนยัน PIN/ })).toBeNull()
})
it('shows missing original job without inventing success or querying attempts', async () => {
  const { client, state, calls } = harness(); state.mode = 'null'; render(<CancelledBillPrintEvidence port={client} subject={subject()} order={order()} />); await screen.findByText('ไม่พบงานพิมพ์ต้นฉบับในหลักฐานที่อ่านได้ ไม่ได้ยืนยันว่าไม่เคยส่งหรือพิมพ์สำเร็จ'); expect(calls).toHaveLength(1)
})
it.each(['503', 'foreign'])('fails closed for %s and explicitly refreshes', async mode => {
  const { client, state } = harness(); state.mode = mode; render(<CancelledBillPrintEvidence port={client} subject={subject()} order={order()} />); expect((await screen.findByRole('alert')).textContent).toContain('ยังอ่านหลักฐานงานพิมพ์ของบิลยกเลิกไม่ได้'); expect(screen.queryByText(/ยอดชำระที่บันทึก/)).toBeNull(); state.mode = 'ok'; fireEvent.click(screen.getByRole('button', { name: 'อ่านหลักฐานงานพิมพ์เดิมใหม่' })); await screen.findByText('ครั้งที่ 1 · ไม่ทราบผล (Unknown)')
})
it('keeps original job visible when the attempt source is malformed', async () => {
  const { client, state } = harness(); state.mode = 'badAttempts'; render(<CancelledBillPrintEvidence port={client} subject={subject()} order={order()} />); expect((await screen.findByRole('alert')).textContent).toContain('ยังอ่านประวัติการส่งงานนี้ไม่ได้'); expect(screen.getByText('งานต้นฉบับ JOB:1 · สถานีเดิม KITCHEN')).toBeTruthy(); expect(screen.queryByText('ครั้งที่ 1 · ไม่ทราบผล (Unknown)')).toBeNull()
})
it.each(['duplicate', 'empty'])('rejects %s continuation and retains the first page until refresh', async mode => {
  const { client, state } = harness(); state.pages = true; const { container } = render(<CancelledBillPrintEvidence port={client} subject={subject()} order={order()} />); await screen.findByRole('button', { name: 'อ่านประวัติการส่งเพิ่มเติม' }); state.mode = mode; fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติการส่งเพิ่มเติม' })); await screen.findByRole('alert'); expect(container.querySelectorAll('.cancelled-print-attempts > li')).toHaveLength(20); state.mode = 'ok'; fireEvent.click(screen.getByRole('button', { name: 'อ่านหลักฐานงานพิมพ์เดิมใหม่' })); await screen.findByRole('button', { name: 'อ่านประวัติการส่งเพิ่มเติม' }); fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติการส่งเพิ่มเติม' })); await waitFor(() => expect(container.querySelectorAll('.cancelled-print-attempts > li')).toHaveLength(21))
})
it('ignores a late attempt source after explicit refresh', async () => {
  const { client } = harness(); let release!: () => void; const hold = new Promise<void>(resolve => { release = resolve }), selected = subject(), original = order(); let first = true
  const port = { ...client, cancelledBillPrintAttempts: vi.fn(async () => { if (first) { first = false; await hold; return { kind: 'ok' as const, value: parseCancelledBillPrintAttempts({ ...page(), items: [{ ...attempt(), printAttemptId: 'OLD', status: 'Failed', firstByteAt: null, automaticRetryAllowed: true }] }, selected, original, job(), {}) } }; return { kind: 'ok' as const, value: parseCancelledBillPrintAttempts(page(), selected, original, job(), {}) } }) }
  render(<CancelledBillPrintEvidence port={port} subject={selected} order={original} />); await waitFor(() => expect(port.cancelledBillPrintAttempts).toHaveBeenCalledOnce()); fireEvent.click(screen.getByRole('button', { name: 'อ่านหลักฐานงานพิมพ์เดิมใหม่' })); await screen.findByText('ครั้งที่ 1 · ไม่ทราบผล (Unknown)'); await act(async () => { release(); await hold }); expect(screen.queryByRole('alert')).toBeNull(); expect(screen.getAllByText('ครั้งที่ 1 · ไม่ทราบผล (Unknown)')).toHaveLength(1)
})
it('discards a late job read when the owner changes', async () => {
  const { client } = harness(); let release!: () => void; const hold = new Promise<void>(resolve => { release = resolve }), selected = subject(), original = order(), delayed = { ...client, cancelledBillPrintEvidence: vi.fn(async () => { await hold; return { kind: 'ok' as const, value: parseCancelledBillPrintEvidence({ ...evidence(), job: { ...job(), status: 'PrintQueued', attemptCount: 0 } }, selected, original) } }) }
  const view = render(<CancelledBillPrintEvidence port={delayed} subject={selected} order={original} />); view.rerender(<CancelledBillPrintEvidence port={client} subject={selected} order={original} />); await screen.findByText('ครั้งที่ 1 · ไม่ทราบผล (Unknown)'); await act(async () => { release(); await hold }); expect(screen.queryByRole('alert')).toBeNull(); expect(screen.getByText('สถานะงานที่อ่าน: ไม่ทราบผล (Unknown) · จำนวนครั้งที่บันทึก 1 · อ่านเมื่อ 2026-12-07T02:00:00Z')).toBeTruthy()
})

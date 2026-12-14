import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { createOrderingClient } from '../api/orderingClient.ts'
import { normalizeCancelledBillCriteria, parseCancelledBillDetail, parseCancelledBillPage } from '../api/cancelledBillHistoryContracts.ts'
import { CancelledBillHistory } from './CancelledBillHistory.tsx'

const identity = { serviceOrigin: 'https://branch.test', branchId: 'BRANCH', deviceId: 'VIEWER-DEVICE', employeeId: 'VIEWER', deviceCredential: 'v1.device', employeeSessionToken: 'v1.session' }
const scope = { serviceOrigin: identity.serviceOrigin, branchId: identity.branchId, deviceId: identity.deviceId, employeeId: identity.employeeId }
const id = (n = 1) => '11111111-2222-4333-8444-' + String(n).padStart(12, '0')
const receipt = (n = 1) => ({ schemaVersion: 1, branchId: 'BRANCH', deviceId: 'RECORDED-DEVICE', requesterEmployeeId: 'ORIGINAL', initiatorEmployeeId: 'ORIGINAL', approverEmployeeId: 'APPROVER', command: { schemaVersion: 1, commandRequestId: id(n), tableSessionId: 'SESSION-' + n, expectedVersion: 1, reason: 'Recorded reason ' + n }, tableId: 'A01', previousStatus: 'Ordering', status: 'Cancelled', historicalLineCount: 1, previousAmountDue: 0, tableVersion: 2, committedAt: '2026-12-07T01:00:00Z' })
const line = () => ({ orderLineId: 'LINE', sellableItemId: 'ITEM', displayName: 'Recorded item', originalQuantity: 3, activeQuantity: 0, status: 'Cancelled', unitPrice: 20, masterUnitPrice: 100, fulfillmentType: 'Takeaway', comment: '<script>recorded text</script>' })
const page = (items = [receipt()], criteria = normalizeCancelledBillCriteria(), nextCursor: string | null = null) => ({ schemaVersion: 1, branchId: 'BRANCH', criteria, items, nextCursor, observedAt: '2026-12-07T02:00:00Z' })
const detail = (n = 1) => ({ schemaVersion: 1, branchId: 'BRANCH', receipt: receipt(n), lines: [line()], observedAt: '2026-12-07T02:00:00Z' })
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
function harness() {
  const calls: { url: URL; init: RequestInit }[] = [], state = { mode: 'ok', pages: false }
  const client = createOrderingClient(identity, { fetch: async (input, init) => {
    const url = new URL(String(input)); calls.push({ url, init: init! })
    if (state.mode === '503') return json({}, 503)
    if (url.pathname.endsWith('/draft-prices')) { const commandRequestId = url.pathname.split('/').at(-2)!, n = Number(commandRequestId.split('-').at(-1)); return json({ schemaVersion: 1, branchId: 'BRANCH', asOf: '2026-12-07T02:00:00Z', commandRequestId, tableSessionId: 'SESSION-' + n, items: [], nextCursor: null }) }
    if (url.pathname.endsWith('/adjustments')) { const commandRequestId = url.pathname.split('/').at(-2)!, n = Number(commandRequestId.split('-').at(-1)); return json({ schemaVersion: 1, branchId: 'BRANCH', asOf: '2026-12-07T02:00:00Z', commandRequestId, tableSessionId: 'SESSION-' + n, source: url.searchParams.get('source'), items: [], nextCursor: null }) }
    if (url.pathname.endsWith('/transfers')) { const commandRequestId = url.pathname.split('/').at(-2)!, n = Number(commandRequestId.split('-').at(-1)); return json({ schemaVersion: 1, branchId: 'BRANCH', asOf: '2026-12-07T02:00:00Z', commandRequestId, tableSessionId: 'SESSION-' + n, items: [], nextCursor: null }) }
    if (url.pathname.endsWith('/production-orders')) {
      const commandRequestId = url.pathname.split('/').at(-2)!, n = Number(commandRequestId.split('-').at(-1))
      return json({ schemaVersion: 1, branchId: 'BRANCH', asOf: '2026-12-07T02:00:00Z', commandRequestId, tableSessionId: 'SESSION-' + n, items: [], nextCursor: null })
    }
    if (url.pathname.endsWith('/events')) {
      const commandRequestId = url.pathname.split('/').at(-2)!, n = Number(commandRequestId.split('-').at(-1))
      return json({ schemaVersion: 1, branchId: 'BRANCH', asOf: '2026-12-07T02:00:00Z', commandRequestId, tableSessionId: 'SESSION-' + n, source: url.searchParams.get('source'), events: [], nextCursor: null })
    }
    if (url.pathname.endsWith('/cancelled-bills')) {
      const criteria = normalizeCancelledBillCriteria({ tableId: url.searchParams.get('tableId'), tableSessionId: url.searchParams.get('tableSessionId'), commandRequestId: url.searchParams.get('commandRequestId'), limit: Number(url.searchParams.get('limit')), ...(url.searchParams.has('businessDate') ? { businessDate: url.searchParams.get('businessDate') === 'Today' ? '2026-12-07' : url.searchParams.get('businessDate')! } : {}) })
      const items = state.pages ? url.searchParams.has('cursor') ? [receipt(state.mode === 'duplicate' ? 1 : 21)] : Array.from({ length: 20 }, (_, n) => receipt(n + 1)) : criteria.tableId && criteria.tableId !== 'A01' ? [] : [receipt()]
      return json({ ...page(items, criteria, state.pages && !url.searchParams.has('cursor') ? 'NEXT' : null), ...(state.mode === 'midnight' && url.searchParams.has('cursor') ? { observedAt: '2026-12-08T02:00:00Z' } : {}), ...(state.mode === 'dateMismatch' && url.searchParams.has('cursor') ? { criteria: { ...criteria, businessDate: '2026-12-08' } } : {}), ...(state.mode === 'foreign' ? { branchId: 'OTHER' } : {}), ...(state.mode === 'mismatch' ? { criteria: { ...criteria, tableId: 'OTHER' } } : {}) })
    }
    const n = Number(url.pathname.split('/').at(-1)!.split('-').at(-1)); return json({ ...detail(n), ...(state.mode === 'wrongDetail' ? { receipt: { ...receipt(n), approverEmployeeId: 'CHANGED' } } : {}) })
  } })
  return { client, calls, state }
}
it('binds branch-wide immutable receipts to exact criteria without inheriting requester ownership', () => {
  const parsed = parseCancelledBillPage(page(), scope, normalizeCancelledBillCriteria()); expect(parsed.items[0].requesterEmployeeId).toBe('ORIGINAL'); expect(Object.isFrozen(parsed.items[0].command)).toBe(true); expect(Object.isFrozen(parsed.items)).toBe(true)
  for (const changed of [{ branchId: 'OTHER' }, { schemaVersion: 2 }, { pin: 'PRIVATE' }, { nextCursor: 'bad=' }, { observedAt: 'bad' }, { criteria: { ...normalizeCancelledBillCriteria(), tableId: 'A02' } }, { items: [receipt(), receipt()] }]) expect(() => parseCancelledBillPage({ ...page(), ...changed }, scope, normalizeCancelledBillCriteria())).toThrow()
  for (const changed of [{ limit: 0 }, { limit: 51 }, { tableId: ' padded ' }, { tableSessionId: '' }, { commandRequestId: 'bad' }, { branchId: 'OTHER' }]) expect(() => normalizeCancelledBillCriteria(changed)).toThrow()
})
it('rejects wrong detail identity, count, duplicates, live quantities, malformed prices and extra private fields', () => {
  expect(Object.isFrozen(parseCancelledBillDetail(detail(), scope, id()).lines[0])).toBe(true)
  for (const changed of [{ branchId: 'OTHER' }, { lines: [] }, { receipt: receipt(2) }, { pin: 'PRIVATE' }, { observedAt: 'bad' }, { lines: [{ ...line(), activeQuantity: 1 }] }, { lines: [{ ...line(), unitPrice: -1 }] }, { lines: [{ ...line(), unitPrice: Infinity }] }, { lines: [{ ...line(), pin: 'PRIVATE' }] }]) expect(() => parseCancelledBillDetail({ ...detail(), ...changed }, scope, id())).toThrow()
})
it('uses authenticated read-only no-store GETs without PIN, audit, approval or local storage', async () => {
  const h = harness(); await h.client.cancelledBills(); await h.client.cancelledBillDetail(id()); expect(h.calls).toHaveLength(2)
  for (const call of h.calls) { expect(call.init.method).toBe('GET'); expect(call.init.body).toBeUndefined(); expect(call.init.cache).toBe('no-store'); expect(call.init.credentials).toBe('omit'); expect(new Headers(call.init.headers).get('authorization')).toBeTruthy(); expect(call.url.searchParams.has('pin')).toBe(false) }
})
it.each(['503', 'foreign', 'mismatch'])('fails closed on %s history responses and never exposes stale results', async mode => {
  const h = harness(); h.state.mode = mode; render(<CancelledBillHistory port={h.client} scopeKey="one" />); await screen.findByText('อ่านประวัติบิลยกเลิกไม่ได้ กรุณาอ่านใหม่'); expect(screen.queryByRole('button', { name: 'ดูบิลยกเลิก ' + id() })).toBeNull()
})
it('displays captured actors, reason, prices and escaped text without mutation or print controls', async () => {
  const h = harness(); render(<CancelledBillHistory port={h.client} scopeKey="one" />); fireEvent.click(await screen.findByRole('button', { name: 'ดูบิลยกเลิก ' + id() })); const panel = await screen.findByRole('region', { name: 'รายละเอียดบิลยกเลิก' }); await within(panel).findByText('Recorded item'); expect(within(panel).getByText(/ราคาสินค้าที่บันทึก 20.00 · Master 100.00/)).toBeDefined(); expect(within(panel).getByText('หมายเหตุ: <script>recorded text</script>')).toBeDefined(); expect(panel.querySelector('script')).toBeNull(); expect(screen.queryByLabelText(/PIN/)).toBeNull(); expect(h.calls.every(call => call.init.method === 'GET')).toBe(true)
})
it('keeps edited criteria separate until explicit search and starts fresh when clearing or refreshing', async () => {
  const h = harness(); render(<CancelledBillHistory port={h.client} scopeKey="one" />); await screen.findByRole('button', { name: 'ดูบิลยกเลิก ' + id() }); await userEvent.type(screen.getByLabelText('รหัสโต๊ะตอนยกเลิก'), 'A02'); expect(h.calls).toHaveLength(1); expect(screen.getByText('ตัวกรองบิลยกเลิกยังไม่ถูกใช้ ผลลัพธ์ยังเป็นเงื่อนไขเดิม')).toBeDefined()
  fireEvent.submit(screen.getByRole('form', { name: 'ค้นหาบิลยกเลิก' })); await screen.findByText('ไม่พบบิลยกเลิกตามเงื่อนไข'); expect(h.calls.at(-1)!.url.searchParams.get('tableId')).toBe('A02'); fireEvent.click(screen.getByRole('button', { name: 'ล้างตัวกรองบิลยกเลิก' })); await screen.findByRole('button', { name: 'ดูบิลยกเลิก ' + id() }); expect(h.calls.at(-1)!.url.searchParams.has('cursor')).toBe(false)
})
it('appends validated pages and rejects duplicate identities without replacing previously proven rows', async () => {
  const h = harness(); h.state.pages = true; render(<CancelledBillHistory port={h.client} scopeKey="one" />); fireEvent.click(await screen.findByRole('button', { name: 'อ่านบิลยกเลิกหน้าถัดไป' })); await screen.findByRole('button', { name: 'ดูบิลยกเลิก ' + id(21) }); expect(h.calls[1].url.searchParams.get('cursor')).toBe('NEXT'); expect(screen.getAllByRole('button', { name: /^ดูบิลยกเลิก / })).toHaveLength(21)
})
it('keeps existing rows and blocks further pagination on a repeated row', async () => {
  const h = harness(); h.state.pages = true; h.state.mode = 'duplicate'; render(<CancelledBillHistory port={h.client} scopeKey="one" />); fireEvent.click(await screen.findByRole('button', { name: 'อ่านบิลยกเลิกหน้าถัดไป' })); await screen.findByText('อ่านหน้าถัดไปไม่ได้ คงผลเดิมไว้ กรุณาอ่านประวัติใหม่'); expect(screen.getAllByRole('button', { name: /^ดูบิลยกเลิก / })).toHaveLength(20); expect((screen.getByRole('button', { name: 'อ่านบิลยกเลิกหน้าถัดไป' }) as HTMLButtonElement).disabled).toBe(true)
})
it('rejects a detail receipt changed from the selected immutable list item', async () => {
  const h = harness(); h.state.mode = 'wrongDetail'; render(<CancelledBillHistory port={h.client} scopeKey="one" />); fireEvent.click(await screen.findByRole('button', { name: 'ดูบิลยกเลิก ' + id() })); await screen.findByText('อ่านหลักฐานบิลยกเลิกไม่ได้ กรุณาค้นหาใหม่'); expect(screen.queryByText('Recorded item')).toBeNull()
})
it('ignores late list results after switching owner and does not leak old detail into the replacement scope', async () => {
  const h = harness(); let resolve!: (value: Awaited<ReturnType<typeof h.client.cancelledBills>>) => void; const pending = new Promise<Awaited<ReturnType<typeof h.client.cancelledBills>>>(done => { resolve = done }); vi.spyOn(h.client, 'cancelledBills').mockImplementation(() => pending)
  const view = render(<CancelledBillHistory port={h.client} scopeKey="one" />), other = harness(); other.state.mode = '503'; view.rerender(<CancelledBillHistory port={other.client} scopeKey="other" />); await screen.findByText('อ่านประวัติบิลยกเลิกไม่ได้ กรุณาอ่านใหม่'); await act(async () => { resolve(parseCancelledBillPage(page(), scope, normalizeCancelledBillCriteria())); await pending }); expect(screen.queryByRole('button', { name: 'ดูบิลยกเลิก ' + id() })).toBeNull()
})
it('ignores a closed detail request arriving late', async () => {
  const h = harness(); let resolve!: (value: Awaited<ReturnType<typeof h.client.cancelledBillDetail>>) => void; const pending = new Promise<Awaited<ReturnType<typeof h.client.cancelledBillDetail>>>(done => { resolve = done }); vi.spyOn(h.client, 'cancelledBillDetail').mockImplementation(() => pending)
  render(<CancelledBillHistory port={h.client} scopeKey="one" />); fireEvent.click(await screen.findByRole('button', { name: 'ดูบิลยกเลิก ' + id() })); fireEvent.click(await screen.findByRole('button', { name: 'ปิดรายละเอียดบิลยกเลิก' })); await act(async () => { resolve(parseCancelledBillDetail(detail(), scope, id())); await pending }); expect(screen.queryByRole('region', { name: 'รายละเอียดบิลยกเลิก' })).toBeNull()
})

it('resolves Today from Branch time, omits legacy date criteria and rejects unpinned Today continuation before transport', async () => {
 const h = harness(), result = await h.client.cancelledBills({ businessDate: 'Today' }); expect(result.criteria.businessDate).toBe('2026-12-07'); expect(h.calls[0].url.searchParams.get('businessDate')).toBe('Today')
 expect((await h.client.cancelledBills()).criteria.businessDate).toBeUndefined(); expect(h.calls[1].url.searchParams.has('businessDate')).toBe(false)
 await expect(h.client.cancelledBills({ businessDate: 'Today' }, 'NEXT')).rejects.toThrow(); expect(h.calls).toHaveLength(2)
})
it('validates calendar dates and returned captured timestamps against the exact Bangkok day', () => {
 const criteria = normalizeCancelledBillCriteria({ businessDate: '2026-11-13' }), good = { ...receipt(), committedAt: '2026-11-12T17:00:00Z' }
 expect(parseCancelledBillPage(page([good], criteria), scope, criteria).items).toHaveLength(1)
 for (const time of ['2026-11-12T16:59:59.9999999Z', '2026-11-13T17:00:00Z']) expect(() => parseCancelledBillPage(page([{ ...good, committedAt: time }], criteria), scope, criteria)).toThrow()
 for (const businessDate of ['', 'today', '2026-02-30', '2026-1-01']) expect(() => normalizeCancelledBillCriteria({ businessDate })).toThrow()
 expect(() => parseCancelledBillPage(page([], criteria), scope, normalizeCancelledBillCriteria({ businessDate: 'Today' }))).toThrow()
})
it('defaults UI to Today, applies All and exact-date filters explicitly, and clears back to Branch Today', async () => {
 const h = harness(); render(<CancelledBillHistory port={h.client} scopeKey="date" />); await screen.findByText('วันธุรกิจที่ใช้: 2026-12-07 · เวลาสาขา Asia/Bangkok'); expect(h.calls[0].url.searchParams.get('businessDate')).toBe('Today')
 fireEvent.change(screen.getByLabelText('ช่วงวันของบิลยกเลิก'), { target: { value: 'All' } }); expect(h.calls).toHaveLength(1); fireEvent.click(screen.getByRole('button', { name: 'ค้นหาบิลยกเลิก' })); await screen.findByText('วันธุรกิจที่ใช้: ทุกวัน · เวลาสาขา Asia/Bangkok'); expect(h.calls.at(-1)!.url.searchParams.has('businessDate')).toBe(false)
 fireEvent.change(screen.getByLabelText('ช่วงวันของบิลยกเลิก'), { target: { value: 'Date' } }); fireEvent.change(screen.getByLabelText('วันธุรกิจบิลยกเลิก'), { target: { value: '2026-12-07' } }); fireEvent.click(screen.getByRole('button', { name: 'ค้นหาบิลยกเลิก' })); await screen.findByText('วันธุรกิจที่ใช้: 2026-12-07 · เวลาสาขา Asia/Bangkok'); expect(h.calls.at(-1)!.url.searchParams.get('businessDate')).toBe('2026-12-07')
 fireEvent.click(screen.getByRole('button', { name: 'ล้างตัวกรองบิลยกเลิก' })); await screen.findByText('วันธุรกิจที่ใช้: 2026-12-07 · เวลาสาขา Asia/Bangkok'); expect(h.calls.at(-1)!.url.searchParams.get('businessDate')).toBe('Today')
})
it.each(['midnight', 'dateMismatch'])('pins resolved date and handles %s continuation without broadening or replacing prior rows', async mode => {
 const h = harness(); h.state.pages = true; h.state.mode = mode; render(<CancelledBillHistory port={h.client} scopeKey="pin" />); fireEvent.click(await screen.findByRole('button', { name: 'อ่านบิลยกเลิกหน้าถัดไป' })); expect(h.calls.at(-1)!.url.searchParams.get('businessDate')).toBe('2026-12-07')
 if (mode === 'midnight') { await screen.findByRole('button', { name: 'ดูบิลยกเลิก ' + id(21) }); expect(screen.getAllByRole('button', { name: /^ดูบิลยกเลิก / })).toHaveLength(21) }
 else { await screen.findByText('อ่านหน้าถัดไปไม่ได้ คงผลเดิมไว้ กรุณาอ่านประวัติใหม่'); expect(screen.getAllByRole('button', { name: /^ดูบิลยกเลิก / })).toHaveLength(20) }
})
it('rejects an empty specific date locally and retains the previous applied result', async () => {
 const h = harness(); render(<CancelledBillHistory port={h.client} scopeKey="invalid-date" />); await screen.findByRole('button', { name: 'ดูบิลยกเลิก ' + id() }); fireEvent.change(screen.getByLabelText('ช่วงวันของบิลยกเลิก'), { target: { value: 'Date' } }); fireEvent.click(screen.getByRole('button', { name: 'ค้นหาบิลยกเลิก' })); await screen.findByText('ตรวจวันธุรกิจ รหัสโต๊ะ รอบโต๊ะ หรือคำขอยกเลิกก่อนค้นหา'); expect(h.calls).toHaveLength(1)
})
it('discards a delayed Today list after an All-date query replaces it', async () => {
 const h = harness(); let release!: () => void; const hold = new Promise<void>(resolve => { release = resolve }), read = vi.fn().mockImplementationOnce(async () => { await hold; return page([receipt()], normalizeCancelledBillCriteria({ businessDate: '2026-12-07' })) }).mockResolvedValue(page([receipt(2)]))
 render(<CancelledBillHistory port={{ ...h.client, cancelledBills: read }} scopeKey="late-date" />); fireEvent.change(screen.getByLabelText('ช่วงวันของบิลยกเลิก'), { target: { value: 'All' } }); fireEvent.click(screen.getByRole('button', { name: 'ค้นหาบิลยกเลิก' })); await screen.findByRole('button', { name: 'ดูบิลยกเลิก ' + id(2) }); await act(async () => { release(); await hold }); expect(screen.queryByRole('button', { name: 'ดูบิลยกเลิก ' + id() })).toBeNull()
})

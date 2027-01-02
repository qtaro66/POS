import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { createOrderingClient } from '../api/orderingClient.ts'
import { CancelledHistoryReadInterrupted, normalizeCancelledBillCriteria, parseCancelledBillDetail, parseCancelledBillPage } from '../api/cancelledBillHistoryContracts.ts'
import { CancelledBillHistory } from './CancelledBillHistory.tsx'

const identity = { serviceOrigin: 'https://branch.test', branchId: 'BRANCH', deviceId: 'VIEWER-DEVICE', employeeId: 'VIEWER', deviceCredential: 'v1.device', employeeSessionToken: 'v1.session' }
const scope = { serviceOrigin: identity.serviceOrigin, branchId: identity.branchId, deviceId: identity.deviceId, employeeId: identity.employeeId }
const id = (n = 1) => '11111111-2222-4333-8444-' + String(n).padStart(12, '0')
const receipt = (n = 1) => ({ schemaVersion: 1, branchId: 'BRANCH', deviceId: 'RECORDED-DEVICE', requesterEmployeeId: 'ORIGINAL', initiatorEmployeeId: 'ORIGINAL', approverEmployeeId: 'APPROVER', command: { schemaVersion: 1, commandRequestId: id(n), tableSessionId: 'SESSION-' + n, expectedVersion: 1, reason: 'Recorded reason ' + n }, tableId: 'A01', previousStatus: 'Ordering', status: 'Cancelled', historicalLineCount: 1, previousAmountDue: 0, tableVersion: 2, committedAt: '2026-12-07T01:00:00Z' })
const line = () => ({ orderLineId: 'LINE', sellableItemId: 'ITEM', displayName: 'Recorded item', originalQuantity: 3, activeQuantity: 0, status: 'Cancelled', unitPrice: 20, masterUnitPrice: 100, fulfillmentType: 'Takeaway', comment: '<script>recorded text</script>' })
const page = (items = [receipt()], criteria = normalizeCancelledBillCriteria(), nextCursor: string | null = null) => ({ schemaVersion: 1, branchId: 'BRANCH', criteria, items, nextCursor, observedAt: '2026-12-07T02:00:00Z' })
const detail = (n = 1) => ({ schemaVersion: 1, branchId: 'BRANCH', receipt: receipt(n), lines: [line()], observedAt: '2026-12-07T02:00:00Z' })
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
function harness(holdPanels?: Promise<void>) {
  const calls: { url: URL; init: RequestInit }[] = [], state = { mode: 'ok', pages: false }
  const client = createOrderingClient(identity, { fetch: async (input, init) => {
    const url = new URL(String(input)); calls.push({ url, init: init! })
    if (holdPanels && url.pathname.includes('/cancelled-bills/' + id() + '/')) await holdPanels
    if (state.mode === '503') return json({}, 503)
    if (url.pathname.endsWith('/draft-prices')) { const commandRequestId = url.pathname.split('/').at(-2)!, n = Number(commandRequestId.split('-').at(-1)); return json({ schemaVersion: 1, branchId: 'BRANCH', asOf: '2026-12-07T02:00:00Z', commandRequestId, tableSessionId: 'SESSION-' + n, items: [], nextCursor: null }) }
    if (url.pathname.endsWith('/adjustments')) { const commandRequestId = url.pathname.split('/').at(-2)!, n = Number(commandRequestId.split('-').at(-1)); return json({ schemaVersion: 1, branchId: 'BRANCH', asOf: '2026-12-07T02:00:00Z', commandRequestId, tableSessionId: 'SESSION-' + n, source: url.searchParams.get('source'), items: [], nextCursor: null }) }
    if (url.pathname.endsWith('/transfers')) { const commandRequestId = url.pathname.split('/').at(-2)!, n = Number(commandRequestId.split('-').at(-1)); return json({ schemaVersion: 1, branchId: 'BRANCH', asOf: '2026-12-07T02:00:00Z', commandRequestId, tableSessionId: 'SESSION-' + n, items: [], nextCursor: null }) }
    if (url.pathname.endsWith('/production-orders')) {
      const orderLineId = url.searchParams.get('orderLineId')
      const criteria = orderLineId && state.mode !== 'missingLineCriteria'
        ? { orderLineId, productionStationId: null, orderBatchId: null, limit: 20 } : undefined
      const commandRequestId = url.pathname.split('/').at(-2)!, n = Number(commandRequestId.split('-').at(-1))
      return json({ schemaVersion: 1, branchId: 'BRANCH', asOf: '2026-12-07T02:00:00Z', commandRequestId, tableSessionId: 'SESSION-' + n, criteria, items: [], nextCursor: null })
    }
    if (url.pathname.endsWith('/events')) {
      const commandRequestId = url.pathname.split('/').at(-2)!, n = Number(commandRequestId.split('-').at(-1))
      return json({ schemaVersion: 1, branchId: 'BRANCH', asOf: '2026-12-07T02:00:00Z', commandRequestId, tableSessionId: 'SESSION-' + n, source: url.searchParams.get('source'), events: [], nextCursor: null })
    }
    if (url.pathname.endsWith('/cancelled-bills')) {
      const criteria = normalizeCancelledBillCriteria({ tableId: url.searchParams.get('tableId'), tableSessionId: url.searchParams.get('tableSessionId'), commandRequestId: url.searchParams.get('commandRequestId'), limit: Number(url.searchParams.get('limit')), ...Object.fromEntries(['requesterEmployeeId', 'approverEmployeeId', 'reasonContains'].filter(key => url.searchParams.has(key)).map(key => [key, url.searchParams.get(key)!])), ...(url.searchParams.has('businessDate') ? { businessDate: url.searchParams.get('businessDate') === 'Today' ? '2026-12-07' : url.searchParams.get('businessDate')! } : {}) })
      const items = criteria.requesterEmployeeId && criteria.requesterEmployeeId !== 'ORIGINAL' || criteria.approverEmployeeId && criteria.approverEmployeeId !== 'APPROVER' || criteria.reasonContains && !receipt().command.reason.includes(criteria.reasonContains) ? [] : state.pages ? url.searchParams.has('cursor') ? [receipt(state.mode === 'duplicate' ? 1 : 21)] : Array.from({ length: 20 }, (_, n) => receipt(n + 1)) : criteria.tableId && criteria.tableId !== 'A01' ? [] : [receipt()]
      return json({ ...page(items, criteria, state.pages && !url.searchParams.has('cursor') ? 'NEXT' : null), ...(state.mode === 'midnight' && url.searchParams.has('cursor') ? { observedAt: '2026-12-08T02:00:00Z' } : {}), ...(state.mode === 'auditMismatch' && url.searchParams.has('cursor') ? { criteria: { ...criteria, requesterEmployeeId: 'FOREIGN' } } : {}), ...(state.mode === 'dateMismatch' && url.searchParams.has('cursor') ? { criteria: { ...criteria, businessDate: '2026-12-08' } } : {}), ...(state.mode === 'foreign' ? { branchId: 'OTHER' } : {}), ...(state.mode === 'mismatch' ? { criteria: { ...criteria, tableId: 'OTHER' } } : {}) })
    }
    const n = Number(url.pathname.split('/').at(-1)!.split('-').at(-1)); return json({ ...detail(n), ...(state.mode === 'wrongDetail' ? { receipt: { ...receipt(n), approverEmployeeId: 'CHANGED' } } : {}) })
  } })
  return { client, calls, state }
}
function linkedCancellation() {
  const target = parseCancelledBillDetail(detail(), scope, id()).receipt
  const criteria = normalizeCancelledBillCriteria({ tableId: target.tableId, tableSessionId: target.command.tableSessionId,
    commandRequestId: id(), businessDate: '2026-12-07' })
  const first = parseCancelledBillPage(page([receipt()], criteria), scope, criteria)
  const port = {
    cancelledBills: vi.fn<ReturnType<typeof createOrderingClient>['cancelledBills']>().mockResolvedValue(first),
    cancelledBillDetail: vi.fn<ReturnType<typeof createOrderingClient>['cancelledBillDetail']>().mockResolvedValue(parseCancelledBillDetail(detail(), scope, id())),
  }
  return { target, criteria, first, port }
}

it.each([
  ['wrong branch', { branchId: 'OTHER' }],
  ['other request', { items: [receipt(2)] }],
  ['changed approver', { items: [{ ...receipt(), approverEmployeeId: 'OTHER' }] }],
  ['changed reason', { items: [{ ...receipt(), command: { ...receipt().command, reason: null } }] }],
  ['changed time', { items: [{ ...receipt(), committedAt: '2026-12-07T01:05:00Z' }] }],
  ['wrong filters', { criteria: normalizeCancelledBillCriteria() }],
  ['no result', { items: [] }],
  ['ambiguous', { items: [receipt(), receipt(2)] }],
  ['incomplete', { nextCursor: 'NEXT' }],
] as const)('withholds a linked cancellation on %s and verifies the same query on refresh', async (_, changes) => {
  const { target, port, criteria, first } = linkedCancellation()
  port.cancelledBills.mockResolvedValueOnce({ ...first, ...changes } as typeof first)
  render(<CancelledBillHistory port={port} scopeKey="one" target={target} />)
  await screen.findByText(/ยังยืนยันบิลที่ยกเลิกไม่ได้/)
  expect(screen.queryByRole('button', { name: /^ดูบิลยกเลิก / })).toBeNull()
  expect(port.cancelledBillDetail).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติบิลยกเลิกใหม่' }))
  await screen.findByText('Recorded item')
  expect(port.cancelledBills.mock.calls.map(call => call[0])).toEqual([criteria, criteria])
  expect(port.cancelledBillDetail).toHaveBeenCalledExactlyOnceWith(id(), expect.any(AbortSignal))
})

it('links the Branch calendar day at midnight and sends only the exact identifiers without PIN or audit text', async () => {
  const h = harness(), { target } = linkedCancellation()
  const atMidnight = { ...target, committedAt: '2026-12-06T17:00:00Z' }
  const port = { cancelledBills: h.client.cancelledBills, cancelledBillDetail: h.client.cancelledBillDetail }
  render(<CancelledBillHistory port={port} scopeKey="one" target={atMidnight} />)
  await screen.findByText(/ยังยืนยันบิลที่ยกเลิกไม่ได้/)
  expect(h.calls).toHaveLength(1)
  expect(h.calls[0].init.method).toBe('GET')
  expect(Object.fromEntries(h.calls[0].url.searchParams)).toEqual({ businessDate: '2026-12-07', limit: '20',
    commandRequestId: id(), tableId: 'A01', tableSessionId: 'SESSION-1' })
  expect(screen.getByDisplayValue('2026-12-07')).toBeDefined()
})

it('keeps a draft and focus on delayed reads, then detaches the link on explicit search and reset', async () => {
  const { target, port, first } = linkedCancellation()
  let release!: () => void
  port.cancelledBills.mockReturnValueOnce(new Promise(resolve => { release = () => resolve(first) }))
  render(<CancelledBillHistory port={port} scopeKey="one" target={target} />)
  const input = screen.getByLabelText('รหัสโต๊ะตอนยกเลิก')
  input.focus()
  fireEvent.change(input, { target: { value: 'A02' } })
  await act(async () => release())
  expect(screen.getByText('Recorded item')).toBeDefined()
  expect(document.activeElement).toBe(input)
  expect(input).toHaveProperty('value', 'A02')
  fireEvent.click(screen.getByRole('button', { name: 'ปิดรายละเอียดบิลยกเลิก' }))
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'ดูบิลยกเลิก ' + id() }))
  fireEvent.click(screen.getByRole('button', { name: 'คืนค่าตัวกรองบิลยกเลิกที่ใช้ค้นหา' }))
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'ค้นหาบิลยกเลิก' })))
  expect(screen.queryByText(/เปิดจากผลยกเลิกบิล/)).toBeNull()
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'ล้างตัวกรองบิลยกเลิก' })))
  expect(port.cancelledBills.mock.calls[2][0]).toEqual(normalizeCancelledBillCriteria({ businessDate: 'Today' }))
  expect(port.cancelledBillDetail).toHaveBeenCalledOnce()
})

it('discards a late linked list when the workspace changes owners', async () => {
  const { target, port, first } = linkedCancellation()
  let release!: () => void
  port.cancelledBills.mockReturnValueOnce(new Promise(resolve => { release = () => resolve(first) }))
  const view = render(<CancelledBillHistory port={port} scopeKey="one" target={target} />)
  port.cancelledBills.mockResolvedValueOnce({ ...first, items: [] })
  view.rerender(<CancelledBillHistory port={port} scopeKey="two" />)
  await act(async () => release())
  expect(port.cancelledBills.mock.calls[0][2]?.aborted).toBe(true)
  expect(port.cancelledBills.mock.calls[1][0]).toEqual(normalizeCancelledBillCriteria({ businessDate: 'Today' }))
  expect(screen.queryByDisplayValue(id())).toBeNull()
  expect(port.cancelledBillDetail).not.toHaveBeenCalled()
})

it('keeps a conflicting detail branch out of a linked result', async () => {
  const { port, target } = linkedCancellation()
  port.cancelledBillDetail.mockResolvedValueOnce({ ...parseCancelledBillDetail(detail(), scope, id()), branchId: 'OTHER' })
  render(<CancelledBillHistory port={port} scopeKey="one" target={target} />)
  await screen.findByText('อ่านหลักฐานบิลยกเลิกไม่ได้ กรุณาค้นหาใหม่')
  expect(screen.queryByText('Recorded item')).toBeNull()
})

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
 const h = harness(); render(<CancelledBillHistory port={h.client} scopeKey="invalid-date" />); await screen.findByRole('button', { name: 'ดูบิลยกเลิก ' + id() }); fireEvent.change(screen.getByLabelText('ช่วงวันของบิลยกเลิก'), { target: { value: 'Date' } }); fireEvent.click(screen.getByRole('button', { name: 'ค้นหาบิลยกเลิก' })); await screen.findByText('ตรวจวันธุรกิจ รหัสค้นหา และข้อความเหตุผลก่อนค้นหา'); expect(h.calls).toHaveLength(1)
})
it('discards a delayed Today list after an All-date query replaces it', async () => {
 const h = harness(); let release!: () => void; const hold = new Promise<void>(resolve => { release = resolve }), read = vi.fn().mockImplementationOnce(async () => { await hold; return page([receipt()], normalizeCancelledBillCriteria({ businessDate: '2026-12-07' })) }).mockResolvedValue(page([receipt(2)]))
 render(<CancelledBillHistory port={{ ...h.client, cancelledBills: read }} scopeKey="late-date" />); fireEvent.change(screen.getByLabelText('ช่วงวันของบิลยกเลิก'), { target: { value: 'All' } }); fireEvent.click(screen.getByRole('button', { name: 'ค้นหาบิลยกเลิก' })); await screen.findByRole('button', { name: 'ดูบิลยกเลิก ' + id(2) }); await act(async () => { release(); await hold }); expect(screen.queryByRole('button', { name: 'ดูบิลยกเลิก ' + id() })).toBeNull()
})

it('binds original audit IDs and literal reason metadata and rejects a mismatching captured receipt', () => {
 const criteria = normalizeCancelledBillCriteria({ requesterEmployeeId: 'ORIGINAL', approverEmployeeId: 'APPROVER', reasonContains: '%_' }), r = { ...receipt(), command: { ...receipt().command, reason: 'เหตุผล %_ <script>เดิม</script>' } }
 const v = parseCancelledBillPage(page([r], criteria), scope, criteria); expect(v.criteria).toEqual(criteria); expect(Object.isFrozen(v.criteria)).toBe(true)
 for (const item of [{ ...r, approverEmployeeId: 'OTHER' }, { ...r, command: { ...r.command, reason: 'not a wildcard match' } }]) expect(() => parseCancelledBillPage(page([item], criteria), scope, criteria)).toThrow()
 for (const patch of [{ requesterEmployeeId: '' }, { requesterEmployeeId: ' padded ' }, { approverEmployeeId: 'A'.repeat(129) }, { reasonContains: '' }, { reasonContains: 'A'.repeat(501) }, { reasonContains: 'bad\ntext' }]) expect(() => normalizeCancelledBillCriteria(patch)).toThrow()
})
it('preserves the old omitted audit shape and validates new query references before pin-free GET transport', async () => {
 const h = harness(); const old = await h.client.cancelledBills(); expect(Object.keys(old.criteria)).toEqual(['tableId', 'tableSessionId', 'commandRequestId', 'limit'])
 const value = await h.client.cancelledBills({ requesterEmployeeId: 'ORIGINAL', approverEmployeeId: 'APPROVER', reasonContains: 'Recorded' }); expect(value.items).toHaveLength(1); const q = h.calls.at(-1)!.url.searchParams; expect(q.get('requesterEmployeeId')).toBe('ORIGINAL'); expect(q.get('approverEmployeeId')).toBe('APPROVER'); expect(q.get('reasonContains')).toBe('Recorded')
 await expect(h.client.cancelledBills({ reasonContains: 'A'.repeat(501) })).rejects.toThrow(); expect(h.calls).toHaveLength(2); expect(h.calls.every(c => c.init.method === 'GET' && c.init.body === undefined && !c.url.searchParams.has('pin'))).toBe(true)
})
it('applies edited audit fields explicitly with Today and clears all filters without retaining old IDs', async () => {
 const h = harness(); render(<CancelledBillHistory port={h.client} scopeKey="audit-filter" />); await screen.findByRole('button', { name: 'ดูบิลยกเลิก ' + id() })
 fireEvent.change(screen.getByLabelText('รหัสผู้ทำรายการบิลยกเลิก'), { target: { value: 'ORIGINAL' } }); fireEvent.change(screen.getByLabelText('รหัสผู้อนุมัติบิลยกเลิก'), { target: { value: 'APPROVER' } }); fireEvent.change(screen.getByLabelText('ค้นในเหตุผลเดิม (ตรงตัว)'), { target: { value: 'Recorded' } }); expect(h.calls).toHaveLength(1)
 fireEvent.click(screen.getByRole('button', { name: 'ค้นหาบิลยกเลิก' })); await screen.findByRole('button', { name: 'ดูบิลยกเลิก ' + id() }); expect(h.calls.at(-1)!.url.searchParams.get('businessDate')).toBe('Today'); expect(h.calls.at(-1)!.url.searchParams.get('reasonContains')).toBe('Recorded')
 fireEvent.click(screen.getByRole('button', { name: 'ล้างตัวกรองบิลยกเลิก' })); await screen.findByRole('button', { name: 'ดูบิลยกเลิก ' + id() }); expect((screen.getByLabelText('รหัสผู้ทำรายการบิลยกเลิก') as HTMLInputElement).value).toBe(''); expect((screen.getByLabelText('รหัสผู้อนุมัติบิลยกเลิก') as HTMLInputElement).value).toBe(''); expect(h.calls.at(-1)!.url.searchParams.has('reasonContains')).toBe(false)
})
it.each(['midnight', 'auditMismatch'])('pins all original audit criteria through %s continuation', async mode => {
 const h = harness(); h.state.pages = true; h.state.mode = mode; render(<CancelledBillHistory port={h.client} scopeKey="audit-page" />); await screen.findByRole('button', { name: 'อ่านบิลยกเลิกหน้าถัดไป' }); fireEvent.change(screen.getByLabelText('รหัสผู้ทำรายการบิลยกเลิก'), { target: { value: 'ORIGINAL' } }); fireEvent.change(screen.getByLabelText('รหัสผู้อนุมัติบิลยกเลิก'), { target: { value: 'APPROVER' } }); fireEvent.change(screen.getByLabelText('ค้นในเหตุผลเดิม (ตรงตัว)'), { target: { value: 'Recorded' } }); fireEvent.click(screen.getByRole('button', { name: 'ค้นหาบิลยกเลิก' })); fireEvent.click(await screen.findByRole('button', { name: 'อ่านบิลยกเลิกหน้าถัดไป' })); const q = h.calls.at(-1)!.url.searchParams; expect(q.get('businessDate')).toBe('2026-12-07'); expect(q.get('requesterEmployeeId')).toBe('ORIGINAL'); expect(q.get('approverEmployeeId')).toBe('APPROVER'); expect(q.get('reasonContains')).toBe('Recorded')
 if (mode === 'midnight') await screen.findByRole('button', { name: 'ดูบิลยกเลิก ' + id(21) }); else { await screen.findByText('อ่านหน้าถัดไปไม่ได้ คงผลเดิมไว้ กรุณาอ่านประวัติใหม่'); expect(screen.getAllByRole('button', { name: /^ดูบิลยกเลิก / })).toHaveLength(20) }
})
it('shows an honest empty match for an unknown original actor and rejects invalid reason text locally', async () => {
 const h = harness(); render(<CancelledBillHistory port={h.client} scopeKey="audit-empty" />); await screen.findByRole('button', { name: 'ดูบิลยกเลิก ' + id() }); fireEvent.change(screen.getByLabelText('รหัสผู้ทำรายการบิลยกเลิก'), { target: { value: 'NO-MATCH' } }); fireEvent.click(screen.getByRole('button', { name: 'ค้นหาบิลยกเลิก' })); await screen.findByText('ไม่พบบิลยกเลิกตามเงื่อนไข'); fireEvent.change(screen.getByLabelText('ค้นในเหตุผลเดิม (ตรงตัว)'), { target: { value: 'bad\u007ftext' } }); const count = h.calls.length; fireEvent.click(screen.getByRole('button', { name: 'ค้นหาบิลยกเลิก' })); await screen.findByText('ตรวจวันธุรกิจ รหัสค้นหา และข้อความเหตุผลก่อนค้นหา'); expect(h.calls).toHaveLength(count)
})
it('drops a delayed old-actor list after a new audit query is applied', async () => {
 const h = harness(); let release!: () => void; const hold = new Promise<void>(resolve => { release = resolve }); const old = normalizeCancelledBillCriteria({ businessDate: '2026-12-07', requesterEmployeeId: 'OLD' }), newer = normalizeCancelledBillCriteria({ businessDate: '2026-12-07', requesterEmployeeId: 'NEW' })
 const read = vi.fn().mockResolvedValueOnce(page()).mockImplementationOnce(async () => { await hold; return page([{ ...receipt(), requesterEmployeeId: 'OLD', initiatorEmployeeId: 'OLD' }], old) }).mockResolvedValue(page([{ ...receipt(2), requesterEmployeeId: 'NEW', initiatorEmployeeId: 'NEW' }], newer))
 render(<CancelledBillHistory port={{ ...h.client, cancelledBills: read }} scopeKey="audit-late" />); await screen.findByRole('button', { name: 'ดูบิลยกเลิก ' + id() }); fireEvent.change(screen.getByLabelText('รหัสผู้ทำรายการบิลยกเลิก'), { target: { value: 'OLD' } }); fireEvent.click(screen.getByRole('button', { name: 'ค้นหาบิลยกเลิก' })); fireEvent.change(screen.getByLabelText('รหัสผู้ทำรายการบิลยกเลิก'), { target: { value: 'NEW' } }); fireEvent.click(screen.getByRole('button', { name: 'ค้นหาบิลยกเลิก' })); await screen.findByRole('button', { name: 'ดูบิลยกเลิก ' + id(2) }); await act(async () => { release(); await hold }); expect(screen.queryByRole('button', { name: 'ดูบิลยกเลิก ' + id() })).toBeNull()
})

it('rejects a cursor cycle before rendering its rows and keeps the selected cancellation until refresh', async () => {
  const criteria = normalizeCancelledBillCriteria({ businessDate: '2026-12-07' })
  const batch = (start: number, cursor: string) => parseCancelledBillPage(
    page(Array.from({ length: 20 }, (_, index) => receipt(start + index)), criteria, cursor), scope, criteria)
  const read = vi.fn().mockResolvedValueOnce(batch(1, 'A')).mockResolvedValueOnce(batch(21, 'B'))
    .mockResolvedValueOnce(batch(41, 'A')).mockResolvedValueOnce(batch(41, 'B')).mockResolvedValueOnce(batch(61, 'A'))
  const { client } = harness()
  render(<CancelledBillHistory port={{ ...client, cancelledBills: read }} scopeKey="cycle" />)
  const more = () => screen.getByRole('button', { name: 'อ่านบิลยกเลิกหน้าถัดไป' })
  await screen.findByRole('button', { name: 'ดูบิลยกเลิก ' + id(1) })
  fireEvent.click(more())
  fireEvent.click(await screen.findByRole('button', { name: 'ดูบิลยกเลิก ' + id(21) }))
  await screen.findByText('Recorded item')
  fireEvent.click(more())
  await screen.findByText(/อ่านหน้าถัดไปไม่ได้/)
  expect(screen.getAllByRole('button', { name: /^ดูบิลยกเลิก / })).toHaveLength(40)
  expect(screen.queryByRole('button', { name: 'ดูบิลยกเลิก ' + id(41) })).toBeNull()
  expect(screen.getByText('Recorded item')).toBeTruthy()
  expect((more() as HTMLButtonElement).disabled).toBe(true)
  expect(read).toHaveBeenCalledTimes(3)
  fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติบิลยกเลิกใหม่' }))
  await screen.findByRole('button', { name: 'ดูบิลยกเลิก ' + id(41) })
  expect(screen.queryByText('Recorded item')).toBeNull()
  fireEvent.click(more())
  await screen.findByRole('button', { name: 'ดูบิลยกเลิก ' + id(61) })
  expect(read.mock.calls.map(call => call[1])).toEqual([undefined, 'A', 'B', undefined, 'B'])
})

it('returns to the exact cancelled bill on page two without reloading or applying draft filters', async () => {
  const h = harness()
  h.state.pages = true
  render(<CancelledBillHistory port={h.client} scopeKey="navigation" />)
  fireEvent.click(await screen.findByRole('button', { name: 'อ่านบิลยกเลิกหน้าถัดไป' }))
  const row = await screen.findByRole('button', { name: 'ดูบิลยกเลิก ' + id(21) })
  fireEvent.change(screen.getByLabelText('รหัสโต๊ะตอนยกเลิก'), { target: { value: 'UNAPPLIED' } })
  fireEvent.click(row)
  await screen.findByText('Recorded item')
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'หลักฐานตอนยกเลิกบิล' }))
  expect(row.getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(screen.getByRole('button', { name: 'ปิดรายละเอียดบิลยกเลิก' }))
  expect(document.activeElement).toBe(row)
  expect(row.getAttribute('aria-pressed')).toBe('false')
  expect(screen.getByDisplayValue('UNAPPLIED')).toBeTruthy()
  expect(h.calls.filter(call => call.url.pathname.endsWith('/cancelled-bills'))).toHaveLength(2)
})

it('restores focus after closing a failed cancellation and forgets the selection on refresh', async () => {
  const h = harness()
  h.state.mode = 'wrongDetail'
  render(<CancelledBillHistory port={h.client} scopeKey="failed-navigation" />)
  const row = await screen.findByRole('button', { name: 'ดูบิลยกเลิก ' + id() })
  fireEvent.click(row)
  await screen.findByText(/อ่านหลักฐานบิลยกเลิกไม่ได้/)
  fireEvent.click(screen.getByRole('button', { name: 'ปิดรายละเอียดบิลยกเลิก' }))
  expect(document.activeElement).toBe(row)
  h.state.mode = 'ok'
  fireEvent.click(row)
  await screen.findByText('Recorded item')
  const refresh = screen.getByRole('button', { name: 'อ่านประวัติบิลยกเลิกใหม่' })
  refresh.focus()
  fireEvent.click(refresh)
  const newRow = await screen.findByRole('button', { name: 'ดูบิลยกเลิก ' + id() })
  expect(newRow.getAttribute('aria-pressed')).toBe('false')
  expect(document.activeElement).toBe(refresh)
})

it('restores the applied cancellation date, identities, reason and page size locally', async () => {
  const h = harness()
  render(<CancelledBillHistory port={h.client} scopeKey="filters" />)
  const row = { name: 'ดูบิลยกเลิก ' + id() }
  await screen.findByRole('button', row)
  const fields = {
    'ช่วงวันของบิลยกเลิก': 'Date', 'วันธุรกิจบิลยกเลิก': '2026-12-07', 'รหัสโต๊ะตอนยกเลิก': 'A01',
    'รอบโต๊ะที่ยกเลิก': 'SESSION-1', 'รหัสคำขอยกเลิกบิล': id(), 'รหัสผู้ทำรายการบิลยกเลิก': 'ORIGINAL',
    'รหัสผู้อนุมัติบิลยกเลิก': 'APPROVER', 'ค้นในเหตุผลเดิม (ตรงตัว)': 'Recorded', 'จำนวนบิลยกเลิกต่อหน้า': '10',
  }
  const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement
  for (const [label, value] of Object.entries(fields)) fireEvent.change(field(label), { target: { value } })
  fireEvent.click(screen.getByRole('button', { name: 'ค้นหาบิลยกเลิก' }))
  fireEvent.click(await screen.findByRole('button', row))
  await screen.findByText('Recorded item')
  const reads = () => h.calls.filter(c => c.url.pathname.endsWith('/cancelled-bills'))
  fireEvent.change(field('วันธุรกิจบิลยกเลิก'), { target: { value: '2025-01-02' } })
  fireEvent.change(field('ช่วงวันของบิลยกเลิก'), { target: { value: 'All' } })
  fireEvent.change(field('จำนวนบิลยกเลิกต่อหน้า'), { target: { value: '50' } })
  for (const name of Object.keys(fields)) {
    if (field(name).type === 'text') fireEvent.change(field(name), { target: { value: 'edited' } })
  }
  fireEvent.click(screen.getByRole('button', { name: 'ค้นหาบิลยกเลิก' }))
  expect(screen.getByText(/ตรวจวันธุรกิจ รหัสค้นหา/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'คืนค่าตัวกรองบิลยกเลิกที่ใช้ค้นหา' }))
  expect(screen.queryByText(/ตรวจวันธุรกิจ รหัสค้นหา/)).toBeNull()
  expect(document.activeElement).toBe(field('ช่วงวันของบิลยกเลิก'))
  for (const [name, value] of Object.entries(fields)) expect(field(name).value).toBe(value)
  expect(screen.getByText('Recorded item')).toBeTruthy()
  expect(reads()).toHaveLength(2)
  fireEvent.click(screen.getByRole('button', { name: 'ล้างตัวกรองบิลยกเลิก' }))
  await screen.findByRole('button', row)
  expect(reads()).toHaveLength(3)
  expect(field('ช่วงวันของบิลยกเลิก').value).toBe('Today')
  expect(field('จำนวนบิลยกเลิกต่อหน้า').value).toBe('20')
})

it('clears obsolete filter errors on edit and restores all dates after refreshing cancellations', async () => {
  const h = harness()
  render(<CancelledBillHistory port={h.client} scopeKey="all" />)
  const row = { name: 'ดูบิลยกเลิก ' + id() }
  await screen.findByRole('button', row)
  const mode = screen.getByLabelText('ช่วงวันของบิลยกเลิก') as HTMLSelectElement
  const search = screen.getByRole('button', { name: 'ค้นหาบิลยกเลิก' })
  fireEvent.change(mode, { target: { value: 'All' } })
  fireEvent.click(search)
  await screen.findByRole('button', row)
  fireEvent.change(mode, { target: { value: 'Date' } })
  fireEvent.click(search)
  expect(screen.getByRole('alert')).toBeTruthy()
  fireEvent.change(mode, { target: { value: 'Today' } })
  expect(screen.queryByRole('alert')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติบิลยกเลิกใหม่' }))
  await screen.findByRole('button', row)
  fireEvent.click(screen.getByRole('button', { name: 'คืนค่าตัวกรองบิลยกเลิกที่ใช้ค้นหา' }))
  expect(mode.value).toBe('All')
  expect(h.calls).toHaveLength(3)
  expect(h.calls[2].url.searchParams.has('businessDate')).toBe(false)
})

it('distinguishes lost reads from HTTP, protocol and caller cancellation failures', async () => {
  const signal = new AbortController()
  signal.abort()
  const lost = createOrderingClient(identity, { fetch: async () => { throw new TypeError('offline') } })
  await expect(lost.cancelledBills()).rejects.toBeInstanceOf(CancelledHistoryReadInterrupted)
  await expect(lost.cancelledBillDetail(id())).rejects.toBeInstanceOf(CancelledHistoryReadInterrupted)
  await expect(lost.cancelledBills({}, undefined, signal.signal)).rejects.toThrow('history unavailable')
  await expect(lost.cancelledBillDetail(id(), signal.signal)).rejects.toThrow('detail unavailable')
  for (const response of [() => json({}, 503), () => new Response('invalid', { headers: { 'Content-Type': 'application/json' } })]) {
    const bad = createOrderingClient(identity, { fetch: async () => response() })
    await expect(bad.cancelledBills()).rejects.toThrow('history unavailable')
    await expect(bad.cancelledBillDetail(id())).rejects.toThrow('detail unavailable')
  }
})

it('keeps a server rejection blocked even when the next attempt could succeed', async () => {
  const h = harness()
  h.state.pages = true
  render(<CancelledBillHistory port={h.client} scopeKey="server" />)
  const next = await screen.findByRole('button', { name: 'อ่านบิลยกเลิกหน้าถัดไป' }) as HTMLButtonElement
  h.state.mode = '503'
  fireEvent.click(next)
  await screen.findByText('อ่านหน้าถัดไปไม่ได้ คงผลเดิมไว้ กรุณาอ่านประวัติใหม่')
  expect(next.disabled).toBe(true)
  h.state.mode = 'ok'
  fireEvent.click(next)
  expect(h.calls).toHaveLength(2)
  expect(screen.getAllByRole('button', { name: /^ดูบิลยกเลิก / })).toHaveLength(20)
})

// The index can render before the six independent panel effects start.
async function expectInitialReads(h: ReturnType<typeof harness>) {
  const root = '/transaction-history/cancelled-bills'
  const expected = [root, root + '/' + id(), ...['production-orders', 'table-changes', 'transfers', 'draft-prices', 'adjustments', 'events']
    .map(name => root + '/' + id() + '/' + name)].sort()
  await waitFor(() => expect(h.calls.map(({ url }) => url.pathname.slice(url.pathname.indexOf(root))).sort()).toEqual(expected))
  expect(h.calls.every(call => call.init.method === 'GET')).toBe(true)
}

it('keeps cancelled history navigation local to the selected bill and available panels', async () => {
  const h = harness()
  render(<CancelledBillHistory port={h.client} scopeKey="bill" />)
  const row = await screen.findByRole('button', { name: 'ดูบิลยกเลิก ' + id() })
  fireEvent.click(row)
  const menu = await screen.findByRole('navigation', { name: 'หัวข้อบิลยกเลิก' })
  const shortcut = within(menu).getByRole('button', { name: 'เหตุการณ์' })
  const record = screen.getByText('Recorded item')
  await expectInitialReads(h)
  const count = h.calls.length
  fireEvent.click(shortcut)
  const back = screen.getByRole('button', { name: 'กลับไปเลือกหัวข้อ · เหตุการณ์' })
  expect(document.activeElement).toBe(back)
  expect(back.nextElementSibling).toBe(screen.getByRole('region', { name: 'เหตุการณ์บิลยกเลิก' }))
  fireEvent.click(back)
  expect(document.activeElement).toBe(shortcut)
  expect(screen.getByText('Recorded item')).toBe(record)
  expect(h.calls).toHaveLength(count)
  fireEvent.click(screen.getByRole('button', { name: 'ปิดรายละเอียดบิลยกเลิก' }))
  expect(document.activeElement).toBe(row)
  expect(menu.isConnected).toBe(false)
})

it('keeps all six panel reads alive through keyboard jumps and their eventual replies', async () => {
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  const h = harness(pending)
  render(<CancelledBillHistory port={h.client} scopeKey="held-navigation" />)
  const user = userEvent.setup()
  const row = await screen.findByRole('button', { name: 'ดูบิลยกเลิก ' + id() })
  fireEvent.click(row)
  const menu = within(await screen.findByRole('navigation', { name: 'หัวข้อบิลยกเลิก' }))
  try {
    await expectInitialReads(h)
    const shortcuts = menu.getAllByRole('button')
    expect(shortcuts).toHaveLength(7)
    for (const shortcut of shortcuts) {
      shortcut.focus()
      await user.keyboard('{Enter}')
      const back = screen.getByRole('button', { name: 'กลับไปเลือกหัวข้อ · ' + shortcut.textContent })
      expect(document.activeElement).toBe(back)
      expect(back.parentElement?.id).toBe(shortcut.getAttribute('aria-controls'))
      if (shortcut === shortcuts.at(-1)) {
        expect(h.calls.slice(2).every(call => call.init.signal?.aborted === false)).toBe(true)
        await act(async () => { release(); await pending })
        expect(document.activeElement).toBe(back)
      }
      await user.keyboard('{Enter}')
      expect(document.activeElement).toBe(shortcut)
    }
    expect(h.calls).toHaveLength(8)
    expect(row.getAttribute('aria-pressed')).toBe('true')
  } finally { release() }
})

it('omits the section index for a cancelled bill with only original lines available', async () => {
  const h = harness()
  const port = { cancelledBills: h.client.cancelledBills, cancelledBillDetail: h.client.cancelledBillDetail }
  render(<CancelledBillHistory port={port} scopeKey="limited" />)
  fireEvent.click(await screen.findByRole('button', { name: 'ดูบิลยกเลิก ' + id() }))
  await screen.findByText('Recorded item')
  expect(screen.queryByRole('navigation')).toBeNull()
  expect(h.calls).toHaveLength(2)
})

const cancelButton = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement
function adjacentCancelledPort() {
  const h = harness()
  h.state.pages = true
  return { cancelledBills: vi.fn(h.client.cancelledBills), cancelledBillDetail: vi.fn(h.client.cancelledBillDetail) }
}

it('browses only the loaded cancelled bills in Branch order and returns to the new selection', async () => {
  const port = adjacentCancelledPort()
  render(<CancelledBillHistory port={port} scopeKey="browse" />)
  const first = await screen.findByRole('button', { name: 'ดูบิลยกเลิก ' + id(1) })
  const second = cancelButton('ดูบิลยกเลิก ' + id(2))
  fireEvent.click(first)
  await screen.findByText('เหตุผลที่บันทึก: Recorded reason 1')
  expect(cancelButton('บิลก่อนหน้า').disabled).toBe(true)
  fireEvent.click(cancelButton('บิลก่อนหน้า'))
  fireEvent.change(screen.getByLabelText('รหัสโต๊ะตอนยกเลิก'), { target: { value: 'DRAFT' } })
  fireEvent.click(cancelButton('บิลถัดไป'))
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'หลักฐานตอนยกเลิกบิล' }))
  expect(screen.getByText('บิลที่ 2 จาก 20 ที่โหลดแล้ว')).toBeTruthy()
  await screen.findByText('เหตุผลที่บันทึก: Recorded reason 2')
  expect(first.getAttribute('aria-pressed')).toBe('false')
  expect(second.getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(cancelButton('ปิดรายละเอียดบิลยกเลิก'))
  expect(document.activeElement).toBe(second)
  expect(screen.getByDisplayValue('DRAFT')).toBeTruthy()
  expect(port.cancelledBills).toHaveBeenCalledOnce()
  expect(port.cancelledBillDetail.mock.calls.map(([key]) => key)).toEqual([id(1), id(2)])
})

it('preserves the selected cancellation across an explicit page append then moves both ways', async () => {
  const port = adjacentCancelledPort()
  render(<CancelledBillHistory port={port} scopeKey="browse" />)
  fireEvent.click(await screen.findByRole('button', { name: 'ดูบิลยกเลิก ' + id(20) }))
  const original = await screen.findByText('เหตุผลที่บันทึก: Recorded reason 20')
  expect(cancelButton('บิลถัดไป').disabled).toBe(true)
  fireEvent.click(cancelButton('บิลถัดไป'))
  expect(port.cancelledBills).toHaveBeenCalledOnce()
  fireEvent.click(cancelButton('อ่านบิลยกเลิกหน้าถัดไป'))
  await screen.findByText('บิลที่ 20 จาก 21 ที่โหลดแล้ว')
  expect(screen.getByText('เหตุผลที่บันทึก: Recorded reason 20')).toBe(original)
  fireEvent.click(cancelButton('บิลถัดไป'))
  await screen.findByText('เหตุผลที่บันทึก: Recorded reason 21')
  expect(cancelButton('บิลถัดไป').disabled).toBe(true)
  fireEvent.click(cancelButton('บิลก่อนหน้า'))
  await screen.findByText('เหตุผลที่บันทึก: Recorded reason 20')
  expect(port.cancelledBills).toHaveBeenCalledTimes(2)
  expect(port.cancelledBillDetail.mock.calls.map(([key]) => key)).toEqual([id(20), id(21), id(20)])
})

it.each(['return', 'close', 'search'])('discards the prior cancellation response on %s during an adjacent read', async action => {
  const port = adjacentCancelledPort()
  type Result = Awaited<ReturnType<typeof port.cancelledBillDetail>>
  let finish!: (result: Result) => void
  const pending = new Promise<Result>(resolve => { finish = resolve })
  port.cancelledBillDetail.mockResolvedValueOnce(parseCancelledBillDetail(detail(1), scope, id(1))).mockReturnValueOnce(pending)
  render(<CancelledBillHistory port={port} scopeKey="browse" />)
  fireEvent.click(await screen.findByRole('button', { name: 'ดูบิลยกเลิก ' + id(1) }))
  await screen.findByText('เหตุผลที่บันทึก: Recorded reason 1')
  fireEvent.click(cancelButton('บิลถัดไป'))
  expect(screen.queryByText('เหตุผลที่บันทึก: Recorded reason 1')).toBeNull()
  const signal = port.cancelledBillDetail.mock.calls[1][1]!
  fireEvent.click(cancelButton(action === 'return' ? 'บิลก่อนหน้า' : action === 'close' ? 'ปิดรายละเอียดบิลยกเลิก' : 'อ่านประวัติบิลยกเลิกใหม่'))
  expect(signal.aborted).toBe(true)
  const getter = vi.fn(() => 'BRANCH')
  await act(async () => finish({ ...parseCancelledBillDetail(detail(2), scope, id(2)), get branchId() { return getter() } }))
  expect(getter).not.toHaveBeenCalled()
  expect(screen.queryByText('เหตุผลที่บันทึก: Recorded reason 2')).toBeNull()
  if (action === 'return') await screen.findByText('เหตุผลที่บันทึก: Recorded reason 1')
  else expect(screen.queryByText('บิลถัดไป')).toBeNull()
})

it('withholds the wrong cancellation when browsing and allows moving back', async () => {
  const port = adjacentCancelledPort()
  port.cancelledBillDetail.mockResolvedValueOnce(parseCancelledBillDetail(detail(1), scope, id(1)))
    .mockResolvedValueOnce(parseCancelledBillDetail(detail(3), scope, id(3)))
  render(<CancelledBillHistory port={port} scopeKey="browse" />)
  fireEvent.click(await screen.findByRole('button', { name: 'ดูบิลยกเลิก ' + id(1) }))
  await screen.findByText('Recorded item')
  fireEvent.click(cancelButton('บิลถัดไป'))
  await screen.findByText('อ่านหลักฐานบิลยกเลิกไม่ได้ กรุณาค้นหาใหม่')
  expect(screen.queryByText('Recorded item')).toBeNull()
  fireEvent.click(cancelButton('บิลก่อนหน้า'))
  await screen.findByText('เหตุผลที่บันทึก: Recorded reason 1')
  expect(port.cancelledBills).toHaveBeenCalledOnce()
})

it('omits adjacent actions for a single linked cancellation and returns focus to its row', async () => {
  const { port, target } = linkedCancellation()
  render(<CancelledBillHistory port={port} scopeKey="browse" target={target} />)
  await screen.findByText('Recorded item')
  expect(screen.queryByText('บิลก่อนหน้า')).toBeNull()
  expect(screen.queryByText('บิลถัดไป')).toBeNull()
  fireEvent.click(cancelButton('ปิดรายละเอียดบิลยกเลิก'))
  expect(document.activeElement).toBe(cancelButton('ดูบิลยกเลิก ' + id()))
})

const sourceLine = 'ดูข้อมูลตอนส่งรายการนี้'
const returnToLine = 'กลับไปยังรายการต้นทาง'
const originalOrders = 'ออร์เดอร์ต้นฉบับที่บันทึกตอนส่ง'
const lineField = 'รหัสรายการเดิมของบิลยกเลิก'

it('opens only the recorded line and returns to it without reading the cancellation again', async () => {
  const h = harness()
  render(<CancelledBillHistory port={h.client} scopeKey="line" />)
  fireEvent.click(await screen.findByRole('button', { name: 'ดูบิลยกเลิก ' + id() }))
  const origin = await screen.findByRole('button', { name: sourceLine })
  const orders = () => h.calls.filter(c => c.url.pathname.endsWith('/production-orders'))
  fireEvent.change(screen.getByLabelText('สถานีผลิตเดิมของบิลยกเลิก'), { target: { value: 'DRAFT' } })
  fireEvent.click(origin)
  await screen.findByText(/ไม่พบออร์เดอร์ที่มีสถานีผลิต/)
  expect(document.activeElement).toBe(screen.getByText(originalOrders))
  expect(orders()).toHaveLength(2)
  expect(orders()[1].url.searchParams.get('orderLineId')).toBe('LINE')
  expect(orders()[1].url.searchParams.has('productionStationId')).toBe(false)
  expect((screen.getByLabelText(lineField) as HTMLInputElement).value).toBe('LINE')
  const before = h.calls.length
  fireEvent.click(cancelButton(returnToLine))
  expect(document.activeElement).toBe(origin)
  expect(h.calls).toHaveLength(before)
  fireEvent.click(origin)
  await screen.findByText(/ไม่พบออร์เดอร์ที่มีสถานีผลิต/)
  expect(orders()).toHaveLength(3)
  expect(orders()[2].url.href).toBe(orders()[1].url.href)
  expect(h.calls.every(c => c.init.method === 'GET')).toBe(true)
})

it('refuses an unconfirmed line result and refreshes only the applied line', async () => {
  const h = harness()
  h.state.mode = 'missingLineCriteria'
  render(<CancelledBillHistory port={h.client} scopeKey="missing-line" />)
  fireEvent.click(await screen.findByRole('button', { name: 'ดูบิลยกเลิก ' + id() }))
  fireEvent.click(await screen.findByRole('button', { name: sourceLine }))
  await screen.findByText(/ยังอ่านออร์เดอร์ของบิลยกเลิกไม่ได้/)
  h.state.mode = 'ok'
  fireEvent.change(screen.getByLabelText(lineField), { target: { value: 'NOT-APPLIED' } })
  fireEvent.click(cancelButton('อ่านออร์เดอร์เดิมใหม่'))
  await screen.findByText(/ไม่พบออร์เดอร์ที่มีสถานีผลิต/)
  expect(h.calls.filter(c => c.url.pathname.endsWith('/production-orders')).map(c =>
    c.url.searchParams.get('orderLineId'))).toEqual([null, 'LINE', 'LINE'])
  expect(screen.getByDisplayValue('NOT-APPLIED')).toBeTruthy()
})

it('clears the line link on adjacent bill selection and close', async () => {
  const h = harness()
  h.state.pages = true
  render(<CancelledBillHistory port={h.client} scopeKey="adjacent" />)
  fireEvent.click(await screen.findByRole('button', { name: 'ดูบิลยกเลิก ' + id() }))
  for (const move of ['บิลถัดไป', 'ปิดรายละเอียดบิลยกเลิก']) {
    fireEvent.click(await screen.findByRole('button', { name: sourceLine }))
    await screen.findByText(/ไม่พบออร์เดอร์ที่มีสถานีผลิต/)
    fireEvent.click(cancelButton(move))
    if (move === 'ปิดรายละเอียดบิลยกเลิก') fireEvent.click(cancelButton('ดูบิลยกเลิก ' + id()))
    await screen.findByText(/ไม่พบออร์เดอร์ที่มีสถานีผลิต/)
    expect(screen.queryByText(returnToLine)).toBeNull()
    expect((screen.getByLabelText(lineField) as HTMLInputElement).value).toBe('')
  }
})

it('hides the line shortcut when the order readers are missing', async () => {
  const { port } = linkedCancellation()
  render(<CancelledBillHistory port={port} scopeKey="absent" />)
  fireEvent.click(await screen.findByRole('button', { name: 'ดูบิลยกเลิก ' + id() }))
  await screen.findByText('Recorded item')
  expect(screen.queryByRole('button', { name: sourceLine })).toBeNull()
})

it('retains long cancellation identifiers without truncating them into another search', async () => {
  const h = harness(), raw = detail()
  raw.lines[0].orderLineId = 'L'.repeat(257)
  const value = parseCancelledBillDetail(raw, scope, id())
  const port = { ...h.client, cancelledBillDetail: vi.fn(async () => value) }
  render(<CancelledBillHistory port={port} scopeKey="long-id" />)
  fireEvent.click(await screen.findByRole('button', { name: 'ดูบิลยกเลิก ' + id() }))
  await screen.findByText('รหัสรายการนี้ใช้ค้นหาออร์เดอร์เดิมไม่ได้')
  expect(screen.getByText(/L{257}/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: sourceLine })).toBeNull()
  await waitFor(() => expect(h.calls.filter(c => c.url.pathname.endsWith('/production-orders'))).toHaveLength(1))
})

it('does not search a valid cancellation UUID prefix when pasted with a suffix', async () => {
  const { target, port } = linkedCancellation(), user = userEvent.setup()
  render(<CancelledBillHistory port={port} scopeKey="one" target={target} />)
  const selected = await screen.findByText('Recorded item')
  const request = screen.getByLabelText('รหัสคำขอยกเลิกบิล') as HTMLInputElement
  await user.clear(request)
  await user.paste(id(2) + '-extra')
  await user.click(screen.getByRole('button', { name: 'ค้นหาบิลยกเลิก' }))
  expect(request.value).toBe(id(2) + '-extra')
  expect(document.activeElement).toBe(request)
  expect(document.getElementById(request.getAttribute('aria-describedby')!)?.textContent).toContain('36')
  expect(request.getAttribute('aria-invalid')).toBe('true')
  await user.click(screen.getByRole('button', { name: 'คืนค่าตัวกรองบิลยกเลิกที่ใช้ค้นหา' }))
  expect(request.value).toBe(id())
  expect(request.hasAttribute('aria-invalid')).toBe(false)
  expect(selected.isConnected).toBe(true)
  expect(port.cancelledBills).toHaveBeenCalledOnce()
  expect(port.cancelledBillDetail).toHaveBeenCalledOnce()
})

it('marks invalid cancellation filters in form order and clears descriptions on reset', async () => {
  const { target, port } = linkedCancellation()
  render(<CancelledBillHistory port={port} scopeKey="one" target={target} />)
  await screen.findByText('Recorded item')
  const day = screen.getByLabelText('วันธุรกิจบิลยกเลิก')
  const submit = screen.getByRole('button', { name: 'ค้นหาบิลยกเลิก' })
  const labels = ['รหัสโต๊ะตอนยกเลิก', 'รอบโต๊ะที่ยกเลิก', 'รหัสผู้ทำรายการบิลยกเลิก', 'รหัสผู้อนุมัติบิลยกเลิก', 'ค้นในเหตุผลเดิม (ตรงตัว)']
  const inputs = labels.map(label => screen.getByLabelText(label))
  inputs.forEach((input, index) => {
    expect(input.hasAttribute('maxlength')).toBe(false)
    fireEvent.change(input, { target: { value: 'ก'.repeat(index === 4 ? 501 : 129) } })
  })
  fireEvent.change(day, { target: { value: '' } })
  fireEvent.click(submit)
  expect(document.activeElement).toBe(day)
  expect(screen.getByText('ระบุวันธุรกิจให้ครบ')).toBeTruthy()
  fireEvent.change(day, { target: { value: '2026-12-07' } })
  fireEvent.click(submit)
  expect(document.activeElement).toBe(inputs[0])
  expect(screen.getAllByText(/129\/128/)).toHaveLength(4)
  expect(screen.getByText(/501\/500/)).toBeTruthy()
  expect(port.cancelledBills).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('button', { name: 'ล้างตัวกรองบิลยกเลิก' }))
  expect(screen.queryByText(/ยาวเกินกำหนด/)).toBeNull()
  expect(inputs.every(input => !input.hasAttribute('aria-describedby'))).toBe(true)
})

import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { CancelledBillOrders } from './CancelledBillOrders.tsx'
import { createOrderingClient } from '../api/orderingClient.ts'
import { parseCancelledBillDetail } from '../api/cancelledBillHistoryContracts.ts'
import { cancelledBillOrderCriteria, parseCancelledBillOrderPage, validateCancelledBillPagingQuery, type CancelledBillOrderQuery } from '../api/cancelledBillOrderContracts.ts'
import { validateCashTransferQuery } from '../api/cashTransferContracts.ts'
import { validateCancelledBillTransferQuery } from '../api/cancelledBillTransferContracts.ts'
const scope = { serviceOrigin: 'https://branch.example', branchId: 'B', employeeId: 'VIEWER', deviceId: 'VIEWER-DEVICE' }, identity = { ...scope, serviceOrigin: 'https://branch.example', deviceCredential: 'synthetic', employeeSessionToken: 'synthetic' }, id = '11111111-2222-4333-8444-555555555555'
function subject() { return parseCancelledBillDetail({ schemaVersion: 1, branchId: 'B', observedAt: '2026-12-07T02:00:00Z', receipt: { schemaVersion: 1, branchId: 'B', deviceId: 'ORIGINAL-DEVICE', requesterEmployeeId: 'ORIGINAL', initiatorEmployeeId: 'ORIGINAL', approverEmployeeId: 'APPROVER', command: { schemaVersion: 1, commandRequestId: id, tableSessionId: 'S', expectedVersion: 1, reason: null }, tableId: 'A01', previousStatus: 'Ordering', status: 'Cancelled', historicalLineCount: 1, previousAmountDue: 0, tableVersion: 2, committedAt: '2026-12-07T01:00:00Z' }, lines: [{ orderLineId: 'LINE', sellableItemId: 'ITEM', displayName: 'Recorded', originalQuantity: 3, activeQuantity: 0, status: 'Cancelled', unitPrice: 20, masterUnitPrice: 100, fulfillmentType: 'DineIn', comment: null }] }, scope, id) }
const item = (n = 1) => ({ snapshotId: 'SNAP-' + n, orderBatchId: 'BATCH', submittedRequestId: 'SUBMIT', tableSessionId: 'S', tableId: 'OLD-TABLE', productionStationId: 'KITCHEN', submittedAt: '2026-12-07T00:00:00Z', lineCount: 1, orderLineIds: ['LINE'] })
const filters = { orderBatchId: 'BATCH', orderLineId: 'LINE', productionStationId: 'KITCHEN' }, labels = ['ชุดออร์เดอร์เดิมของบิลยกเลิก','รหัสรายการเดิมของบิลยกเลิก','สถานีผลิตเดิมของบิลยกเลิก'], keys = ['orderBatchId','orderLineId','productionStationId'] as const
function page(q: CancelledBillOrderQuery = {}, items = [item()], nextCursor: string | null = null) { return { schemaVersion: 1, branchId: 'B', asOf: '2026-12-07T02:00:00Z', commandRequestId: id, tableSessionId: 'S', items, nextCursor, ...(keys.some(k => q[k] !== undefined) ? { criteria: cancelledBillOrderCriteria(q) } : {}) } }
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })
function harness() {
 const calls: { url: URL; init: RequestInit }[] = [], state = { pages: false, wrong: false }
 const client = createOrderingClient(identity, { fetch: async (input, init) => {
  const url = new URL(String(input)); calls.push({ url, init: init! }); const q: CancelledBillOrderQuery = Object.fromEntries(keys.filter(k=>url.searchParams.has(k)).map(k=>[k,url.searchParams.get(k)!]))
  const more = url.searchParams.has('cursor'), matches = keys.every(k=>q[k] === undefined || q[k] === filters[k]); const value = page(q, !matches ? [] : state.pages ? Array.from({ length: more ? 1 : 20 }, (_,n)=>item(more ? 21 : n+1)) : [item()], state.pages && !more ? 'NEXT' : null)
  if (state.wrong && more) value.criteria = { ...cancelledBillOrderCriteria(q), productionStationId: 'FOREIGN' }
  return json(value)
 } }); return { client, calls, state }
}
it('requires exact detached filter evidence including empty results and original snapshot membership', () => {
 const raw = page(filters), parsed = parseCancelledBillOrderPage(raw, subject(), filters); expect(parsed.criteria).toEqual(cancelledBillOrderCriteria(filters)); expect(Object.isFrozen(parsed.criteria)).toBe(true)
 expect(() => parseCancelledBillOrderPage(page(), subject(), filters)).toThrow()
 for (const key of keys) { const wrong = page(filters); wrong.criteria = { ...cancelledBillOrderCriteria(filters), [key]: 'FOREIGN' }; expect(() => parseCancelledBillOrderPage(wrong, subject(), filters)).toThrow() }
 expect(() => parseCancelledBillOrderPage(page(filters, [{ ...item(), orderBatchId: 'FOREIGN' }]), subject(), filters)).toThrow(); expect(parseCancelledBillOrderPage(page(filters, []), subject(), filters).items).toHaveLength(0)
 expect(Object.hasOwn(parseCancelledBillOrderPage(page(), subject(), {}), 'criteria')).toBe(false)
})
it('transports all original query fields without PIN/body and rejects malformed or unrelated paging filters locally', async () => {
 const h = harness(); expect((await h.client.cancelledBillOrders(subject(), filters)).kind).toBe('ok'); keys.forEach(k=>expect(h.calls[0].url.searchParams.get(k)).toBe(filters[k])); expect(h.calls[0].init.method).toBe('GET'); expect(h.calls[0].init.body).toBeUndefined()
 for (const key of keys) { expect((await h.client.cancelledBillOrders(subject(), { [key]: ' padded ' })).kind).toBe('unavailable'); expect(()=>validateCancelledBillPagingQuery({ [key]: 'X' } as never)).toThrow(); expect(()=>validateCashTransferQuery({ [key]: 'X' } as never)).toThrow(); expect(()=>validateCancelledBillTransferQuery({ [key]: 'X' } as never)).toThrow() }; expect(h.calls).toHaveLength(1)
})
it.each(['cancelled','cash'])('pins the %s production query sent before the caller changes every field', async kind => {
 let release!: () => void; const hold = new Promise<void>(resolve=>{release=resolve}), query = { ...filters, limit: 20, cursor: 'OLD' }, original = { ...query }
 const client = createOrderingClient(identity, { fetch: async () => { await hold; const value = page(original); if (kind === 'cancelled') return json(value); const { commandRequestId: _id, ...raw } = value; void _id; return json({ ...raw, cashRequestId: 'CASH' }) } })
 const pending = kind === 'cancelled' ? client.cancelledBillOrders(subject(), query) : client.cashHistoryProductionOrders('CASH', query); Object.assign(query, { orderBatchId:'FOREIGN', orderLineId:'FOREIGN', productionStationId:'FOREIGN', limit:1, cursor:'NEW' }); release(); expect((await pending).kind).toBe('ok')
})
it.each(['cancelled','cash'])('rejects unknown keys and a changing getter during %s query capture before transport', async kind => {
 const fetch=vi.fn(async()=>json(page())), client=createOrderingClient(identity,{fetch}), read=(q: CancelledBillOrderQuery)=>kind==='cancelled'?client.cancelledBillOrders(subject(),q):client.cashHistoryProductionOrders('CASH',q)
 expect((await read({ foreign:'X' } as never)).kind).toBe('unavailable'); let reads=0; const q={ get orderBatchId(){ reads++; return reads<=2?'BATCH':' padded ' } }; expect((await read(q)).kind).toBe('unavailable'); expect(fetch).not.toHaveBeenCalled()
})
it('keeps edited filters unapplied until Search, refreshes the original query and clears all references', async () => {
 const h=harness(); render(<CancelledBillOrders port={h.client} subject={subject()} />); await screen.findByRole('button',{name:/ดูออร์เดอร์เดิม/}); labels.forEach((label,n)=>fireEvent.change(screen.getByLabelText(label),{target:{value:' '+filters[keys[n]]+' '}})); expect(h.calls).toHaveLength(1)
 fireEvent.click(screen.getByRole('button',{name:'ค้นหาออร์เดอร์บิลยกเลิก'})); await screen.findByRole('button',{name:/ดูออร์เดอร์เดิม/}); expect(h.calls.at(-1)!.url.searchParams.get('orderLineId')).toBe('LINE'); expect(screen.getByText('เงื่อนไขออร์เดอร์ที่ใช้: ชุด BATCH · รายการ LINE · สถานี KITCHEN')).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'อ่านออร์เดอร์เดิมใหม่'})); await screen.findByRole('button',{name:/ดูออร์เดอร์เดิม/}); expect(h.calls.at(-1)!.url.searchParams.get('orderBatchId')).toBe('BATCH')
 fireEvent.click(screen.getByRole('button',{name:'ล้างตัวกรองออร์เดอร์บิลยกเลิก'})); await screen.findByRole('button',{name:/ดูออร์เดอร์เดิม/}); keys.forEach(k=>expect(h.calls.at(-1)!.url.searchParams.has(k)).toBe(false))
})
it('shows an honest empty original-line match without a broader retry', async () => {
 const h=harness(); render(<CancelledBillOrders port={h.client} subject={subject()} />); await screen.findByRole('button',{name:/ดูออร์เดอร์เดิม/}); fireEvent.change(screen.getByLabelText(labels[1]),{target:{value:'MISSING'}}); fireEvent.click(screen.getByRole('button',{name:'ค้นหาออร์เดอร์บิลยกเลิก'})); await screen.findByText('ไม่พบออร์เดอร์ที่มีสถานีผลิตในหลักฐานสาขาที่อ่านได้ ไม่ได้ยืนยันว่าไม่มีการส่งออร์เดอร์'); expect(h.calls).toHaveLength(2)
})
it.each([false,true])('pins all filters on continuation and preserves rows when criteria changed=%s', async wrong => {
 const h=harness(); h.state.pages=true; h.state.wrong=wrong; render(<CancelledBillOrders port={h.client} subject={subject()} />); await screen.findByRole('button',{name:'อ่านออร์เดอร์เพิ่มเติม'}); labels.forEach((label,n)=>fireEvent.change(screen.getByLabelText(label),{target:{value:filters[keys[n]]}})); fireEvent.click(screen.getByRole('button',{name:'ค้นหาออร์เดอร์บิลยกเลิก'})); fireEvent.click(await screen.findByRole('button',{name:'อ่านออร์เดอร์เพิ่มเติม'})); keys.forEach(k=>expect(h.calls.at(-1)!.url.searchParams.get(k)).toBe(filters[k])); if(wrong){await screen.findByText('อ่านออร์เดอร์เพิ่มเติมไม่ได้ คงผลเดิมไว้ กรุณาอ่านใหม่');expect(screen.getAllByRole('button',{name:/ดูออร์เดอร์เดิม/})).toHaveLength(20)}else{await vi.waitFor(()=>expect(screen.getAllByRole('button',{name:/ดูออร์เดอร์เดิม/})).toHaveLength(21))}
})
it('drops a late old filter response after a new original-line query replaces it', async () => {
 let release!:()=>void;const hold=new Promise<void>(resolve=>{release=resolve}), h=harness(), read=vi.fn().mockResolvedValueOnce({kind:'ok',value:page()}).mockImplementationOnce(async()=>{await hold;return{kind:'ok',value:page(filters)}}).mockResolvedValue({kind:'ok',value:page({orderLineId:'MISSING'},[])})
 render(<CancelledBillOrders port={{...h.client,cancelledBillOrders:read}} subject={subject()} />);await screen.findByRole('button',{name:/ดูออร์เดอร์เดิม/});fireEvent.change(screen.getByLabelText(labels[1]),{target:{value:'LINE'}});fireEvent.click(screen.getByRole('button',{name:'ค้นหาออร์เดอร์บิลยกเลิก'}));fireEvent.change(screen.getByLabelText(labels[1]),{target:{value:'MISSING'}});fireEvent.click(screen.getByRole('button',{name:'ค้นหาออร์เดอร์บิลยกเลิก'}));await screen.findByText('ไม่พบออร์เดอร์ที่มีสถานีผลิตในหลักฐานสาขาที่อ่านได้ ไม่ได้ยืนยันว่าไม่มีการส่งออร์เดอร์');await act(async()=>{release();await hold});expect(screen.queryByRole('button',{name:/ดูออร์เดอร์เดิม/})).toBeNull()
})

it('keeps the last valid order page and restores the applied filters without another GET', async () => {
  const h = harness()
  render(<CancelledBillOrders port={h.client} subject={subject()} />)
  await screen.findByRole('button', { name: /ดูออร์เดอร์เดิม/ })
  const submit = screen.getByRole('button', { name: 'ค้นหาออร์เดอร์บิลยกเลิก' })
  labels.forEach((label, n) => fireEvent.change(screen.getByLabelText(label), { target: { value: filters[keys[n]] } }))
  fireEvent.click(submit)
  const row = await screen.findByRole('button', { name: /ดูออร์เดอร์เดิม/ })
  labels.forEach(label => fireEvent.change(screen.getByLabelText(label), { target: { value: 'bad\tinput' } }))
  fireEvent.click(submit)
  expect(screen.getByRole('alert').textContent).toContain('ตรวจรหัสชุดออร์เดอร์')
  expect(row.isConnected).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'คืนค่าตัวกรองออร์เดอร์บิลยกเลิกที่ใช้ค้นหา' }))
  expect(document.activeElement).toBe(screen.getByLabelText(labels[0]))
  expect(screen.queryByRole('alert')).toBeNull()
  for (const [i, label] of labels.entries()) expect((screen.getByLabelText(label) as HTMLInputElement).value).toBe(filters[keys[i]])
  expect(h.calls).toHaveLength(2)
})

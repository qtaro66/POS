import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, expect, it, vi } from 'vitest'
import { createOrderingClient } from '../api/orderingClient.ts'
import { CancelBillRejected, parseCancelBillReceipt, validateCancelBillCommand, type CancelBillCommand } from '../api/cancelBillContracts.ts'
import { createCancelBillJournal } from './cancelBillJournal.ts'
import { CancelBillWorkspace } from './CancelBillWorkspace.tsx'
import { previewDetail } from './preview.ts'

const identity = { serviceOrigin: 'https://branch.test', branchId: 'BRANCH', deviceId: 'DEVICE', employeeId: 'EMPLOYEE', deviceCredential: 'v1.device', employeeSessionToken: 'v1.session' }
const scope = { serviceOrigin: identity.serviceOrigin, branchId: identity.branchId, deviceId: identity.deviceId, employeeId: identity.employeeId }
const command = (): CancelBillCommand => ({ schemaVersion: 1, commandRequestId: '11111111-2222-4333-8444-555555555555', tableSessionId: 'SOURCE', expectedVersion: 1, reason: null })
const detail = () => { const d = previewDetail('SOURCE', 'A01'); return { ...d, session: { ...d.session, status: 'Ordering' as const, tableVersion: 1 }, batches: [] } }
const receipt = (c = command()) => ({ schemaVersion: 1, branchId: 'BRANCH', deviceId: 'DEVICE', requesterEmployeeId: 'EMPLOYEE', initiatorEmployeeId: 'EMPLOYEE', approverEmployeeId: 'APPROVER', command: c, tableId: 'A01', previousStatus: 'Ordering', status: 'Cancelled', historicalLineCount: 0, previousAmountDue: 0, tableVersion: c.expectedVersion + 1, committedAt: '2026-12-07T00:00:00Z' })
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
function harness() {
  const factory = new IDBFactory(), calls: { url: string; init: RequestInit }[] = [], state = { mode: 'ok', response: receipt(), gets: 0 }
  const client = createOrderingClient(identity, { fetch: async (input, init) => {
    const url = String(input); calls.push({ url, init: init! })
    if (init?.method === 'POST') { const body = JSON.parse(String(init.body)); state.response = receipt(body.command); if (state.mode === 'lost') throw new TypeError(); if (state.mode === 'denied') return json(null, 403); if (state.mode === 'rejected') return json({ schemaVersion: 1, errorCode: 'BillRequiresItemCancellation' }, 409); if (state.mode === 'unknown409') return json({ schemaVersion: 1, errorCode: 'RequestIdConflict' }, 409); return json(state.response) }
    state.gets++; if (state.mode === 'missing') return json({ schemaVersion: 1, errorCode: 'CancelBillNotFound' }, 404); if (state.mode === '503') return json({}, 503); if (state.mode === 'foreign') return json({ ...state.response, requesterEmployeeId: 'OTHER' }); return json(state.response)
  } })
  return { factory, client, calls, state, journal: createCancelBillJournal(scope, factory), refresh: vi.fn() }
}
async function prepare() { await waitFor(() => expect((screen.getByRole('button', { name: '🔑 ยืนยันยกเลิกทั้งบิล' }) as HTMLButtonElement).disabled).toBe(false)); fireEvent.click(screen.getByRole('button', { name: '🔑 ยืนยันยกเลิกทั้งบิล' })) }
async function send() { await userEvent.type(screen.getByLabelText('PIN ผู้อนุมัติยกเลิกบิล'), '654321'); fireEvent.submit(screen.getByRole('form', { name: 'ยืนยันสิทธิ์ยกเลิกบิล' })) }
it('strictly binds immutable cancellation receipts to owner, command, zero balance and terminal status', () => {
  expect(Object.isFrozen(parseCancelBillReceipt(receipt(), scope, command()).command)).toBe(true)
  for (const extra of [{ deviceId: 'OTHER' }, { initiatorEmployeeId: 'OTHER' }, { approverEmployeeId: '' }, { status: 'Closed' }, { previousStatus: 'PaymentPending' }, { previousAmountDue: 1 }, { historicalLineCount: -1 }, { tableVersion: 4 }, { committedAt: 'bad' }, { pin: 'private' }]) expect(() => parseCancelBillReceipt({ ...receipt(), ...extra }, scope, command())).toThrow()
  for (const extra of [{ expectedVersion: Number.MAX_SAFE_INTEGER }, { reason: ' padded ' }, { reason: 'line\nbreak' }, { schemaVersion: 2 }, { pin: 'private' }]) expect(() => validateCancelBillCommand({ ...command(), ...extra })).toThrow()
})
it('reserves one owner-scoped PIN-free intent across tabs and refuses mismatched clears', async () => {
  const f = new IDBFactory(), a = createCancelBillJournal(scope, f), b = createCancelBillJournal(scope, f), results = await Promise.allSettled([a.add(command()), b.add({ ...command(), commandRequestId: crypto.randomUUID() })]); expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
  const saved = (await a.load())!; await expect(a.clear({ ...saved, commandRequestId: '11111111-2222-4333-8444-555555555556' })).rejects.toThrow(); expect(JSON.stringify(saved)).not.toMatch(/pin|credential|token/i)
  for (const key of ['serviceOrigin', 'branchId', 'deviceId', 'employeeId']) expect(await createCancelBillJournal({ ...scope, [key]: 'OTHER' }, f).load()).toBeNull()
})
it('offers a history link only for a confirmed outcome and passes the original receipt without a second command', async () => {
  const h = harness(), openHistory = vi.fn()
  const view = render(<CancelBillWorkspace port={h} detail={detail()} refresh={h.refresh} openHistory={openHistory} />)
  const link = () => screen.queryByRole('button', { name: 'ดูประวัติบิลที่ยกเลิก' })
  expect(link()).toBeNull()
  await prepare()
  await send()
  await screen.findByRole('region', { name: 'ผลยกเลิกบิลที่บันทึกแล้ว' })
  expect(openHistory).not.toHaveBeenCalled()
  fireEvent.click(link()!)
  expect(openHistory).toHaveBeenCalledExactlyOnceWith(receipt(JSON.parse(String(h.calls[0].init.body)).command))
  expect(h.calls).toHaveLength(1)
  view.rerender(<CancelBillWorkspace port={h} detail={null} refresh={h.refresh} />)
  expect(link()).toBeNull()
})

it('links a recovered cancellation only after the original lookup succeeds', async () => {
  const h = harness(), openHistory = vi.fn()
  h.state.mode = 'lost'
  render(<CancelBillWorkspace port={h} detail={detail()} refresh={h.refresh} openHistory={openHistory} />)
  await prepare()
  await send()
  await waitFor(() => expect(h.calls).toHaveLength(1))
  const lookup = await screen.findByRole('button', { name: 'ตรวจผลยกเลิกบิลที่ค้าง' })
  await waitFor(() => expect(lookup).toHaveProperty('disabled', false))
  expect(screen.queryByRole('button', { name: 'ดูประวัติบิลที่ยกเลิก' })).toBeNull()
  h.state.mode = 'ok'
  fireEvent.click(lookup)
  fireEvent.click(await screen.findByRole('button', { name: 'ดูประวัติบิลที่ยกเลิก' }))
  expect(openHistory).toHaveBeenCalledExactlyOnceWith(receipt(JSON.parse(String(h.calls[0].init.body)).command))
  expect(h.calls.map(call => call.init.method)).toEqual(['POST', 'GET'])
})

it('persists before POST, requires explicit empty fresh PIN, trims optional reason and keeps the recorded outcome', async () => {
  const h = harness(); render(<CancelBillWorkspace port={h} detail={detail()} refresh={h.refresh} />); await prepare(); expect(screen.getByLabelText('PIN ผู้อนุมัติยกเลิกบิล')).toHaveProperty('value', ''); fireEvent.click(screen.getByRole('button', { name: 'ยกเลิกการกรอก PIN ยกเลิกบิล' })); expect(h.calls).toHaveLength(0)
  await userEvent.type(screen.getByLabelText('เหตุผลยกเลิกบิล (ไม่บังคับ)'), '  Mistake  '); await prepare(); await send(); await screen.findByRole('region', { name: 'ผลยกเลิกบิลที่บันทึกแล้ว' }); await waitFor(async () => expect(await h.journal.load()).toBeNull()); const body = JSON.parse(String(h.calls[0].init.body)); expect(body.command.reason).toBe('Mistake'); expect(body.pin).toBe('654321'); expect(h.refresh).toHaveBeenCalledOnce(); expect(screen.queryByLabelText('PIN ผู้อนุมัติยกเลิกบิล')).toBeNull()
})
it.each(['lost', 'denied', 'unknown409'])('retains original intent after %s and recovers only through explicit PIN-free GET', async mode => {
  const h = harness(); h.state.mode = mode; const view = render(<CancelBillWorkspace port={h} detail={detail()} refresh={h.refresh} />); await prepare(); await send(); await screen.findByRole('button', { name: 'ตรวจผลยกเลิกบิลที่ค้าง' }); await waitFor(() => expect(h.calls).toHaveLength(1)); const saved = await h.journal.load(); expect(saved).not.toBeNull(); view.unmount()
  h.state.mode = 'ok'; render(<CancelBillWorkspace port={h} detail={null} refresh={h.refresh} />); await screen.findByRole('button', { name: 'ตรวจผลยกเลิกบิลที่ค้าง' }); expect(h.calls).toHaveLength(1); fireEvent.click(screen.getByRole('button', { name: 'ตรวจผลยกเลิกบิลที่ค้าง' })); await screen.findByRole('region', { name: 'ผลยกเลิกบิลที่บันทึกแล้ว' }); expect(h.calls[1].init.method).toBe('GET'); expect(h.calls[1].init.body).toBeUndefined(); expect(h.calls[1].url).toContain(saved!.commandRequestId)
})
it.each(['503', 'foreign', 'missing'])('preserves pending cancellation on %s observation without automatic POST', async mode => {
  const h = harness(); await h.journal.add(command()); h.state.mode = mode; render(<CancelBillWorkspace port={h} detail={detail()} refresh={h.refresh} />); const b = await screen.findByRole('button', { name: 'ตรวจผลยกเลิกบิลที่ค้าง' }); fireEvent.click(b); await waitFor(() => expect(h.state.gets).toBe(1)); expect(await h.journal.load()).toEqual(command()); expect(h.calls.every(c => c.init.method === 'GET')).toBe(true)
})
it('retries an exact missing command only with a new PIN and never changes target/version', async () => {
  const h = harness(); await h.journal.add(command()); h.state.mode = 'missing'; render(<CancelBillWorkspace port={h} detail={null} refresh={h.refresh} />); fireEvent.click(await screen.findByRole('button', { name: 'ตรวจผลยกเลิกบิลที่ค้าง' })); fireEvent.click(await screen.findByRole('button', { name: '🔑 ใช้ PIN ใหม่กับคำขอยกเลิกบิลเดิม' })); expect(screen.getByLabelText('PIN ผู้อนุมัติยกเลิกบิล')).toHaveProperty('value', ''); h.state.mode = 'ok'; await send(); await screen.findByRole('region', { name: 'ผลยกเลิกบิลที่บันทึกแล้ว' }); expect(JSON.parse(String(h.calls[1].init.body)).command).toEqual(command())
})
it('blocks active items and PaymentPending, and retires only a definitive matching rejection', async () => {
  const h = harness(), d = detail(), active = previewDetail('SOURCE', 'A01'), view = render(<CancelBillWorkspace port={h} detail={{ ...d, batches: active.batches }} refresh={h.refresh} />); await screen.findByText('ยังมีรายการ Active กรุณาดำเนินการ D06 ให้ครบก่อนยกเลิกบิล'); expect((screen.getByRole('button', { name: '🔑 ยืนยันยกเลิกทั้งบิล' }) as HTMLButtonElement).disabled).toBe(true)
  view.rerender(<CancelBillWorkspace port={h} detail={{ ...d, session: { ...d.session, status: 'PaymentPending' } }} refresh={h.refresh} />); expect((screen.getByRole('button', { name: '🔑 ยืนยันยกเลิกทั้งบิล' }) as HTMLButtonElement).disabled).toBe(true)
  view.rerender(<CancelBillWorkspace port={h} detail={d} refresh={h.refresh} />); h.state.mode = 'rejected'; await prepare(); await send(); await screen.findByText('ยังยกเลิกบิลไม่ได้ ตรวจรายการ D06 คำขอชำระ และสถานะโต๊ะล่าสุดก่อนเริ่มคำขอใหม่')
  await waitFor(() => expect(h.refresh).toHaveBeenCalledOnce())
  expect(await h.journal.load()).toBeNull()
})
it('fails closed before POST when IndexedDB cannot open', async () => {
  const h = harness(); vi.spyOn(h.factory, 'open').mockImplementation(() => { throw new Error('Fixture storage failure') }); render(<CancelBillWorkspace port={h} detail={detail()} refresh={h.refresh} />)
  await screen.findByRole('alert'); expect((screen.getByRole('button', { name: '🔑 ยืนยันยกเลิกทั้งบิล' }) as HTMLButtonElement).disabled).toBe(true); expect(h.calls).toHaveLength(0)
})
it('ignores a late cancellation result after employee replacement and preserves original recovery', async () => {
  let resolve!: (value: ReturnType<typeof parseCancelBillReceipt>) => void
  const h = harness(), promise = new Promise<ReturnType<typeof parseCancelBillReceipt>>(done => { resolve = done }), mocked = vi.spyOn(h.client, 'cancelBill').mockImplementation(() => promise)
  const view = render(<CancelBillWorkspace port={h} detail={detail()} refresh={h.refresh} />); await prepare(); await send(); await waitFor(() => expect(mocked).toHaveBeenCalledOnce()); const original = (await h.journal.load())!
  const other = createOrderingClient({ ...identity, employeeId: 'OTHER' }); view.rerender(<CancelBillWorkspace port={{ ...h, client: other }} detail={detail()} refresh={h.refresh} />)
  await act(async () => { resolve(parseCancelBillReceipt(receipt(original), scope, original)); await promise }); expect(await h.journal.load()).toEqual(original); expect(screen.queryByRole('region', { name: 'ผลยกเลิกบิลที่บันทึกแล้ว' })).toBeNull(); expect(h.refresh).not.toHaveBeenCalled()
})

const checkBill = 'ตรวจผลยกเลิกบิลที่ค้าง'
const reloadBill = 'อ่านคำขอยกเลิกบิลอีกครั้ง'
const retryBill = '🔑 ใช้ PIN ใหม่กับคำขอยกเลิกบิลเดิม'
const pinLabel = 'PIN ผู้อนุมัติยกเลิกบิล'
const submitBill = 'ยืนยัน PIN และยกเลิกบิล'
const button = (name: string) => screen.getByRole('button', { name })
const clock = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
const tick = async (ms: number) => { await act(() => vi.advanceTimersByTimeAsync(ms)) }
function hold<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

it.each(['blocked', 'error'])('offers an explicit bill journal reread after an open failure (%s) without authorizing a new cancellation', async fault => {
  const h = harness()
  await h.journal.add(command())
  const opening = vi.spyOn(h.factory, 'open').mockImplementationOnce(() => {
    if (fault === 'error') throw new Error('storage unavailable')
    return {} as IDBOpenDBRequest
  })
  clock()
  render(<CancelBillWorkspace port={h} detail={detail()} refresh={h.refresh} />)
  await tick(9999)
  if (fault === 'blocked') expect(screen.queryByRole('button', { name: reloadBill })).toBeNull()
  await tick(1)
  expect(button('🔑 ยืนยันยกเลิกทั้งบิล').hasAttribute('disabled')).toBe(true)
  expect(screen.getAllByRole('alert')).toHaveLength(1)
  await tick(20000)
  expect(opening).toHaveBeenCalledOnce()
  vi.useRealTimers()
  fireEvent.click(button(reloadBill))
  await screen.findByRole('button', { name: checkBill })
  expect(opening).toHaveBeenCalledTimes(2)
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.queryByLabelText(pinLabel)).toBeNull()
  expect(await h.journal.load()).toEqual(command())
  expect(h.calls).toHaveLength(0)
})

it.each(['receipt', 'absence', 'rejection'])('ignores a late bill %s and allows only a new explicit lookup', async result => {
  const h = harness()
  await h.journal.add(command())
  const delayed = hold<void>()
  const lookup = vi.spyOn(h.client, 'readCancelBill').mockImplementationOnce(async () => {
    await delayed.promise
    if (result === 'rejection') throw new CancelBillRejected('TableVersionConflict', true)
    return result === 'absence' ? { kind: 'notFound' } : { kind: 'ok', value: parseCancelBillReceipt(receipt(), scope, command()) }
  })
  render(<CancelBillWorkspace port={h} detail={detail()} refresh={h.refresh} />)
  const read = await screen.findByRole('button', { name: checkBill })
  clock()
  fireEvent.click(read)
  fireEvent.click(read)
  await tick(9999)
  expect(read.hasAttribute('disabled')).toBe(true)
  expect(lookup.mock.calls[0][1]?.aborted).toBe(false)
  await tick(1)
  expect(lookup.mock.calls[0][1]?.aborted).toBe(true)
  expect(read.hasAttribute('disabled')).toBe(false)
  expect(screen.getByRole('alert').textContent).toContain('อ่านผลยกเลิกบิลไม่ได้')
  await act(async () => { delayed.resolve() })
  await tick(15000)
  expect(lookup).toHaveBeenCalledOnce()
  expect(screen.queryByRole('button', { name: retryBill })).toBeNull()
  expect(screen.queryByRole('region', { name: 'ผลยกเลิกบิลที่บันทึกแล้ว' })).toBeNull()
  expect(await h.journal.load()).toEqual(command())
  expect(h.refresh).not.toHaveBeenCalled()
  vi.useRealTimers()
  fireEvent.click(read)
  await waitFor(() => expect(h.refresh).toHaveBeenCalledOnce())
  expect(h.calls.map(call => call.init.method)).toEqual(['GET'])
  expect(await h.journal.load()).toBeNull()
})

it('retires a bill lookup on a client switch and ignores its result after the same employee returns', async () => {
  const h = harness(), delayed = hold<{ kind: 'notFound' }>()
  await h.journal.add(command())
  const lookup = vi.spyOn(h.client, 'readCancelBill').mockReturnValueOnce(delayed.promise)
  const panel = (client = h.client) => <CancelBillWorkspace port={{ client, factory: h.factory }} detail={detail()} refresh={h.refresh} />
  const view = render(panel())
  fireEvent.click(await screen.findByRole('button', { name: checkBill }))
  view.rerender(panel({ ...h.client }))
  view.rerender(panel())
  expect(lookup.mock.calls[0][1]?.aborted).toBe(true)
  await screen.findByRole('button', { name: checkBill })
  await act(async () => { delayed.resolve({ kind: 'notFound' }) })
  expect(screen.queryByRole('button', { name: retryBill })).toBeNull()
  expect(h.calls).toHaveLength(0)
  expect(await h.journal.load()).toEqual(command())
})

it('recovers the original bill from another tab when a reservation fails and its follow-up read stalls', async () => {
  const h = harness(), blocked = hold<void>()
  render(<CancelBillWorkspace port={h} detail={detail()} refresh={h.refresh} />)
  await prepare()
  fireEvent.change(screen.getByLabelText(pinLabel), { target: { value: '123456' } })
  await h.journal.add(command())
  const open = h.factory.open.bind(h.factory)
  vi.spyOn(h.factory, 'open').mockImplementationOnce(open).mockImplementationOnce(() => { blocked.resolve(); return {} as IDBOpenDBRequest })
  clock()
  await act(async () => { fireEvent.click(button(submitBill)); await blocked.promise })
  await tick(10000)
  expect(screen.queryByLabelText(pinLabel)).toBeNull()
  expect(button('🔑 ยืนยันยกเลิกทั้งบิล').hasAttribute('disabled')).toBe(true)
  vi.useRealTimers()
  fireEvent.click(button(reloadBill))
  await screen.findByRole('button', { name: checkBill })
  expect(h.calls).toHaveLength(0)
  expect(await h.journal.load()).toEqual(command())
})

it.each(['stalled', 'replaced'])('drops the fresh PIN if the saved bill is %s before an explicit replay', async fault => {
  const h = harness()
  await h.journal.add(command())
  h.state.mode = 'missing'
  render(<CancelBillWorkspace port={h} detail={detail()} refresh={h.refresh} />)
  fireEvent.click(await screen.findByRole('button', { name: checkBill }))
  fireEvent.click(await screen.findByRole('button', { name: retryBill }))
  fireEvent.change(screen.getByLabelText(pinLabel), { target: { value: '654321' } })
  const saved = fault === 'stalled' ? command() : { ...command(), reason: 'Changed in another tab' }
  if (fault === 'stalled') vi.spyOn(h.factory, 'open').mockImplementationOnce(() => ({} as IDBOpenDBRequest))
  else { await h.journal.clear(command()); await h.journal.add(saved) }
  clock()
  fireEvent.click(button(submitBill))
  await tick(10000)
  vi.useRealTimers()
  const reload = await screen.findByRole('button', { name: reloadBill })
  expect(screen.queryByLabelText(pinLabel)).toBeNull()
  expect(screen.queryByRole('button', { name: retryBill })).toBeNull()
  fireEvent.click(reload)
  await waitFor(() => expect(button(checkBill).hasAttribute('disabled')).toBe(false))
  expect(h.calls.map(call => call.init.method)).toEqual(['GET'])
  expect(await h.journal.load()).toEqual(saved)
})

it('keeps a confirmed bill visible if another tab replaced the local record under the same ID', async () => {
  const h = harness(), saved = { ...command(), reason: 'Different target' }
  await h.journal.add(command())
  render(<CancelBillWorkspace port={h} detail={detail()} refresh={h.refresh} />)
  const read = await screen.findByRole('button', { name: checkBill })
  await h.journal.clear(command())
  await h.journal.add(saved)
  fireEvent.click(read)
  await screen.findByRole('region', { name: 'ผลยกเลิกบิลที่บันทึกแล้ว' })
  await screen.findByText('สาขายกเลิกบิลแล้ว แต่บันทึกในเครื่องยังไม่ครบ ตรวจผลคำขอเดิมอีกครั้ง')
  expect(h.refresh).not.toHaveBeenCalled()
  expect(await h.journal.load()).toEqual(saved)
  h.state.mode = 'missing'
  fireEvent.click(button(checkBill))
  await waitFor(() => expect(h.state.gets).toBe(2))
  expect(screen.queryByRole('button', { name: retryBill })).toBeNull()
  expect(h.calls.map(call => call.init.method)).toEqual(['GET', 'GET'])
})

it('keeps an in-flight bill POST independent of the read timeout', async () => {
  const h = harness(), started = hold<void>(), delayed = hold<void>()
  const post = vi.spyOn(h.client, 'cancelBill').mockImplementationOnce(async () => {
    started.resolve(); await delayed.promise; throw new TypeError('lost')
  })
  render(<CancelBillWorkspace port={h} detail={detail()} refresh={h.refresh} />)
  await prepare()
  fireEvent.change(screen.getByLabelText(pinLabel), { target: { value: '654321' } })
  clock()
  await act(async () => { fireEvent.click(button(submitBill)); await started.promise })
  const saved = await h.journal.load()
  expect(saved).not.toBeNull()
  await tick(20000)
  expect(post.mock.calls[0][2]?.aborted).toBe(false)
  expect(button(checkBill).hasAttribute('disabled')).toBe(true)
  await act(async () => { delayed.resolve() })
  expect(button(checkBill).hasAttribute('disabled')).toBe(false)
  expect(await h.journal.load()).toEqual(saved)
  expect(post).toHaveBeenCalledOnce()
})

it.each(['post', 'get'])('retains a confirmed bill after a %s if the separate table refresh throws', async mode => {
  const h = harness()
  h.refresh.mockImplementationOnce(() => { throw new Error('stale table') })
  if (mode === 'get') await h.journal.add(command())
  render(<CancelBillWorkspace port={h} detail={detail()} refresh={h.refresh} />)
  if (mode === 'get') fireEvent.click(await screen.findByRole('button', { name: checkBill }))
  else { await prepare(); await send() }
  await screen.findByText('อ่านข้อมูลโต๊ะล่าสุดไม่ได้ กรุณารีเฟรชข้อมูล')
  expect(screen.getByRole('region', { name: 'ผลยกเลิกบิลที่บันทึกแล้ว' })).toBeDefined()
  expect(screen.queryByRole('button', { name: retryBill })).toBeNull()
  expect(button('🔑 ยืนยันยกเลิกทั้งบิล').hasAttribute('disabled')).toBe(true)
  expect(await h.journal.load()).toBeNull()
  expect(h.calls.map(call => call.init.method)).toEqual([mode.toUpperCase()])
})

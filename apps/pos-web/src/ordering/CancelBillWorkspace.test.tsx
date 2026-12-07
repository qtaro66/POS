import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IDBFactory } from 'fake-indexeddb'
import { expect, it, vi } from 'vitest'
import { createOrderingClient } from '../api/orderingClient.ts'
import { parseCancelBillReceipt, validateCancelBillCommand, type CancelBillCommand } from '../api/cancelBillContracts.ts'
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
  const saved = (await a.load())!; await expect(a.clear('OTHER')).rejects.toThrow(); expect(JSON.stringify(saved)).not.toMatch(/pin|credential|token/i)
  for (const key of ['serviceOrigin', 'branchId', 'deviceId', 'employeeId']) expect(await createCancelBillJournal({ ...scope, [key]: 'OTHER' }, f).load()).toBeNull()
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
  view.rerender(<CancelBillWorkspace port={h} detail={d} refresh={h.refresh} />); h.state.mode = 'rejected'; await prepare(); await send(); await screen.findByText('ยังยกเลิกบิลไม่ได้ ตรวจรายการ D06 คำขอชำระ และสถานะโต๊ะล่าสุดก่อนเริ่มคำขอใหม่'); expect(await h.journal.load()).toBeNull(); expect(h.refresh).toHaveBeenCalledOnce()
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

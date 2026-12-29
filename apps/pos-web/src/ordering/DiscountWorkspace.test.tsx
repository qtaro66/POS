import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IDBFactory } from 'fake-indexeddb'
import { expect, it, vi } from 'vitest'
import { createOrderingClient } from '../api/orderingClient.ts'
import { parseDiscountReceipt, validateDiscountCommand, type DiscountCommand } from '../api/discountContracts.ts'
import { createDiscountJournal } from './discountJournal.ts'
import { DiscountWorkspace } from './DiscountWorkspace.tsx'
import { previewDetail } from './preview.ts'
const identity = { serviceOrigin: 'https://branch.test', branchId: 'BRANCH', deviceId: 'DEVICE', employeeId: 'EMPLOYEE', deviceCredential: 'v1.device', employeeSessionToken: 'v1.session' }
const scope = { serviceOrigin: identity.serviceOrigin, branchId: identity.branchId, deviceId: identity.deviceId, employeeId: identity.employeeId }
const command = (): DiscountCommand => ({ schemaVersion: 1, commandRequestId: '11111111-2222-4333-8444-555555555555', tableSessionId: 'SOURCE', expectedVersion: 1, orderLineId: null, discountKind: 'FixedAmount', requestedValue: 20 })
const detail = () => { const value = previewDetail('SOURCE', 'A01'); return { ...value, session: { ...value.session, status: 'Ordering' as const, tableVersion: 1 }, batches: value.batches.map(batch => ({ ...batch, lines: batch.lines.map(line => ({ ...line, status: 'Active' as const, activeQuantity: 1 })) })) } }
const totals = (discount = 0, line = false) => ({ itemGrossAmount: 100, lineDiscountAmount: line ? discount : 0, billDiscountAmount: line ? 0 : discount, serviceChargeAmount: 0, vatInclusiveAmount: 0, roundingAdjustment: 0, amountDue: 100 - discount })
const receipt = (body: DiscountCommand = command()) => { const requested = body.requestedValue ?? 0, applied = Math.min(requested, 100); return { schemaVersion: 1, branchId: 'BRANCH', deviceId: 'DEVICE', requesterEmployeeId: 'EMPLOYEE', initiatorEmployeeId: 'EMPLOYEE', approverEmployeeId: 'APPROVER', command: body, before: { kind: null, requestedValue: null, eligibleBase: 100, requestedAmount: 0, appliedAmount: 0 }, after: { kind: body.discountKind, requestedValue: body.requestedValue, eligibleBase: 100, requestedAmount: requested, appliedAmount: applied }, beforeTotals: totals(), afterTotals: totals(applied, body.orderLineId !== null), tableVersion: body.expectedVersion + 1, committedAt: '2026-12-07T00:00:00Z' } }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const missing = () => json({ schemaVersion: 1, errorCode: 'DiscountNotFound' }, 404)
async function approve(pin = '654321') { await waitFor(() => expect((screen.getByRole('button', { name: '🔑 ยืนยันส่วนลด' }) as HTMLButtonElement).disabled).toBe(false)); fireEvent.click(screen.getByRole('button', { name: '🔑 ยืนยันส่วนลด' })); await sendPin(pin) }
async function sendPin(pin = '654321') { await userEvent.type(screen.getByLabelText('PIN ผู้อนุมัติส่วนลด'), pin); fireEvent.submit(screen.getByRole('form', { name: 'ยืนยันสิทธิ์ส่วนลด' })) }
it('binds exact receipt owner/request/version/state/totals and returns detached frozen values', () => {
  const raw = receipt(), parsed = parseDiscountReceipt(raw, scope, command()); raw.after.appliedAmount = 99; expect(parsed.after.appliedAmount).toBe(20); expect(Object.isFrozen(parsed.after)).toBe(true)
  for (const mutation of [{ ...receipt(), branchId: 'OTHER' }, { ...receipt(), deviceId: 'OTHER' }, { ...receipt(), requesterEmployeeId: 'OTHER' }, { ...receipt(), initiatorEmployeeId: 'OTHER' }, { ...receipt(), tableVersion: 9 }, { ...receipt(), pin: 'private' }, { ...receipt(), committedAt: '2026-12-07' }, { ...receipt(), afterTotals: totals(99) }, { ...receipt(), command: { ...command(), requestedValue: 21 } }, { ...receipt(), after: { ...receipt().after, requestedAmount: 999 } }]) expect(() => parseDiscountReceipt(mutation, scope, command())).toThrow()
  for (const mutation of [{ ...command(), pin: 'private' }, { ...command(), expectedVersion: 0 }, { ...command(), discountKind: 'Percentage', requestedValue: 101 }, { ...command(), requestedValue: -1 }, { ...command(), requestedValue: null }, { ...command(), orderLineId: '' }]) expect(() => validateDiscountCommand(mutation)).toThrow()
  const capped = { ...command(), requestedValue: 1000 }; expect(parseDiscountReceipt(receipt(capped), scope, capped).after.appliedAmount).toBe(100)
})
it('reserves one PIN-free intent across tabs and isolates every owner field', async () => {
  const factory = new IDBFactory(), first = createDiscountJournal(scope, factory), second = createDiscountJournal(scope, factory)
  const outcomes = await Promise.allSettled([first.add(command()), second.add({ ...command(), commandRequestId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' })]); expect(outcomes.filter(x => x.status === 'fulfilled')).toHaveLength(1)
  const saved = (await first.load())!; expect(JSON.stringify(saved)).not.toMatch(/pin|credential|token/i); await expect(first.clear({ ...saved, commandRequestId: '11111111-2222-4333-8444-555555555556' })).rejects.toThrow()
  for (const field of ['serviceOrigin', 'branchId', 'deviceId', 'employeeId']) expect(await createDiscountJournal({ ...scope, [field]: 'OTHER' }, factory).load()).toBeNull()
  await first.clear(saved); await expect(first.add({ ...command(), pin: 'private' } as DiscountCommand)).rejects.toThrow(); expect(await second.load()).toBeNull()
})
it('validates before transport and authenticates POST and PIN-free owner GET separately', async () => {
  const calls: RequestInit[] = [], client = createOrderingClient(identity, { fetch: async (_, init) => { calls.push(init); expect(new Headers(init.headers).get('Authorization')).toBe('Device v1.device'); return json(receipt()) } })
  await expect(client.applyDiscount(command(), '')).rejects.toThrow(); expect(calls).toHaveLength(0); await client.applyDiscount(command(), '654321'); await client.readDiscount(command()); expect(JSON.parse(String(calls[0].body))).toEqual({ command: command(), pin: '654321' }); expect(calls[1].body).toBeUndefined(); expect(calls[1].method).toBe('GET')
})
it.each(['bill', 'line', 'remove'])('saves before POST, clears PIN and shows requested/applied for %s', async mode => {
  const factory = new IDBFactory(), journal = createDiscountJournal(scope, factory), refresh = vi.fn(), calls: DiscountCommand[] = []
  const client = createOrderingClient(identity, { fetch: async (_, init) => { const body = JSON.parse(String(init.body)); expect(await journal.load()).toEqual(body.command); expect(body.pin).toBe('654321'); calls.push(body.command); return json(receipt(body.command)) } })
  const view = render(<DiscountWorkspace port={{ client, factory }} detail={detail()} refresh={refresh} />)
  await waitFor(() => expect((screen.getByLabelText('รูปแบบส่วนลด').closest('fieldset') as HTMLFieldSetElement).disabled).toBe(false))
  if (mode === 'line') { await userEvent.selectOptions(screen.getByLabelText('เป้าหมายส่วนลด'), detail().batches[0].lines[0].orderLineId); await userEvent.selectOptions(screen.getByLabelText('รูปแบบส่วนลด'), 'Percentage') }
  if (mode === 'remove') await userEvent.selectOptions(screen.getByLabelText('รูปแบบส่วนลด'), 'Remove'); else await userEvent.type(screen.getByLabelText('ค่าส่วนลด'), mode === 'bill' ? '1000' : '20')
  await approve(); await screen.findByRole('heading', { name: 'บันทึกส่วนลดแล้ว' })
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
  expect(await journal.load()).toBeNull(); expect(calls).toHaveLength(1); expect(screen.queryByLabelText('PIN ผู้อนุมัติส่วนลด')).toBeNull()
  if (mode === 'bill') expect(screen.getByText(/จำนวนที่ขอ 1,000.00.*ใช้จริง 100.00/)).toBeDefined()
  if (mode === 'line') expect(calls[0].orderLineId).toBe(detail().batches[0].lines[0].orderLineId)
  if (mode === 'remove') expect(calls[0].discountKind).toBeNull()
  view.rerender(<DiscountWorkspace port={{ client, factory }} detail={{ ...detail(), session: { ...detail().session, tableVersion: 2 } }} refresh={refresh} />); expect(screen.getByRole('heading', { name: 'บันทึกส่วนลดแล้ว' })).toBeDefined()
})
it('reload never POSTs and explicit GET recovers a lost accepted response without PIN', async () => {
  const factory = new IDBFactory(), refresh = vi.fn(), methods: string[] = []; let saved!: DiscountCommand
  const client = createOrderingClient(identity, { fetch: async (_, init) => { methods.push(init.method!); if (init.method === 'POST') { saved = JSON.parse(String(init.body)).command; throw new Error('lost') } return json(receipt(saved)) } })
  const view = render(<DiscountWorkspace port={{ client, factory }} detail={detail()} refresh={refresh} />); await waitFor(() => expect((screen.getByLabelText('ค่าส่วนลด').closest('fieldset') as HTMLFieldSetElement).disabled).toBe(false)); await userEvent.type(screen.getByLabelText('ค่าส่วนลด'), '20'); await approve(); await screen.findByRole('alert'); view.unmount()
  render(<DiscountWorkspace port={{ client, factory }} detail={null} refresh={refresh} />); const recover = await screen.findByRole('button', { name: 'ตรวจผลส่วนลดที่ค้าง' }); expect(methods).toEqual(['POST']); expect(screen.queryByLabelText('PIN ผู้อนุมัติส่วนลด')).toBeNull(); fireEvent.click(recover); await screen.findByRole('heading', { name: 'บันทึกส่วนลดแล้ว' })
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
  expect(methods).toEqual(['POST', 'GET']); expect(await createDiscountJournal(scope, factory).load()).toBeNull()
})
it.each([403, 409])('404 allows explicit fresh-PIN exact retry; denial status %s has safe retirement semantics', async status => {
  const factory = new IDBFactory(), journal = createDiscountJournal(scope, factory), saved = command(), methods: string[] = []; await journal.add(saved)
  const client = createOrderingClient(identity, { fetch: async (_, init) => { methods.push(init.method!); if (init.method === 'GET') return missing(); expect(JSON.parse(String(init.body))).toEqual({ command: saved, pin: '999999' }); return json({ schemaVersion: 1, errorCode: 'InvalidTableSessionState' }, status) } })
  render(<DiscountWorkspace port={{ client, factory }} detail={{ ...detail(), session: { ...detail().session, status: 'PaymentPending', tableVersion: 9 } }} refresh={vi.fn()} />); const recover = await screen.findByRole('button', { name: 'ตรวจผลส่วนลดที่ค้าง' }); expect(methods).toEqual([]); fireEvent.click(recover); fireEvent.click(await screen.findByRole('button', { name: '🔑 ตรวจยืนยันคำสั่งเดิมกับสาขา' })); expect(methods).toEqual(['GET']); await sendPin('999999')
  if (status === 403) { await screen.findByText(/ผู้ยืนยันไม่มีสิทธิ์/); expect(await journal.load()).toEqual(saved) } else await waitFor(async () => expect(await journal.load()).toBeNull())
  expect(methods).toEqual(['GET', 'POST']); expect(screen.queryByRole('button', { name: '🔑 ตรวจยืนยันคำสั่งเดิมกับสาขา' })).toBeNull()
})
it('disables invalid/locked new commands, clears cancelled PIN and blocks unavailable storage', async () => {
  const fetch = vi.fn(), client = createOrderingClient(identity, { fetch }), factory = new IDBFactory(), view = render(<DiscountWorkspace port={{ client, factory }} detail={{ ...detail(), session: { ...detail().session, status: 'PaymentPending' } }} refresh={vi.fn()} />)
  expect((screen.getByRole('button', { name: '🔑 ยืนยันส่วนลด' }) as HTMLButtonElement).disabled).toBe(true); expect(screen.getByText(/ส่วนลดแก้ไม่ได้/)).toBeDefined()
  view.rerender(<DiscountWorkspace port={{ client, factory }} detail={detail()} refresh={vi.fn()} />); await waitFor(() => expect((screen.getByLabelText('รูปแบบส่วนลด').closest('fieldset') as HTMLFieldSetElement).disabled).toBe(false)); await userEvent.selectOptions(screen.getByLabelText('รูปแบบส่วนลด'), 'Percentage'); await userEvent.type(screen.getByLabelText('ค่าส่วนลด'), '101'); expect((screen.getByRole('button', { name: '🔑 ยืนยันส่วนลด' }) as HTMLButtonElement).disabled).toBe(true)
  await userEvent.clear(screen.getByLabelText('ค่าส่วนลด')); await userEvent.type(screen.getByLabelText('ค่าส่วนลด'), '20'); fireEvent.click(screen.getByRole('button', { name: '🔑 ยืนยันส่วนลด' })); await userEvent.type(screen.getByLabelText('PIN ผู้อนุมัติส่วนลด'), '654321'); fireEvent.click(screen.getByRole('button', { name: 'ยกเลิกการกรอก PIN' })); fireEvent.click(screen.getByRole('button', { name: '🔑 ยืนยันส่วนลด' })); expect((screen.getByLabelText('PIN ผู้อนุมัติส่วนลด') as HTMLInputElement).value).toBe(''); expect(fetch).not.toHaveBeenCalled(); view.unmount()
  render(<DiscountWorkspace port={{ client, factory: { open: () => { throw new Error('unavailable') } } as unknown as IDBFactory }} detail={detail()} refresh={vi.fn()} />); await screen.findByText(/บันทึกกู้คำสั่งส่วนลดไม่พร้อม/); expect(fetch).not.toHaveBeenCalled()
})
it('ignores late prior-owner results and preserves the original scoped recovery intent', async () => {
  const factory = new IDBFactory(), refresh = vi.fn(); let finish!: (value: Response) => void; let saved!: DiscountCommand
  const client = createOrderingClient(identity, { fetch: async (_, init) => { saved = JSON.parse(String(init.body)).command; return new Promise(resolve => { finish = resolve }) } }); const view = render(<DiscountWorkspace port={{ client, factory }} detail={detail()} refresh={refresh} />); await waitFor(() => expect((screen.getByLabelText('ค่าส่วนลด').closest('fieldset') as HTMLFieldSetElement).disabled).toBe(false)); await userEvent.type(screen.getByLabelText('ค่าส่วนลด'), '20'); await approve(); await waitFor(() => expect(finish).toBeDefined())
  const other = createOrderingClient({ ...identity, employeeId: 'OTHER' }, { fetch: vi.fn() }); view.rerender(<DiscountWorkspace port={{ client: other, factory }} detail={null} refresh={refresh} />); await act(async () => { finish(json(receipt(saved))); await new Promise(resolve => setTimeout(resolve, 10)) }); expect(refresh).not.toHaveBeenCalled(); expect(screen.queryByRole('heading', { name: 'บันทึกส่วนลดแล้ว' })).toBeNull(); expect(await createDiscountJournal(scope, factory).load()).toEqual(saved)
})
it.each(['unavailable', 'foreign', 'contradictory'])('keeps saved intent on %s GET without PIN, repair or mutation', async mode => {
  const factory = new IDBFactory(), journal = createDiscountJournal(scope, factory), calls: string[] = [], refresh = vi.fn(); await journal.add(command())
  const client = createOrderingClient(identity, { fetch: async (_, init) => { calls.push(init.method!); return mode === 'unavailable' ? json({}, 503) : json(mode === 'foreign' ? { ...receipt(), deviceId: 'OTHER' } : { ...receipt(), afterTotals: totals(99) }) } })
  render(<DiscountWorkspace port={{ client, factory }} detail={null} refresh={refresh} />); fireEvent.click(await screen.findByRole('button', { name: 'ตรวจผลส่วนลดที่ค้าง' })); await screen.findByText(/อ่านผลส่วนลดไม่ได้/); expect(calls).toEqual(['GET']); expect(await journal.load()).toEqual(command()); expect(refresh).not.toHaveBeenCalled(); expect(screen.queryByLabelText('PIN ผู้อนุมัติส่วนลด')).toBeNull()
})
it('fails closed when storage becomes unavailable after load and before saving a new intent', async () => {
  const factory = new IDBFactory(), fetch = vi.fn(); let opens = 0
  const storage = { open: (...args: Parameters<IDBFactory['open']>) => { if (++opens > 1) throw new Error('write unavailable'); return factory.open(...args) } } as IDBFactory
  const client = createOrderingClient(identity, { fetch }); render(<DiscountWorkspace port={{ client, factory: storage }} detail={detail()} refresh={vi.fn()} />)
  await waitFor(() => expect((screen.getByLabelText('ค่าส่วนลด').closest('fieldset') as HTMLFieldSetElement).disabled).toBe(false)); await userEvent.type(screen.getByLabelText('ค่าส่วนลด'), '20'); await approve(); await screen.findByRole('alert'); expect(fetch).not.toHaveBeenCalled(); expect((screen.getByRole('button', { name: '🔑 ยืนยันส่วนลด' }) as HTMLButtonElement).disabled).toBe(true); expect(screen.queryByLabelText('PIN ผู้อนุมัติส่วนลด')).toBeNull()
})
it('unlocks a fresh current view after resolving an older table without requiring its version to change', async () => {
  const factory = new IDBFactory(), journal = createDiscountJournal(scope, factory); await journal.add(command())
  const client = createOrderingClient(identity, { fetch: async () => json(receipt()) }), refresh = vi.fn(), selected = { ...detail(), asOf: '2026-12-07T00:00:00Z', session: { ...detail().session, tableSessionId: 'OTHER-TABLE', tableVersion: 9 } }
  const view = render(<DiscountWorkspace port={{ client, factory }} detail={selected} refresh={refresh} />); fireEvent.click(await screen.findByRole('button', { name: 'ตรวจผลส่วนลดที่ค้าง' })); await screen.findByRole('heading', { name: 'บันทึกส่วนลดแล้ว' })
  await screen.findByText('โหลดข้อมูลโต๊ะล่าสุดก่อนทำส่วนลดครั้งถัดไป')
  await userEvent.type(screen.getByLabelText('ค่าส่วนลด'), '20'); expect((screen.getByRole('button', { name: '🔑 ยืนยันส่วนลด' }) as HTMLButtonElement).disabled).toBe(true)
  view.rerender(<DiscountWorkspace port={{ client, factory }} detail={{ ...selected, asOf: '2026-12-07T00:00:01Z' }} refresh={refresh} />); expect((screen.getByRole('button', { name: '🔑 ยืนยันส่วนลด' }) as HTMLButtonElement).disabled).toBe(false); expect(refresh).toHaveBeenCalledOnce()
})
it('keeps an authoritative rejection visible when the parent refresh replaces the detail view', async () => {
  const factory = new IDBFactory(), client = createOrderingClient(identity, { fetch: async () => json({ schemaVersion: 1, errorCode: 'TableVersionConflict' }, 409) })
  let view: ReturnType<typeof render>
  const refresh = () => view.rerender(<DiscountWorkspace port={{ client, factory }} detail={null} refresh={refresh} />)
  view = render(<DiscountWorkspace port={{ client, factory }} detail={detail()} refresh={refresh} />)
  await waitFor(() => expect((screen.getByLabelText('ค่าส่วนลด').closest('fieldset') as HTMLFieldSetElement).disabled).toBe(false)); await userEvent.type(screen.getByLabelText('ค่าส่วนลด'), '20'); await approve()
  await screen.findByText('โต๊ะหรือรายการเปลี่ยนแล้ว โหลดข้อมูลล่าสุดก่อนเริ่มคำสั่งใหม่', { exact: true })
  await waitFor(async () => expect(await createDiscountJournal(scope, factory).load()).toBeNull())
  expect(screen.getByText('โต๊ะหรือรายการเปลี่ยนแล้ว โหลดข้อมูลล่าสุดก่อนเริ่มคำสั่งใหม่')).toBeDefined(); expect(screen.queryByLabelText('PIN ผู้อนุมัติส่วนลด')).toBeNull()
})

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it, vi } from 'vitest'
import { createOrderingClient } from '../api/orderingClient.ts'
import { parseTransferItemsPreview, parseTransferItemsReceipt, validateTransferItemsRequest, type TransferItemsRequest } from '../api/transferItemsContracts.ts'
import { createTransferItemsJournal } from './transferItemsJournal.ts'
import { TransferItems } from './TransferItems.tsx'
import { previewDetail } from './preview.ts'

const identity = { serviceOrigin: 'https://branch.test', branchId: 'BRANCH', deviceId: 'DEVICE', employeeId: 'EMPLOYEE', deviceCredential: 'v1.device', employeeSessionToken: 'v1.session' }
const scope = { serviceOrigin: identity.serviceOrigin, branchId: identity.branchId, deviceId: identity.deviceId, employeeId: identity.employeeId }
const source = () => {
  const detail = previewDetail('SOURCE', 'A01'), first = detail.batches[0]!, line = first.lines[0]!
  return { ...detail, session: { ...detail.session, status: 'Ordering' as const, tableVersion: 1 }, hasOpenCancellationRequest: false,
    batches: [{ ...first, lines: [{ ...line, originalQuantity: 3, activeQuantity: 3, status: 'Active' as const, productionStationId: 'KITCHEN' }] }] }
}
const request = (): TransferItemsRequest => ({ schemaVersion: 1, commandRequestId: '11111111-2222-4333-8444-555555555555', sourceSessionId: 'SOURCE', sourceVersion: 1, destinationSessionId: 'DESTINATION', destinationVersion: 1, reason: 'Split guests', items: [{ orderLineId: source().batches[0]!.lines[0]!.orderLineId, quantity: 1, notifyQuantity: 1 }], previewToken: null })
const totals = (gross: number, discount = 0) => ({ itemGrossAmount: gross, lineDiscountAmount: discount, billDiscountAmount: 0, serviceChargeAmount: 0, vatInclusiveAmount: 0, roundingAdjustment: Math.floor(gross - discount) - (gross - discount), amountDue: Math.floor(gross - discount) })
const preview = (body = request()) => ({ schemaVersion: 1, branchId: 'BRANCH', commandRequestId: body.commandRequestId, sourceSessionId: body.sourceSessionId, destinationSessionId: body.destinationSessionId,
  sourceTableId: 'A01', destinationTableId: 'A02', sourceVersion: body.sourceVersion, destinationVersion: body.destinationVersion, sourceBefore: totals(300, 1), sourceAfter: totals(200, .67), destinationBefore: totals(0), destinationAfter: totals(100, .33),
  lines: body.items.map(line => ({ sourceOrderLineId: line.orderLineId, destinationOrderLineId: 'NEW-LINE', displayName: 'Captured item', availableQuantity: 3, movedQuantity: line.quantity, remainingQuantity: 3 - line.quantity, originalDiscountRequested: 1, remainingDiscountAllocation: .67, movedDiscountAllocation: .33 })), previewToken: 'A'.repeat(64) })
const receipt = (body: TransferItemsRequest) => ({ schemaVersion: 1, preview: preview(body), sourceVersion: body.sourceVersion + 1, destinationVersion: body.destinationVersion + 1, committedAt: '2026-12-06T00:00:00Z' })
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
const active = () => json({ schemaVersion: 1, includesAvailableTables: false, sessions: [{ tableSessionId: 'DESTINATION', tableId: 'A02', status: 'Ordering', tableVersion: 1 }] })

describe('transfer items strict contracts and durable journal', () => {
  it('binds identities, versions, selected quantities and financial totals then detaches immutable data', () => {
    const body = request(), data = preview(body), parsed = parseTransferItemsPreview(data, 'BRANCH', body)
    expect(Object.isFrozen(parsed)).toBe(true); expect(Object.isFrozen(parsed.lines)).toBe(true); expect(Object.isFrozen(parsed.sourceAfter)).toBe(true)
    for (const changed of [{ ...data, destinationSessionId: 'OTHER' }, { ...data, sourceVersion: 2 }, { ...data, branchId: 'OTHER' }, { ...data, previewToken: 'bad' }, { ...data, lines: [] }, { ...data, sourceAfter: { ...data.sourceAfter, amountDue: 999 } }])
      expect(() => parseTransferItemsPreview(changed, 'BRANCH', body)).toThrow()
    expect(() => parseTransferItemsReceipt(receipt(body), 'BRANCH', body)).toThrow()
    expect(parseTransferItemsReceipt(receipt(body), 'BRANCH', { ...body, previewToken: data.previewToken }).sourceVersion).toBe(2)
    expect(() => validateTransferItemsRequest({ ...body, items: [body.items[0], body.items[0]] })).toThrow()
    expect(() => validateTransferItemsRequest({ ...body, pin: 'PRIVATE' })).toThrow()
    expect(() => parseTransferItemsReceipt({ ...receipt(body), destinationVersion: 99 }, 'BRANCH', { ...body, previewToken: data.previewToken })).toThrow()
  })
  it('serializes competing tabs, isolates identity and refuses stale journal clear or missing preview', async () => {
    const factory = new IDBFactory(), first = createTransferItemsJournal(scope, factory), second = createTransferItemsJournal(scope, factory), intent = { ...request(), previewToken: 'A'.repeat(64) }
    await expect(first.add(request())).rejects.toThrow()
    const outcomes = await Promise.allSettled([first.add(intent), second.add({ ...intent, commandRequestId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' })])
    expect(outcomes.filter(value => value.status === 'fulfilled')).toHaveLength(1)
    const saved = (await first.load())!
    await expect(first.clear({ ...saved, commandRequestId: saved.commandRequestId === intent.commandRequestId ? 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' : intent.commandRequestId })).rejects.toThrow()
    expect(await createTransferItemsJournal({ ...scope, employeeId: 'OTHER' }, factory).load()).toBeNull()
    expect(await createTransferItemsJournal({ ...scope, deviceId: 'OTHER' }, factory).load()).toBeNull()
    expect(JSON.stringify(saved)).not.toMatch(/"(?:pin|deviceCredential|employeeSessionToken)"/i)
    await first.clear(saved); expect(await second.load()).toBeNull()
  })
  it('rejects invalid input before transport and authenticates preview/commit/owner GET separately', async () => {
    const calls: string[] = [], body = { ...request(), previewToken: 'A'.repeat(64) }
    const client = createOrderingClient(identity, { fetch: async (url, init) => {
      calls.push(init.method!); expect(new Headers(init.headers).get('Authorization')).toBe(`Device ${identity.deviceCredential}`)
      if (String(url).endsWith('/preview')) return json(preview())
      if (init.method === 'GET') return json(receipt(body))
      expect(JSON.parse(String(init.body))).toEqual(body); return json(receipt(body))
    } })
    await expect(client.commitTransferItems(request())).rejects.toThrow(); expect(calls).toHaveLength(0)
    expect((await client.previewTransferItems(request())).destinationSessionId).toBe('DESTINATION')
    await client.commitTransferItems(body); expect((await client.readTransferItems(body)).kind).toBe('ok'); expect(calls).toEqual(['POST', 'POST', 'GET'])
  })
})

describe('transfer items PC workflow', () => {
  async function select() {
    const user = userEvent.setup(); await screen.findByRole('option', { name: 'A02' })
    await user.selectOptions(screen.getByLabelText('โต๊ะรับรายการ'), 'DESTINATION'); await user.type(screen.getByLabelText('เหตุผลย้ายรายการ'), 'Split guests')
    await user.clear(screen.getByLabelText('จำนวนย้ายรายการ 1')); await user.type(screen.getByLabelText('จำนวนย้ายรายการ 1'), '1')
    await waitFor(() => expect((screen.getByRole('button', { name: 'แสดงยอดทั้งสองโต๊ะก่อนย้าย' }) as HTMLButtonElement).disabled).toBe(false))
    await user.click(screen.getByRole('button', { name: 'แสดงยอดทั้งสองโต๊ะก่อนย้าย' })); await screen.findByRole('region', { name: 'ยืนยันยอดย้ายรายการ' }); return user
  }
  it('requires preview before confirmation, saves intent before commit and invalidates changed choices', async () => {
    const factory = new IDBFactory(), journal = createTransferItemsJournal(scope, factory), calls: string[] = [], refresh = vi.fn()
    const client = createOrderingClient(identity, { fetch: async (url, init) => {
      if (init.method === 'GET') return active()
      calls.push(String(url)); const body = JSON.parse(String(init.body)) as TransferItemsRequest
      if (String(url).endsWith('/preview')) return json(preview(body))
      expect(await journal.load()).toEqual(body); return json(receipt(body))
    } })
    const view = render(<TransferItems port={{ client, factory }} detail={source()} refresh={refresh} />)
    expect(screen.queryByRole('button', { name: 'ยืนยันย้ายรายการตามยอดนี้' })).toBeNull()
    const user = await select(); expect(calls).toHaveLength(1)
    await user.clear(screen.getByLabelText('จำนวนแจ้งสถานีรายการ 1'))
    expect((screen.getByRole('button', { name: 'แสดงยอดทั้งสองโต๊ะก่อนย้าย' }) as HTMLButtonElement).disabled).toBe(true)
    await user.type(screen.getByLabelText('จำนวนแจ้งสถานีรายการ 1'), '1')
    await user.type(screen.getByLabelText('เหตุผลย้ายรายการ'), ' changed'); expect(screen.queryByRole('button', { name: 'ยืนยันย้ายรายการตามยอดนี้' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'แสดงยอดทั้งสองโต๊ะก่อนย้าย' })); await screen.findByRole('region', { name: 'ยืนยันยอดย้ายรายการ' })
    await user.click(screen.getByRole('button', { name: 'ยืนยันย้ายรายการตามยอดนี้' })); await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
    expect(await journal.load()).toBeNull(); expect(calls.filter(url => !url.endsWith('/preview'))).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'ตรวจสถานะใบแจ้งย้ายล่าสุด' })).toBeDefined()
    const other = createOrderingClient({ ...identity, employeeId: 'OTHER' }, { fetch: async () => active() })
    view.rerender(<TransferItems port={{ client: other, factory }} detail={null} refresh={refresh} />)
    expect(screen.queryByRole('button', { name: 'ตรวจสถานะใบแจ้งย้ายล่าสุด' })).toBeNull()
  })
  it('preserves accepted lost-response intent across remount and recovers by manual GET without another commit', async () => {
    const factory = new IDBFactory(), refresh = vi.fn(); let intent: TransferItemsRequest | undefined, commits = 0, reads = 0
    const client = createOrderingClient(identity, { fetch: async (url, init) => {
      if (String(url).includes('/transfer-items/') && init.method === 'GET') { reads++; return json(receipt(intent!)) }
      if (init.method === 'GET') return active()
      const body = JSON.parse(String(init.body)) as TransferItemsRequest
      if (String(url).endsWith('/preview')) return json(preview(body))
      commits++; intent = body; throw new Error('Response lost')
    } })
    const view = render(<TransferItems port={{ client, factory }} detail={source()} refresh={refresh} />)
    const user = await select(); await user.click(screen.getByRole('button', { name: 'ยืนยันย้ายรายการตามยอดนี้' })); await screen.findByText('ยังยืนยันผลย้ายรายการไม่ได้ กรุณาตรวจคำสั่งเดิมก่อนทำรายการใหม่')
    view.unmount(); render(<TransferItems port={{ client, factory }} detail={null} refresh={refresh} />)
    await screen.findByText('คำสั่งย้ายรายการเดิมรอยืนยันผล'); expect(commits).toBe(1); expect(reads).toBe(0)
    await user.click(screen.getByRole('button', { name: 'ตรวจผลย้ายรายการเดิม' })); await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
    expect(reads).toBe(1); expect(commits).toBe(1); expect(await createTransferItemsJournal(scope, factory).load()).toBeNull()
  })
  it('retains a404 intent, explicitly replays the same request and hides it for another employee', async () => {
    const factory = new IDBFactory(), intent = { ...request(), previewToken: 'A'.repeat(64) }, journal = createTransferItemsJournal(scope, factory)
    await journal.add(intent); const commits: unknown[] = []
    const client = createOrderingClient(identity, { fetch: async (_, init) => { if (init.method === 'GET') return json({ schemaVersion: 1, errorCode: 'TransferItemsNotFound' }, 404); commits.push(JSON.parse(String(init.body))); return json(receipt(intent)) } })
    const view = render(<TransferItems port={{ client, factory }} detail={null} refresh={() => {}} />)
    const user = userEvent.setup(); await screen.findByText('คำสั่งย้ายรายการเดิมรอยืนยันผล')
    await user.click(screen.getByRole('button', { name: 'ตรวจผลย้ายรายการเดิม' })); await screen.findByText('ยังไม่พบคำสั่งเดิม ยืนยันส่งคำสั่งเดิมซ้ำได้ ห้ามสร้างคำสั่งใหม่แทน')
    expect(await journal.load()).toEqual(intent); expect(commits).toHaveLength(0)
    view.unmount(); const other = createOrderingClient({ ...identity, employeeId: 'OTHER' }, { fetch: async () => active() })
    const foreign = render(<TransferItems port={{ client: other, factory }} detail={null} refresh={() => {}} />)
    await waitFor(() => expect(screen.queryByText('คำสั่งย้ายรายการเดิมรอยืนยันผล')).toBeNull()); expect(await journal.load()).toEqual(intent)
    foreign.unmount(); render(<TransferItems port={{ client, factory }} detail={null} refresh={() => {}} />)
    await screen.findByText('คำสั่งย้ายรายการเดิมรอยืนยันผล'); await user.click(screen.getByRole('button', { name: 'ยืนยันส่งคำสั่งย้ายรายการเดิมซ้ำ' }))
    await waitFor(() => expect(commits).toEqual([intent])); await waitFor(async () => expect(await journal.load()).toBeNull())
  })
  it('keeps uncertain intent when receipt validation or storage fails', async () => {
    const factory = new IDBFactory(), intent = { ...request(), previewToken: 'A'.repeat(64) }, journal = createTransferItemsJournal(scope, factory)
    await journal.add(intent)
    const client = createOrderingClient(identity, { fetch: async () => json({ ...receipt(intent), destinationVersion: 99 }) })
    render(<TransferItems port={{ client, factory }} detail={null} refresh={() => { throw new Error('Must not apply') }} />)
    await screen.findByText('คำสั่งย้ายรายการเดิมรอยืนยันผล'); await userEvent.click(screen.getByRole('button', { name: 'ตรวจผลย้ายรายการเดิม' }))
    await screen.findByText('ยังยืนยันผลย้ายรายการไม่ได้ กรุณาตรวจคำสั่งเดิมก่อนทำรายการใหม่'); expect(await journal.load()).toEqual(intent)
  })
  it.each(['TableVersionConflict', 'RequestIdConflict'])('handles explicit %s without losing uncertain command identity', async code => {
    const factory = new IDBFactory(), intent = { ...request(), previewToken: 'A'.repeat(64) }, journal = createTransferItemsJournal(scope, factory), refresh = vi.fn()
    await journal.add(intent)
    const client = createOrderingClient(identity, { fetch: async () => json({ schemaVersion: 1, errorCode: code }, 409) })
    render(<TransferItems port={{ client, factory }} detail={null} refresh={refresh} />)
    await screen.findByText('คำสั่งย้ายรายการเดิมรอยืนยันผล'); await userEvent.click(screen.getByRole('button', { name: 'ยืนยันส่งคำสั่งย้ายรายการเดิมซ้ำ' }))
    if (code === 'TableVersionConflict') {
      await screen.findByText('Branch ปฏิเสธการย้าย กรุณาตรวจข้อมูลและแสดงยอดใหม่ก่อนยืนยัน'); expect(await journal.load()).toBeNull(); expect(refresh).toHaveBeenCalledOnce()
    } else {
      await screen.findByText('ยังยืนยันผลย้ายรายการไม่ได้ กรุณาตรวจคำสั่งเดิมก่อนทำรายการใหม่'); expect(await journal.load()).toEqual(intent); expect(refresh).not.toHaveBeenCalled()
    }
  })
})

it('leaves a transfer pending on a stalled lookup until the operator reads the exact intent again', async () => {
  const factory = new IDBFactory(), intent = { ...request(), previewToken: 'A'.repeat(64) }, journal = createTransferItemsJournal(scope, factory)
  await journal.add(intent)
  const base = createOrderingClient(identity), refresh = vi.fn(), commit = vi.fn(base.commitTransferItems)
  const accepted = { kind: 'ok' as const, value: parseTransferItemsReceipt(receipt(intent), scope.branchId, intent) }
  let release!: (value: typeof accepted) => void
  const read = vi.fn(base.readTransferItems).mockImplementationOnce(() => new Promise(resolve => { release = resolve })).mockResolvedValueOnce(accepted)
  render(<TransferItems port={{ client: { ...base, readTransferItems: read, commitTransferItems: commit }, factory }} detail={null} refresh={refresh} />)
  const button = await screen.findByRole('button', { name: 'ตรวจผลย้ายรายการเดิม' })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    fireEvent.click(button)
    await act(() => vi.advanceTimersByTimeAsync(10000))
    expect(read.mock.calls[0][1]!.aborted).toBe(true)
    expect(button.hasAttribute('disabled')).toBe(false)
    expect(screen.getByRole('alert').textContent).toContain('ยังยืนยันผลย้ายรายการไม่ได้')
    await act(async () => { release(accepted) })
    expect(await journal.load()).toEqual(intent)
    expect(read).toHaveBeenCalledOnce()
    expect(refresh).not.toHaveBeenCalled()
  } finally { vi.useRealTimers() }
  fireEvent.click(button)
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
  expect(read.mock.calls.map(call => call[0])).toEqual([intent, intent])
  expect(commit).not.toHaveBeenCalled()
  expect(await journal.load()).toBeNull()
})

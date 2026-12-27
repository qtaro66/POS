import { StrictMode } from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it, vi } from 'vitest'
import { createOrderingClient, validateCommandSnapshot } from '../api/orderingClient.ts'
import { createCommandJournal } from './commandJournal.ts'
import { createCommandRecovery } from './commandRecovery.ts'
import { createBasketStore } from './basketStore.ts'
import { previewDetail } from './preview.ts'
import { CloseEmptyTable } from './CloseEmptyTable.tsx'

const identity = { serviceOrigin: 'https://branch.example.test', branchId: 'BRANCH', deviceId: 'DEVICE', employeeId: 'EMPLOYEE', deviceCredential: 'v1.test', employeeSessionToken: 'v1.session' }
const empty = { ...previewDetail('SESSION', 'A01'), billPreviewTotals: null, batches: [], session: { tableSessionId: 'SESSION', tableId: 'A01', status: 'Ordering' as const, tableVersion: 1 } }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
function receipt(status = 'BranchAccepted', session: string | null = 'SESSION', state = 'Closed', version = 2) {
  const missing = status === 'NoDurableResult'
  return { result: { schemaVersion: 1, requestId: 'CLOSE-1', status, tableSessionId: missing ? null : session,
    tableSessionStatus: missing ? null : state, tableVersion: missing ? null : version,
    errorCode: status === 'Rejected' ? 'TableHasRemainingItems' : null, serverReceivedAt: missing ? null : '2026-12-04T05:00:00Z', branchSequence: null }, validationDetails: null }
}
function harness(replies: (Response | Error)[] = [], factory = new IDBFactory(), employeeId = identity.employeeId) {
  const calls: { url: string; init: RequestInit }[] = []
  const client = createOrderingClient({ ...identity, employeeId }, { requestId: () => 'CLOSE-1', now: () => new Date('2026-12-04T05:00:00Z'),
    fetch: async (url, init) => { calls.push({ url, init }); const response = replies.shift(); if (response instanceof Error) throw response; if (!response) throw new Error('Unexpected request'); return response } })
  return { port: { client, factory }, calls }
}
async function confirm(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByLabelText('เหตุผลปิดโต๊ะ'), 'Opened wrong table')
  await user.click(screen.getByRole('button', { name: 'ปิดโต๊ะว่าง' }))
  await user.click(screen.getByRole('button', { name: 'ยืนยันปิดโต๊ะว่าง' }))
}
describe('close empty table and global recovery', () => {
  it('allows explicit closure of transferred-out rows while preserving their Active history', async () => {
    const h = harness([json(receipt())]), refresh = vi.fn(), user = userEvent.setup()
    const batch = previewDetail().batches[0]!, original = batch.lines[0]!
    const line = { ...original, activeQuantity: 0, transferredQuantity: original.originalQuantity, activeGrossAmount: 0, activeDiscountAmount: 0, activeNetAmount: 0 }
    const detail = { ...empty, batches: [{ ...batch, activeGrossAmount: 0, activeLineDiscountAmount: 0, activeItemNetAmount: 0, lines: [line] }] }
    render(<CloseEmptyTable port={h.port} detail={detail} refresh={refresh} />)
    await confirm(user)
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
    expect(h.calls).toHaveLength(1); expect(line.status).toBe('Active')
    expect(JSON.parse(h.calls[0].init.body as string).expectedVersion).toBe(1)
  })
  it('keeps active zero rows without transfer evidence and partially moved rows ineligible', async () => {
    const h = harness(), batch = previewDetail().batches[0]!, original = batch.lines[0]!
    const zero = { ...original, activeQuantity: 0, activeGrossAmount: 0, activeDiscountAmount: 0, activeNetAmount: 0 }
    const detail = { ...empty, batches: [{ ...batch, lines: [zero] }] }
    const view = render(<CloseEmptyTable port={h.port} detail={empty} refresh={vi.fn()} />)
    await screen.findByLabelText('เหตุผลปิดโต๊ะ')
    view.rerender(<CloseEmptyTable port={h.port} detail={detail} refresh={vi.fn()} />)
    expect(screen.queryByLabelText('เหตุผลปิดโต๊ะ')).toBeNull()
    view.rerender(<CloseEmptyTable port={h.port} detail={{ ...detail, batches: [{ ...batch, lines: [{ ...zero, activeQuantity: 1, transferredQuantity: 1 }] }] }} refresh={vi.fn()} />)
    expect(screen.queryByLabelText('เหตุผลปิดโต๊ะ')).toBeNull(); expect(h.calls).toHaveLength(0)
  })
  it('preserves an unsent local basket and blocks close before allocating a request', async () => {
    const h = harness(), user = userEvent.setup(), baskets = createBasketStore(h.port.factory)
    const scope = { ...h.port.client.scope, employeeId: h.port.client.employeeId, tableSessionId: 'SESSION' }
    const saved = await baskets.save({ ...scope, sessionMasterDataVersion: 'MASTER', lines: [{ sellableItemId: 'ITEM', quantity: 1, fulfillmentType: 'DineIn' }] }, null)
    render(<CloseEmptyTable port={h.port} detail={empty} refresh={vi.fn()} />)
    await confirm(user)
    await screen.findByText('ยังมีตะกร้าหรือคำขอส่งรายการค้างในเครื่อง กรุณาจัดการก่อนปิดโต๊ะ')
    expect(h.calls).toHaveLength(0); expect(await baskets.load(scope)).toEqual(saved)
    expect(await createCommandJournal(h.port.factory).list(h.port.client.scope)).toEqual([])
  })
  it('fails closed before transport when local journal storage is unavailable', async () => {
    const h = harness()
    vi.spyOn(h.port.factory, 'open').mockImplementation(() => { throw new Error('Unavailable') })
    render(<CloseEmptyTable port={h.port} detail={empty} refresh={vi.fn()} />)
    await screen.findByText('อ่านคำขอปิดโต๊ะค้างไม่ได้ กรุณาลองอ่านอีกครั้ง')
    expect(screen.queryByLabelText('เหตุผลปิดโต๊ะ')).toBeNull(); expect(h.calls).toHaveLength(0)
  })
  it('finalizes a durable rejection and refreshes without allocating a fresh command', async () => {
    const h = harness([json(receipt('Rejected', 'SESSION', 'Ordering', 1), 409)]), refresh = vi.fn(), user = userEvent.setup()
    render(<CloseEmptyTable port={h.port} detail={empty} refresh={refresh} />)
    await confirm(user)
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
    expect(h.calls).toHaveLength(1); expect(await createCommandJournal(h.port.factory).list(h.port.client.scope)).toEqual([])
  })
  it('requires a reason and confirmation, then refreshes the floor plan after durable close', async () => {
    const h = harness([json(receipt())]), refresh = vi.fn(), user = userEvent.setup()
    render(<StrictMode><CloseEmptyTable port={h.port} detail={empty} refresh={refresh} /></StrictMode>)
    expect((await screen.findByRole('button', { name: 'ปิดโต๊ะว่าง' })).hasAttribute('disabled')).toBe(true)
    await confirm(user)
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
    expect(h.calls).toHaveLength(1); expect(h.calls[0].url).toMatch(/\/tables\/close$/)
    expect(JSON.parse(h.calls[0].init.body as string).reason).toBe('Opened wrong table')
    expect(await createCommandJournal(h.port.factory).list(h.port.client.scope)).toEqual([])
  })
  it('recovers a committed lost response without requiring the now-closed session to be selected', async () => {
    const first = harness([new Error('Lost')]), refresh = vi.fn(), user = userEvent.setup()
    const view = render(<CloseEmptyTable port={first.port} detail={empty} refresh={refresh} />)
    await confirm(user)
    await screen.findByRole('button', { name: 'ตรวจผลปิดโต๊ะ CLOSE-1' })
    view.unmount()
    const next = harness([json(receipt())], first.port.factory)
    render(<CloseEmptyTable port={next.port} detail={null} refresh={refresh} />)
    await user.click(await screen.findByRole('button', { name: 'ตรวจผลปิดโต๊ะ CLOSE-1' }))
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
    expect(next.calls.map(call => call.init.method)).toEqual(['GET'])
  })
  it('checks NoDurableResult then explicitly retries the same bytes after reload', async () => {
    const first = harness([new Error('Lost')]), user = userEvent.setup(), refresh = vi.fn()
    const recovery = createCommandRecovery(first.port.client, createCommandJournal(first.port.factory))
    await recovery.send(first.port.client.prepareCloseTable('SESSION', 1, 'Reason'))
    const next = harness([json(receipt('NoDurableResult'), 404), json(receipt('NoDurableResult'), 404), json(receipt())], first.port.factory)
    render(<CloseEmptyTable port={next.port} detail={null} refresh={refresh} />)
    const check = await screen.findByRole('button', { name: 'ตรวจผลปิดโต๊ะ CLOSE-1' })
    expect(next.calls).toHaveLength(0)
    await user.click(check)
    expect(next.calls.map(call => call.init.method)).toEqual(['GET'])
    await user.click(await screen.findByRole('button', { name: 'ยืนยันส่งคำขอปิดโต๊ะเดิมซ้ำ' }))
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
    expect(next.calls.map(call => call.init.method)).toEqual(['GET', 'GET', 'POST'])
    expect(next.calls[2].init.body).toBe(first.calls[0].init.body)
  })
  it('does not show close controls for remaining items, payment lock or known balance', async () => {
    const h = harness(), view = render(<CloseEmptyTable port={h.port} detail={previewDetail()} refresh={vi.fn()} />)
    await waitFor(() => expect(screen.getByRole('region', { name: 'ปิดโต๊ะว่าง' })).toBeDefined())
    expect(screen.queryByLabelText('เหตุผลปิดโต๊ะ')).toBeNull()
    view.rerender(<CloseEmptyTable port={h.port} detail={{ ...empty, session: { ...empty.session, status: 'PaymentPending' } }} refresh={vi.fn()} />)
    expect(screen.queryByLabelText('เหตุผลปิดโต๊ะ')).toBeNull()
    view.rerender(<CloseEmptyTable port={h.port} detail={{ ...empty, billPreviewTotals: previewDetail().billPreviewTotals }} refresh={vi.fn()} />)
    expect(screen.queryByLabelText('เหตุผลปิดโต๊ะ')).toBeNull(); expect(h.calls).toHaveLength(0)
  })
  it('binds confirmation to the selected session and version', async () => {
    const h = harness(), user = userEvent.setup(), view = render(<CloseEmptyTable port={h.port} detail={empty} refresh={vi.fn()} />)
    await user.type(await screen.findByLabelText('เหตุผลปิดโต๊ะ'), 'Reason')
    await user.click(screen.getByRole('button', { name: 'ปิดโต๊ะว่าง' }))
    view.rerender(<CloseEmptyTable port={h.port} detail={{ ...empty, session: { ...empty.session, tableSessionId: 'OTHER', tableId: 'A02' } }} refresh={vi.fn()} />)
    expect(screen.queryByRole('button', { name: 'ยืนยันปิดโต๊ะว่าง' })).toBeNull(); expect(h.calls).toHaveLength(0)
  })
  it('blocks a replacement employee from taking over the pending close', async () => {
    const first = harness(), command = first.port.client.prepareCloseTable('SESSION', 1, 'Reason')
    await createCommandJournal(first.port.factory).add(first.port.client.snapshot(command))
    const next = harness([], first.port.factory, 'OTHER')
    render(<CloseEmptyTable port={next.port} detail={empty} refresh={vi.fn()} />)
    await screen.findByText('ให้พนักงานเดิมเข้าสู่ระบบเพื่อตรวจผลปิดโต๊ะ')
    expect(screen.queryByRole('button')).toBeNull(); expect(next.calls).toHaveLength(0)
  })
  it.each([['Ordering', 2], ['Closed', 1], ['Completed', 2]])('keeps wrong-state/version receipts unresolved: %s/%s', async (state, version) => {
    const h = harness([json(receipt('BranchAccepted', 'SESSION', state as string, version as number))]), user = userEvent.setup()
    render(<CloseEmptyTable port={h.port} detail={empty} refresh={vi.fn()} />)
    await confirm(user)
    await screen.findByText('ยังยืนยันผลปิดโต๊ะไม่ได้ ตรวจคำขอเดิมก่อนทำรายการใหม่')
    expect((await createCommandJournal(h.port.factory).list(h.port.client.scope))[0].state).toBe('pending')
  })
  it('rejects corrupted snapshots and invalid close reasons before transport', () => {
    const h = harness(), saved = h.port.client.snapshot(h.port.client.prepareCloseTable('SESSION', 1, 'Reason'))
    expect(validateCommandSnapshot(saved)).toEqual(saved)
    for (const reason of ['', ' ', ' reason ', 'line\nbreak', 'x'.repeat(501)]) expect(() => h.port.client.prepareCloseTable('SESSION', 1, reason)).toThrow()
    expect(() => validateCommandSnapshot({ ...saved, body: JSON.stringify({ ...JSON.parse(saved.body), expectedVersion: 0 }) })).toThrow()
    expect(h.calls).toHaveLength(0)
  })
})

it.each(['deadline', 'replacement'])('does not close from a stalled basket guard after %s', async mode => {
  const h = harness([json(receipt())]), refresh = vi.fn()
  const view = render(<CloseEmptyTable port={h.port} detail={empty} refresh={refresh} />)
  fireEvent.change(await screen.findByLabelText('เหตุผลปิดโต๊ะ'), { target: { value: 'Empty' } })
  fireEvent.click(screen.getByRole('button', { name: 'ปิดโต๊ะว่าง' }))
  const factory = h.port.factory
  const original = factory.open.bind(factory)
  let resume!: () => void
  vi.spyOn(factory, 'open').mockImplementationOnce((name, version) => {
    const paused = {} as IDBOpenDBRequest
    resume = () => {
      const request = original(name, version)
      request.onsuccess = event => {
        Object.defineProperty(paused, 'result', { value: request.result })
        paused.onsuccess!.call(paused, event)
      }
    }
    return paused
  })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    fireEvent.click(screen.getByRole('button', { name: 'ยืนยันปิดโต๊ะว่าง' }))
    if (mode === 'deadline') {
      await act(() => vi.advanceTimersByTimeAsync(10000))
      expect(screen.getByText('อ่านตะกร้าไม่ได้ ยังไม่ได้ส่งคำขอปิดโต๊ะ')).toBeDefined()
      expect(screen.getByRole('button', { name: 'ปิดโต๊ะว่าง' }).hasAttribute('disabled')).toBe(false)
    } else {
      view.rerender(<CloseEmptyTable port={h.port} detail={null} refresh={refresh} />)
      await act(() => vi.advanceTimersByTimeAsync(0))
      expect(vi.getTimerCount()).toBe(0)
    }
    await act(async () => {
      resume()
      await createBasketStore(factory).load({ ...h.port.client.scope, employeeId: identity.employeeId, tableSessionId: 'SESSION' })
    })
    expect(await createCommandJournal(factory).list(h.port.client.scope)).toEqual([])
    expect(h.calls).toHaveLength(0)
    expect(refresh).not.toHaveBeenCalled()
  } finally { vi.useRealTimers() }
  if (mode === 'deadline') {
    fireEvent.click(screen.getByRole('button', { name: 'ปิดโต๊ะว่าง' }))
    fireEvent.click(screen.getByRole('button', { name: 'ยืนยันปิดโต๊ะว่าง' }))
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
    expect(h.calls).toHaveLength(1)
  }
})

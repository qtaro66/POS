import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, expect, it, vi } from 'vitest'
import { createOrderingClient, type CommandResult } from '../api/orderingClient.ts'
import { createTransferItemsJournal } from './transferItemsJournal.ts'
import { previewDetail } from './preview.ts'
import { createCommandJournal } from './commandJournal.ts'
import { OpenRegisteredTable } from './OpenRegisteredTable.tsx'
import { ChangeTable } from './ChangeTable.tsx'
import { CloseEmptyTable } from './CloseEmptyTable.tsx'
import { TransferItems } from './TransferItems.tsx'
import { NoticeReprint } from './NoticeReprint.tsx'

const identity = { serviceOrigin: 'https://branch.test', branchId: 'BRANCH', deviceId: 'DEVICE', employeeId: 'EMPLOYEE', deviceCredential: 'v1.test', employeeSessionToken: 'v1.session' }
const source = previewDetail('SOURCE', 'A01')
const floor = [{ tableId: 'A02', displayName: 'A02' }]
const active = { kind: 'ok', value: { schemaVersion: 1, includesAvailableTables: false, sessions: [
  source.session, { ...source.session, tableSessionId: 'DESTINATION', tableId: 'A03' },
  { ...source.session, tableSessionId: 'PAYMENT', tableId: 'A04', status: 'PaymentPending' },
] } } as const
const tick = async (ms: number) => { await act(() => vi.advanceTimersByTimeAsync(ms)) }
const button = (name: string) => screen.getByRole('button', { name })
const fakeClock = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
afterEach(() => { vi.useRealTimers(); sessionStorage.clear() })

function held<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { resolve, promise }
}
function setup() {
  const factory = new IDBFactory(), fetch = vi.fn(), refresh = vi.fn()
  const base = createOrderingClient(identity, { fetch, requestId: () => 'REQUEST' })
  const client = { ...base, availableTables: vi.fn(base.availableTables), activeTables: vi.fn(base.activeTables), execute: vi.fn(base.execute) }
  return { port: { client, factory }, client, factory, fetch, refresh }
}

it('clears the previous open-table choices immediately, expires the replacement and ignores late availability', async () => {
  const { client, port, refresh, fetch } = setup()
  const late = held<typeof floor>()
  client.availableTables.mockResolvedValueOnce(floor).mockReturnValueOnce(late.promise).mockResolvedValueOnce([{ tableId: 'A03', displayName: 'A03' }])
  const panel = (version: number) => <OpenRegisteredTable port={port} refreshVersion={version} onOpened={refresh} />
  const view = render(panel(0))
  await screen.findByRole('button', { name: 'เปิดโต๊ะ A02' })
  fakeClock()
  view.rerender(panel(1))
  expect(screen.queryByRole('button', { name: 'เปิดโต๊ะ A02' })).toBeNull()
  await act(async () => { await createCommandJournal(port.factory).list(client.scope) })
  await tick(9999)
  expect(client.availableTables.mock.calls[1][0]!.aborted).toBe(false)
  await tick(1)
  expect(client.availableTables.mock.calls[1][0]!.aborted).toBe(true)
  expect(screen.getByText('อ่านผังโต๊ะไม่ได้')).toBeDefined()
  await tick(20000)
  expect(client.availableTables).toHaveBeenCalledTimes(2)
  await act(async () => { fireEvent.click(button('อ่านโต๊ะว่างอีกครั้ง')) })
  await act(async () => { late.resolve(floor) })
  expect(button('เปิดโต๊ะ A03')).toBeDefined()
  expect(screen.queryByText('อ่านผังโต๊ะไม่ได้')).toBeNull()
  expect(screen.queryByRole('button', { name: 'เปิดโต๊ะ A02' })).toBeNull()
  expect(fetch).not.toHaveBeenCalled()
})

it('never replaces an uncertain open request with an available table during a concurrent floor refresh', async () => {
  const { client, port, refresh, factory, fetch } = setup()
  const sent = held<CommandResult>()
  client.availableTables.mockResolvedValue(floor)
  client.execute.mockReturnValueOnce(sent.promise)
  const panel = (version: number) => <OpenRegisteredTable port={port} refreshVersion={version} onOpened={refresh} />
  const view = render(panel(0))
  fireEvent.click(await screen.findByRole('button', { name: 'เปิดโต๊ะ A02' }))
  await waitFor(() => expect(client.execute).toHaveBeenCalledOnce())
  view.rerender(panel(1))
  expect(button('กู้คำขอเปิดโต๊ะเดิม').hasAttribute('disabled')).toBe(true)
  await act(async () => { sent.resolve({ kind: 'uncertain', requestId: 'REQUEST', reason: 'network' }) })
  const retry = await screen.findByRole('button', { name: 'กู้คำขอเปิดโต๊ะเดิม' })
  expect(retry.hasAttribute('disabled')).toBe(false)
  expect(client.availableTables).toHaveBeenCalledOnce()
  const rows = await createCommandJournal(factory).list(client.scope)
  expect(rows.map(row => [row.command.requestId, row.state])).toEqual([['REQUEST', 'pending']])
  expect(refresh).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
})

it.each(['floor', 'session'])('a failed %s reload after durable opening never turns the accepted request back into a retry', async fault => {
  const { client, port, refresh, factory } = setup()
  client.availableTables.mockResolvedValueOnce(floor)
  if (fault === 'floor') client.availableTables.mockImplementationOnce(() => { throw new Error('offline') })
  else refresh.mockRejectedValueOnce(new Error('Offline'))
  client.availableTables.mockResolvedValueOnce([])
  client.execute.mockResolvedValueOnce({ kind: 'durable', response: { result: {
    schemaVersion: 1, requestId: 'REQUEST', tableSessionId: 'EXISTING', status: 'BranchAccepted', tableSessionStatus: 'Ordering',
    tableVersion: 2, branchSequence: null, serverReceivedAt: '2026-12-01T00:00:00Z', errorCode: null,
  }, validationDetails: null } })
  render(<OpenRegisteredTable port={port} refreshVersion={0} onOpened={refresh} />)
  fireEvent.click(await screen.findByRole('button', { name: 'เปิดโต๊ะ A02' }))
  if (fault === 'floor') {
    fireEvent.click(await screen.findByRole('button', { name: 'อ่านโต๊ะว่างอีกครั้ง' }))
  } else await screen.findByText('เปิดโต๊ะแล้ว แต่อ่านข้อมูลล่าสุดไม่ได้ กรุณารีเฟรชข้อมูล')
  // The session warning can render before the independent floor refresh starts.
  await screen.findByRole('region', { name: 'โต๊ะว่าง', busy: false })
  expect(screen.queryByText('อ่านผังโต๊ะไม่ได้')).toBeNull()
  expect(screen.queryByRole('button', { name: 'เปิดโต๊ะ A02' })).toBeNull()
  expect(client.availableTables).toHaveBeenCalledTimes(fault === 'floor' ? 3 : 2)
  expect(screen.queryByRole('button', { name: 'กู้คำขอเปิดโต๊ะเดิม' })).toBeNull()
  expect(screen.queryByText(/ตรวจคำขอเปิดโต๊ะไม่ได้/)).toBeNull()
  expect(refresh).toHaveBeenCalledExactlyOnceWith('EXISTING')
  expect(client.execute).toHaveBeenCalledOnce()
  expect(await createCommandJournal(factory).list(client.scope)).toEqual([])
})

it('keeps move drafts but drops the destination and confirmation when refreshed availability stalls', async () => {
  const { client, port, refresh, fetch } = setup()
  const late = held<typeof floor>()
  client.availableTables.mockResolvedValueOnce(floor).mockReturnValueOnce(late.promise).mockResolvedValueOnce(floor)
  const panel = (version: number) => <ChangeTable port={port} detail={source} refresh={refresh} refreshVersion={version} />
  const view = render(panel(0))
  await screen.findByRole('option', { name: 'A02' })
  fireEvent.change(screen.getByLabelText('โต๊ะปลายทาง'), { target: { value: 'A02' } })
  fireEvent.change(screen.getByLabelText('เหตุผลย้ายโต๊ะ'), { target: { value: 'Move' } })
  fireEvent.click(button('ย้ายโต๊ะ'))
  expect(button('ยืนยันย้ายโต๊ะ')).toBeDefined()
  fakeClock()
  view.rerender(panel(1))
  expect(screen.queryByRole('option', { name: 'A02' })).toBeNull()
  expect(screen.queryByText('ยืนยันย้ายโต๊ะ')).toBeNull()
  await tick(10000)
  expect(client.availableTables.mock.calls[1][0]!.aborted).toBe(true)
  expect(button('ย้ายโต๊ะ').hasAttribute('disabled')).toBe(true)
  await act(async () => { fireEvent.click(button('อ่านโต๊ะปลายทางอีกครั้ง')) })
  await act(async () => { late.resolve([{ tableId: 'OLD', displayName: 'OLD' }]) })
  expect(screen.getByRole('option', { name: 'A02' })).toBeDefined()
  expect(screen.queryByRole('option', { name: 'OLD' })).toBeNull()
  expect(screen.getByDisplayValue('Move')).toBeDefined()
  expect((screen.getByLabelText('โต๊ะปลายทาง') as HTMLSelectElement).value).toBe('')
  expect(button('ย้ายโต๊ะ').hasAttribute('disabled')).toBe(true)
  expect(screen.queryByText('อ่านโต๊ะปลายทางไม่ได้ กรุณารีเฟรชข้อมูล')).toBeNull()
  expect(fetch).not.toHaveBeenCalled()
})

it('a transfer destination retry preserves quantities and excludes self, locked tables and stale sessions', async () => {
  const { client, port, refresh, fetch } = setup()
  const late = held<Awaited<ReturnType<typeof client.activeTables>>>()
  client.activeTables.mockReturnValueOnce(late.promise).mockResolvedValueOnce(active)
  fakeClock()
  render(<TransferItems port={port} detail={source} refresh={refresh} />)
  fireEvent.change(screen.getByLabelText('เหตุผลย้ายรายการ'), { target: { value: 'Split' } })
  fireEvent.change(screen.getByLabelText('จำนวนย้ายรายการ 1'), { target: { value: '1' } })
  await act(async () => { await createTransferItemsJournal(client.noticeReprintScope, port.factory).load() })
  await tick(10000)
  expect(client.activeTables.mock.calls[0][0]!.aborted).toBe(true)
  expect(button('แสดงยอดทั้งสองโต๊ะก่อนย้าย').hasAttribute('disabled')).toBe(true)
  await tick(20000)
  expect(client.activeTables).toHaveBeenCalledOnce()
  await act(async () => { fireEvent.click(button('อ่านโต๊ะรับรายการอีกครั้ง')) })
  await act(async () => { late.resolve({ ...active, value: { ...active.value, sessions: [] } }) })
  expect(screen.getByDisplayValue('Split')).toBeDefined()
  expect((screen.getByLabelText('จำนวนย้ายรายการ 1') as HTMLInputElement).value).toBe('1')
  expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual(['เลือกโต๊ะที่เปิดอยู่', 'A03'])
  expect(screen.queryByText('อ่านโต๊ะปลายทางไม่ได้ กรุณาโหลดใหม่')).toBeNull()
  expect(fetch).not.toHaveBeenCalled()
})

it.each(['move', 'transfer'])('abandons %s choices when the selected table locks and reads them afresh when reopened', async kind => {
  const { client, port, refresh, fetch } = setup()
  client.availableTables.mockResolvedValueOnce(floor).mockImplementationOnce(() => new Promise(() => {}))
  client.activeTables.mockResolvedValueOnce(active).mockImplementationOnce(() => new Promise(() => {}))
  const Panel = kind === 'move' ? ChangeTable : TransferItems
  const choices = kind === 'move' ? client.availableTables : client.activeTables
  const option = kind === 'move' ? 'A02' : 'A03'
  const renderPanel = (locked: boolean) => <Panel port={port} detail={locked ? { ...source, session: { ...source.session, status: 'PaymentPending' } } : source} refresh={refresh} />
  const view = render(renderPanel(false))
  await screen.findByRole('option', { name: option })
  view.rerender(renderPanel(true))
  expect(screen.queryByRole('option')).toBeNull()
  view.rerender(renderPanel(false))
  expect(screen.queryByRole('option', { name: option })).toBeNull()
  await waitFor(() => expect(choices).toHaveBeenCalledTimes(2))
  view.unmount()
  expect(choices.mock.calls[1][0]!.aborted).toBe(true)
  expect(fetch).not.toHaveBeenCalled()
})

it.each([
  ['open', 'อ่านคำขอเปิดโต๊ะอีกครั้ง'],
  ['move', 'อ่านคำขอย้ายโต๊ะอีกครั้ง'],
  ['close', 'อ่านคำขอปิดโต๊ะอีกครั้ง'],
  ['transfer', 'อ่านคำขอย้ายรายการอีกครั้ง'],
  ['copy', 'อ่านคำขอสำเนาอีกครั้ง'],
])('never treats a stalled %s journal as empty and permits an explicit reread', async (kind, label) => {
  const { client, port, factory, refresh, fetch } = setup()
  const opening = vi.spyOn(factory, 'open').mockImplementationOnce(() => ({} as IDBOpenDBRequest))
  client.availableTables.mockResolvedValue(floor)
  client.activeTables.mockResolvedValue(active)
  fakeClock()
  render(kind === 'open' ? <OpenRegisteredTable port={port} refreshVersion={0} onOpened={refresh} />
    : kind === 'move' ? <ChangeTable port={port} detail={source} refresh={refresh} />
      : kind === 'close' ? <CloseEmptyTable port={port} detail={previewDetail('S-A08')} refresh={refresh} />
        : kind === 'transfer' ? <TransferItems port={port} detail={source} refresh={refresh} />
          : <NoticeReprint client={client} factory={factory} target={{ requestId: 'MOVE', tableSessionId: 'SOURCE', printJobId: 'ORIGINAL' }} />)
  await tick(10000)
  expect(opening).toHaveBeenCalledOnce()
  expect(screen.queryByText('เปิดโต๊ะ A02')).toBeNull()
  expect(screen.queryByText('ย้ายโต๊ะ')).toBeNull()
  expect(screen.queryByText('ปิดโต๊ะว่าง')).toBeNull()
  expect(client.execute).not.toHaveBeenCalled()
  vi.useRealTimers()
  fireEvent.click(button(label))
  if (kind === 'open') await screen.findByRole('button', { name: 'เปิดโต๊ะ A02' })
  if (kind === 'move') await screen.findByRole('option', { name: 'A02' })
  if (kind === 'close') await screen.findByLabelText('เหตุผลปิดโต๊ะ')
  if (kind === 'transfer') await screen.findByRole('option', { name: 'A03' })
  if (kind === 'copy') {
    fireEvent.change(screen.getByLabelText('เหตุผลพิมพ์สำเนาใบแจ้งย้าย'), { target: { value: 'Check' } })
    for (const box of screen.getAllByRole('checkbox')) fireEvent.click(box)
    await waitFor(() => expect(button('ยืนยันสร้างงานสำเนาใหม่').hasAttribute('disabled')).toBe(false))
  }
  expect(screen.queryByText(label)).toBeNull()
  expect(opening).toHaveBeenCalledTimes(2)
  expect(fetch).not.toHaveBeenCalled()
})

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createOrderingClient, validateCommandSnapshot } from '../api/orderingClient.ts'
import { createCommandJournal } from './commandJournal.ts'
import { createBasketStore } from './basketStore.ts'
import { previewDetail } from './preview.ts'
import type { SessionDetail } from '../api/orderingContracts.ts'
import { ChangeTable } from './ChangeTable.tsx'

const identity = { serviceOrigin: 'https://branch.example.test', branchId: 'BRANCH', deviceId: 'DEVICE', employeeId: 'EMPLOYEE', deviceCredential: 'v1.test', employeeSessionToken: 'v1.session' }
const detail = { ...previewDetail('SESSION', 'A01'), session: { tableSessionId: 'SESSION', tableId: 'A01', status: 'Ordering' as const, tableVersion: 1 } }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
function receipt(status = 'BranchAccepted', state = 'Ordering', version = 2, session = 'SESSION') {
  const missing = status === 'NoDurableResult'
  return { result: { schemaVersion: 1, requestId: 'MOVE-1', status, tableSessionId: missing ? null : session,
    tableSessionStatus: missing ? null : state, tableVersion: missing ? null : version,
    errorCode: status === 'Rejected' ? 'DestinationTableMustBeAvailable' : null,
    serverReceivedAt: missing ? null : '2026-12-04T15:00:00Z', branchSequence: null }, validationDetails: null }
}
function harness(replies: (Response | Error)[] = [], factory = new IDBFactory(), employeeId = identity.employeeId, floorFails = false) {
  const calls: { url: string; init: RequestInit }[] = []
  const client = createOrderingClient({ ...identity, employeeId }, { requestId: () => 'MOVE-1', now: () => new Date('2026-12-04T15:00:00Z'),
    fetch: async (url, init) => {
      if (url.endsWith('/floor-plan')) {
        if (floorFails) throw new Error('Unavailable')
        return json({ schemaVersion: 1, tables: ['A02', 'A03'].map(tableId => ({ tableId, displayName: tableId, status: 'Available', tableSessionId: null })) })
      }
      calls.push({ url, init }); const reply = replies.shift()
      if (reply instanceof Error) throw reply
      if (!reply) throw new Error('Unexpected request')
      return reply
    } })
  return { port: { client, factory }, calls }
}
async function choose(user: ReturnType<typeof userEvent.setup>) {
  await screen.findByRole('option', { name: 'A02' })
  await user.selectOptions(screen.getByLabelText('โต๊ะปลายทาง'), 'A02')
  await user.type(screen.getByLabelText('เหตุผลย้ายโต๊ะ'), 'Guest moved')
  await user.click(screen.getByRole('button', { name: 'ย้ายโต๊ะ' }))
}
async function send(user: ReturnType<typeof userEvent.setup>) {
  await choose(user); await user.click(screen.getByRole('button', { name: 'ยืนยันย้ายโต๊ะ' }))
}

describe('change table with preserved session and global command recovery', () => {
  beforeEach(() => sessionStorage.clear())
  it('defaults station quantities, supports a subset/deselection and hides controls for stationless lines', async () => {
    const h = harness([json(receipt())]), user = userEvent.setup()
    const source = { ...detail, batches: detail.batches.map(batch => ({ ...batch, lines: batch.lines.map((line, index) => index === 1 ? { ...line, productionStationId: null } : line) })) }
    render(<ChangeTable port={h.port} detail={source} refresh={vi.fn()} />)
    await screen.findByRole('checkbox', { name: 'แจ้ง KITCHEN' })
    expect((screen.getByRole('checkbox', { name: 'แจ้ง KITCHEN' }) as HTMLInputElement).checked).toBe(true)
    expect(screen.queryByLabelText('จำนวนแจ้งรายการ 2')).toBeNull()
    const quantity = screen.getByLabelText('จำนวนแจ้งรายการ 1')
    await user.clear(quantity); await user.type(quantity, '1')
    await send(user); await screen.findByText('ย้ายโต๊ะแล้ว')
    expect(JSON.parse(h.calls[0].init.body as string).notificationSelections).toEqual([{ orderLineId: 'SESSION:L1', quantity: 1 }])
    expect(screen.getByRole('button', { name: 'ตรวจสถานะใบแจ้งย้ายล่าสุด' })).toBeDefined()
    expect(h.calls).toHaveLength(1)
  })
  it('invalidates confirmation on choice changes and on appended lines even at the same table version', async () => {
    const h = harness(), user = userEvent.setup(), view = render(<ChangeTable port={h.port} detail={detail} refresh={vi.fn()} />)
    await choose(user); await user.click(screen.getByRole('checkbox', { name: 'แจ้ง KITCHEN' }))
    expect(screen.queryByRole('button', { name: 'ยืนยันย้ายโต๊ะ' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'ย้ายโต๊ะ' }))
    view.rerender(<ChangeTable port={h.port} detail={{ ...detail, batches: [...detail.batches, { ...detail.batches[0], orderBatchId: 'APPENDED', lines: [{ ...detail.batches[0].lines[0], orderLineId: 'NEW-LINE' }] }] }} refresh={vi.fn()} />)
    expect(screen.queryByRole('button', { name: 'ยืนยันย้ายโต๊ะ' })).toBeNull(); expect(h.calls).toHaveLength(0)
  })
  it('blocks invalid quantities and missing legacy routing metadata before any move POST', async () => {
    const h = harness(), user = userEvent.setup(), view = render(<ChangeTable port={h.port} detail={detail} refresh={vi.fn()} />)
    await screen.findByRole('checkbox', { name: 'แจ้ง KITCHEN' })
    await user.clear(screen.getByLabelText('จำนวนแจ้งรายการ 1')); await user.type(screen.getByLabelText('จำนวนแจ้งรายการ 1'), '99')
    await choose(user)
    expect(screen.queryByRole('button', { name: 'ยืนยันย้ายโต๊ะ' })).toBeNull()
    expect(screen.getByRole('button', { name: 'ย้ายโต๊ะ' }).hasAttribute('disabled')).toBe(true)
    const legacy = { ...detail, batches: detail.batches.map(batch => ({ ...batch, lines: batch.lines.map(line => ({ ...line, productionStationId: undefined })) })) }
    view.rerender(<ChangeTable port={h.port} detail={legacy} refresh={vi.fn()} />)
    await screen.findByText('ข้อมูลสถานีของรายการไม่ครบ กรุณารีเฟรชข้อมูลก่อนย้ายโต๊ะ')
    expect(h.calls).toHaveLength(0)
  })
  it('retains latest confirmed reference after reload without automatically querying status and hides it from another employee', async () => {
    const h = harness([json(receipt())]), user = userEvent.setup(), view = render(<ChangeTable port={h.port} detail={detail} refresh={vi.fn()} />)
    await send(user); await screen.findByText('ย้ายโต๊ะแล้ว'); view.unmount()
    const next = harness([], h.port.factory)
    const mounted = render(<ChangeTable port={next.port} detail={null} refresh={vi.fn()} />)
    expect(await screen.findByRole('button', { name: 'ตรวจสถานะใบแจ้งย้ายล่าสุด' })).toBeDefined(); expect(next.calls).toHaveLength(0)
    mounted.unmount()
    render(<ChangeTable port={harness([], h.port.factory, 'OTHER').port} detail={null} refresh={vi.fn()} />)
    expect(screen.queryByRole('button', { name: 'ตรวจสถานะใบแจ้งย้ายล่าสุด' })).toBeNull()
  })
  it('keeps accepted movement final when the local status reference cannot be saved', async () => {
    const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Blocked') })
    try {
      const h = harness([json(receipt())]), user = userEvent.setup(), refresh = vi.fn()
      render(<ChangeTable port={h.port} detail={detail} refresh={refresh} />)
      await send(user)
      await screen.findByText('ย้ายโต๊ะแล้ว แต่บันทึกลิงก์สถานะในเครื่องไม่ได้')
      await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
      expect(screen.getByRole('button', { name: 'ตรวจสถานะใบแจ้งย้ายล่าสุด' })).toBeDefined()
      expect(h.calls).toHaveLength(1)
      expect(await createCommandJournal(h.port.factory).list(h.port.client.scope)).toEqual([])
    } finally { blocked.mockRestore() }
  })
  it('requires destination/reason/confirmation, keeps a saved basket and refreshes after durable acceptance', async () => {
    const h = harness([json(receipt())]), user = userEvent.setup(), refresh = vi.fn()
    const baskets = createBasketStore(h.port.factory), scope = { ...h.port.client.scope, employeeId: identity.employeeId, tableSessionId: 'SESSION' }
    const saved = await baskets.save({ ...scope, sessionMasterDataVersion: 'MASTER', lines: [{ sellableItemId: 'ITEM', quantity: 1, fulfillmentType: 'DineIn' }] }, null)
    render(<ChangeTable port={h.port} detail={detail} refresh={refresh} />)
    expect((await screen.findByRole('button', { name: 'ย้ายโต๊ะ' })).hasAttribute('disabled')).toBe(true)
    await choose(user); expect(h.calls).toHaveLength(0)
    await user.click(screen.getByRole('button', { name: 'ยืนยันย้ายโต๊ะ' }))
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
    expect(h.calls[0].url).toMatch(/\/tables\/change$/)
    expect(JSON.parse(h.calls[0].init.body as string)).toMatchObject({ context: { tableSessionId: 'SESSION' }, expectedVersion: 1, destinationTableId: 'A02', reason: 'Guest moved' })
    expect(await baskets.load(scope)).toEqual(saved)
    expect(await createCommandJournal(h.port.factory).list(h.port.client.scope)).toEqual([])
  })
  it('invalidates confirmation after destination or table version changes', async () => {
    const h = harness(), user = userEvent.setup(), view = render(<ChangeTable port={h.port} detail={detail} refresh={vi.fn()} />)
    await choose(user); await user.selectOptions(screen.getByLabelText('โต๊ะปลายทาง'), 'A03')
    expect(screen.queryByRole('button', { name: 'ยืนยันย้ายโต๊ะ' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'ย้ายโต๊ะ' }))
    view.rerender(<ChangeTable port={h.port} detail={{ ...detail, session: { ...detail.session, tableVersion: 2 } }} refresh={vi.fn()} />)
    expect(screen.queryByRole('button', { name: 'ยืนยันย้ายโต๊ะ' })).toBeNull(); expect(h.calls).toHaveLength(0)
  })
  it('recovers a lost committed result globally with GET and no selected detail', async () => {
    const first = harness([new Error('Lost')]), user = userEvent.setup()
    const view = render(<ChangeTable port={first.port} detail={detail} refresh={vi.fn()} />)
    await send(user); await screen.findByText('ยังยืนยันผลย้ายโต๊ะไม่ได้ ตรวจคำขอเดิมก่อนทำรายการใหม่'); view.unmount()
    const next = harness([json(receipt())], first.port.factory), refresh = vi.fn()
    render(<ChangeTable port={next.port} detail={null} refresh={refresh} />)
    await user.click(await screen.findByRole('button', { name: 'ตรวจผลย้ายโต๊ะ MOVE-1' }))
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
    expect(next.calls.map(call => call.init.method)).toEqual(['GET'])
  })
  it('requires explicit check and another status read before an unsent byte-identical retry', async () => {
    const first = harness([new Error('Unsent')]), user = userEvent.setup()
    const view = render(<ChangeTable port={first.port} detail={detail} refresh={vi.fn()} />)
    await send(user); await screen.findByText('ยังยืนยันผลย้ายโต๊ะไม่ได้ ตรวจคำขอเดิมก่อนทำรายการใหม่'); view.unmount()
    const next = harness([json(receipt('NoDurableResult'), 404), json(receipt('NoDurableResult'), 404), json(receipt())], first.port.factory), refresh = vi.fn()
    render(<ChangeTable port={next.port} detail={null} refresh={refresh} />)
    expect(next.calls).toHaveLength(0)
    await user.click(await screen.findByRole('button', { name: 'ตรวจผลย้ายโต๊ะ MOVE-1' }))
    await user.click(await screen.findByRole('button', { name: 'ยืนยันส่งคำขอย้ายโต๊ะเดิมซ้ำ' }))
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
    expect(next.calls.map(call => call.init.method)).toEqual(['GET', 'GET', 'POST'])
    expect(next.calls[2].init.body).toBe(first.calls[0].init.body)
  })
  it('prevents another employee taking over the original move', async () => {
    const first = harness(), command = first.port.client.prepareChangeTable('SESSION', 1, 'A02', 'Reason')
    await createCommandJournal(first.port.factory).add(first.port.client.snapshot(command))
    const next = harness([], first.port.factory, 'OTHER')
    render(<ChangeTable port={next.port} detail={detail} refresh={vi.fn()} />)
    await screen.findByText('ให้พนักงานเดิมเข้าสู่ระบบเพื่อตรวจผลย้ายโต๊ะ')
    expect(screen.queryByRole('button')).toBeNull(); expect(next.calls).toHaveLength(0)
  })
  it.each([['Closed', 2, 'SESSION'], ['Ordering', 1, 'SESSION'], ['Ordering', 2, 'OTHER']])('retains pending command for a mismatched receipt %s/%s/%s', async (state, version, session) => {
    const h = harness([json(receipt('BranchAccepted', state, version, session))]), user = userEvent.setup()
    render(<ChangeTable port={h.port} detail={detail} refresh={vi.fn()} />)
    await send(user); await screen.findByText('ยังยืนยันผลย้ายโต๊ะไม่ได้ ตรวจคำขอเดิมก่อนทำรายการใหม่')
    expect((await createCommandJournal(h.port.factory).list(h.port.client.scope))[0].state).toBe('pending')
  })
  it('finalizes a durable rejection without issuing a replacement request', async () => {
    const h = harness([json(receipt('Rejected', 'Ordering', 1), 409)]), user = userEvent.setup(), refresh = vi.fn()
    render(<ChangeTable port={h.port} detail={detail} refresh={refresh} />)
    await send(user); await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
    expect(h.calls).toHaveLength(1); expect(await createCommandJournal(h.port.factory).list(h.port.client.scope)).toEqual([])
  })
  it('fails closed without destination registry or local journal storage', async () => {
    const h = harness([], new IDBFactory(), identity.employeeId, true)
    const view = render(<ChangeTable port={h.port} detail={detail} refresh={vi.fn()} />)
    await screen.findByText('อ่านโต๊ะปลายทางไม่ได้ กรุณารีเฟรชข้อมูล')
    expect((await screen.findByRole('button', { name: 'ย้ายโต๊ะ' })).hasAttribute('disabled')).toBe(true)
    expect(h.calls).toHaveLength(0); view.unmount()
    const storage = harness()
    vi.spyOn(storage.port.factory, 'open').mockImplementation(() => { throw new Error('Unavailable') })
    render(<ChangeTable port={storage.port} detail={detail} refresh={vi.fn()} />)
    await screen.findByText('อ่านคำขอย้ายโต๊ะค้างไม่ได้ กรุณาลองอ่านอีกครั้ง')
    expect(screen.queryByLabelText('โต๊ะปลายทาง')).toBeNull(); expect(storage.calls).toHaveLength(0)
  })
  it('hides new move controls while payment is locked and validates restored destination/version/reason', () => {
    const h = harness()
    render(<ChangeTable port={h.port} detail={{ ...detail, session: { ...detail.session, status: 'PaymentPending' } }} refresh={vi.fn()} />)
    expect(screen.queryByLabelText('โต๊ะปลายทาง')).toBeNull()
    const saved = h.port.client.snapshot(h.port.client.prepareChangeTable('SESSION', 1, 'A02', 'Reason'))
    expect(validateCommandSnapshot(saved)).toEqual(saved)
    for (const fields of [{ destinationTableId: '' }, { expectedVersion: 0 }, { reason: ' reason ' }]) {
      expect(() => validateCommandSnapshot({ ...saved, body: JSON.stringify({ ...JSON.parse(saved.body), ...fields }) })).toThrow()
    }
  })
})

describe('whole-table move review', () => {
  beforeEach(() => sessionStorage.clear())
  const reason = () => screen.getByLabelText('เหตุผลย้ายโต๊ะ') as HTMLInputElement
  const destination = () => screen.getByLabelText('โต๊ะปลายทาง') as HTMLSelectElement
  const quantity = () => screen.getByLabelText('จำนวนแจ้งรายการ 1') as HTMLInputElement
  const confirm = () => screen.queryByRole('button', { name: 'ยืนยันย้ายโต๊ะ' })
  const review = () => screen.getByRole('region', { name: 'ตรวจสอบรายการย้ายโต๊ะ' })
  const start = () => fireEvent.click(screen.getByRole('button', { name: 'ย้ายโต๊ะ' }))
  function open(current: typeof detail = detail) {
    const h = harness([json(receipt())]), refresh = vi.fn()
    const panel = (value: SessionDetail | null, version = 0) => <ChangeTable port={h.port} detail={value} refresh={refresh} refreshVersion={version} />
    const view = render(panel(current))
    return { ...h, refresh, show: (value: SessionDetail | null, version = 0) => view.rerender(panel(value, version)) }
  }

  it('shows the reason, fulfillment, per-unit options, notes and actual notice choices before sending exactly the reviewed quantities', async () => {
    const first = detail.batches[0].lines[0]
    const sameName = { ...detail.batches[0].lines[1], displayName: first.displayName }
    const { calls, refresh } = open({ ...detail, batches: [{ ...detail.batches[0], lines: [first, sameName] }, detail.batches[1]] })
    const user = userEvent.setup()
    await screen.findByRole('checkbox', { name: 'แจ้ง KITCHEN' })
    const groups = screen.getAllByRole('group')
    expect(groups[0].textContent).toContain('ทานที่ร้าน')
    expect(groups[1].textContent).toContain('กลับบ้าน')
    fireEvent.change(quantity(), { target: { value: '1' } })
    await user.click(screen.getByRole('checkbox', { name: 'แจ้ง BAR' }))
    await choose(user)
    const summary = review()
    expect(summary.textContent).toContain('เหตุผล: Guest moved')
    const rows = within(summary).getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    for (const value of ['รายการ 1', 'ทานที่ร้าน', 'ไข่ดาว ×1 ต่อหน่วย', 'ไม่ใส่ต้นหอม', 'แจ้ง KITCHEN 1 จาก 2']) expect(rows[0].textContent).toContain(value)
    for (const value of ['รายการ 2', 'กลับบ้าน', 'หวานน้อย', 'ไม่แจ้ง BAR', 'พนักงานเช็คอาหารดำเนินการ']) expect(rows[1].textContent).toContain(value)
    expect(rows[1].textContent).not.toContain('ไข่ดาว')
    expect(calls).toHaveLength(0)
    await user.click(confirm()!)
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
    expect(calls).toHaveLength(1)
    expect(JSON.parse(calls[0].init.body as string)).toMatchObject({ reason: 'Guest moved', destinationTableId: 'A02',
      notificationSelections: [{ orderLineId: 'SESSION:L1', quantity: 1 }, { orderLineId: 'SESSION:L2', quantity: 0 }] })
  })

  it('keeps a stationless row visible but omits it from the station selection payload', async () => {
    const batch = detail.batches[0], user = userEvent.setup()
    const { calls } = open({ ...detail, batches: [{ ...batch, lines: [batch.lines[0], { ...batch.lines[1], productionStationId: null }] }] })
    await choose(user)
    expect(review().textContent).toContain('แจ้ง KITCHEN 2 จาก 2')
    expect(review().textContent).toContain('ไม่มีสถานี')
    expect(review().textContent).toContain('พนักงานเช็คอาหารดำเนินการ')
    await user.click(confirm()!)
    await screen.findByText('ย้ายโต๊ะแล้ว')
    expect(JSON.parse(calls[0].init.body as string).notificationSelections).toEqual([{ orderLineId: 'SESSION:L1', quantity: 2 }])
  })

  it('still offers an explicit empty move with no station jobs selected', async () => {
    const { calls } = open({ ...detail, batches: [] }), user = userEvent.setup()
    await choose(user)
    expect(review().textContent).toContain('ไม่มีรายการที่ต้องย้าย')
    expect(within(review()).queryByRole('list')).toBeNull()
    await user.click(confirm()!)
    await screen.findByText('ย้ายโต๊ะแล้ว')
    expect(JSON.parse(calls[0].init.body as string).notificationSelections).toEqual([])
  })

  it.each(['session', 'table', 'fulfillment', 'note', 'station', 'version', 'locked', 'missing'])('retires move choices across a changed %s and return to the previous source', async change => {
    const { show, calls } = open()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('checkbox', { name: 'แจ้ง KITCHEN' }))
    await choose(user)
    expect(confirm()).not.toBeNull()
    const replacement = { ...detail, session: { ...detail.session } }
    if (change === 'session') replacement.session.tableSessionId = 'SECOND'
    if (change === 'table') replacement.session.tableId = 'A04'
    if (change === 'version') replacement.session.tableVersion++
    if (['fulfillment', 'note', 'station'].includes(change)) {
      const patch = change === 'note' ? { comment: 'New note' } : change === 'station' ? { productionStationId: 'NEW' } : { fulfillmentType: 'Takeaway' as const }
      replacement.batches = detail.batches.map(batch => ({ ...batch, lines: batch.lines.map(line => ({ ...line, ...patch })) }))
    }
    show(change === 'missing' ? null : change === 'locked' ? { ...replacement, session: { ...replacement.session, status: 'PaymentPending' } } : replacement)
    expect(confirm()).toBeNull()
    if (!['missing', 'locked'].includes(change)) expect(reason().value).toBe('')
    show(detail)
    await screen.findByRole('option', { name: 'A02' })
    expect(confirm()).toBeNull()
    expect(destination().value).toBe('')
    expect(reason().value).toBe('')
    expect(quantity().value).toBe('2')
    expect(calls).toHaveLength(0)
  })

  it('keeps a draft on an availability-only refresh and requires a new destination and review', async () => {
    const { show, calls } = open(), user = userEvent.setup()
    await user.click(await screen.findByRole('checkbox', { name: 'แจ้ง KITCHEN' }))
    await choose(user)
    show(detail, 1)
    await screen.findByRole('option', { name: 'A02' })
    expect(reason().value).toBe('Guest moved')
    expect(quantity().value).toBe('0')
    expect(destination().value).toBe('')
    expect(confirm()).toBeNull()
    await user.selectOptions(destination(), 'A03')
    start()
    expect(review().textContent).toContain('ไม่แจ้ง KITCHEN')
    expect(review().textContent).toContain('A03')
    expect(calls).toHaveLength(0)
  })
})

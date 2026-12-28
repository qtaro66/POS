import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it, vi } from 'vitest'
import { createOrderingClient } from '../api/orderingClient.ts'
import { validateNoticeCopyIntent, parseNoticeCopyReceipt, type NoticeCopyIntent } from '../api/noticeReprintContracts.ts'
import { createNoticeCopyJournal } from './noticeReprintJournal.ts'
import { NoticeReprint } from './NoticeReprint.tsx'

const identity = { serviceOrigin: 'https://branch.test', branchId: 'BRANCH', deviceId: 'DEVICE', employeeId: 'EMPLOYEE', deviceCredential: 'v1.device', employeeSessionToken: 'v1.session' }
const target = { requestId: 'MOVE-1', tableSessionId: 'SESSION-1', printJobId: 'ORIGINAL' }
const commandId = '11111111-2222-4333-8444-555555555555'
const intent = (): NoticeCopyIntent => ({ schemaVersion: 1, commandRequestId: commandId, reason: 'Inspected', printerInspected: true, duplicateRiskAccepted: true })
const receipt = (id = commandId) => ({ schemaVersion: 1, branchId: 'BRANCH', commandRequestId: id, moveRequestId: 'MOVE-1', tableSessionId: 'SESSION-1',
  originalPrintJobId: 'ORIGINAL', reprintPrintJobId: 'NEW-COPY', transferEventId: 'TRF-000001', targetStationId: null, queuedAt: '2026-12-06T00:00:00Z' })
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
const scope = { serviceOrigin: identity.serviceOrigin, branchId: identity.branchId, deviceId: identity.deviceId, employeeId: identity.employeeId }

describe('notice copy contracts and durable intent', () => {
  it.each(['printerInspected', 'duplicateRiskAccepted'])('requires %s acknowledgement', field => expect(() => validateNoticeCopyIntent({ ...intent(), [field]: false })).toThrow())
  it('rejects PIN or credential fields and binds copy receipts to all selected identities', () => {
    expect(() => validateNoticeCopyIntent({ ...intent(), pin: 'PRIVATE' })).toThrow()
    for (const [field, value] of Object.entries({ branchId: 'OTHER', moveRequestId: 'OTHER', tableSessionId: 'OTHER', originalPrintJobId: 'OTHER', commandRequestId: 'OTHER', reprintPrintJobId: 'ORIGINAL' }))
      expect(() => parseNoticeCopyReceipt({ ...receipt(), [field]: value }, 'BRANCH', commandId, target)).toThrow()
    expect(Object.isFrozen(parseNoticeCopyReceipt(receipt(), 'BRANCH', commandId, target))).toBe(true)
  })
  it('serializes competing tabs, rejects stale clears and isolates employee and job scopes', async () => {
    const factory = new IDBFactory(), first = createNoticeCopyJournal(scope, target, factory), second = createNoticeCopyJournal(scope, target, factory)
    const outcomes = await Promise.allSettled([first.add(intent()), second.add({ ...intent(), commandRequestId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' })])
    expect(outcomes.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    const saved = (await first.load())!
    await expect(first.clear({ ...saved, commandRequestId: saved.commandRequestId === commandId ? 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' : commandId })).rejects.toThrow()
    expect(await createNoticeCopyJournal({ ...scope, employeeId: 'OTHER' }, target, factory).load()).toBeNull()
    expect(await createNoticeCopyJournal(scope, { ...target, printJobId: 'OTHER' }, factory).load()).toBeNull()
    expect(JSON.stringify(saved)).not.toMatch(/pin|credential|token/i)
    await first.clear(saved); expect(await second.load()).toBeNull()
  })
  it('sends one authenticated no-PIN POST and keeps status reads separate', async () => {
    const calls: string[] = []
    const client = createOrderingClient(identity, { fetch: async (url, init) => {
      calls.push(init.method!); expect(new Headers(init.headers).get('Authorization')).toBe(`Device ${identity.deviceCredential}`)
      if (init.method === 'POST') { expect(JSON.parse(String(init.body))).toEqual(intent()); expect(String(url)).toContain('/notices/ORIGINAL/reprints'); return json(receipt()) }
      return json({ receipt: receipt(), status: 'PrintQueued', attemptCount: 0 })
    } })
    expect(await client.queueNoticeReprint(target, intent())).toEqual(receipt())
    expect((await client.noticeReprintStatus(commandId, target)).kind).toBe('ok'); expect(calls).toEqual(['POST', 'GET'])
  })
})

describe('notice copy PC workflow', () => {
  async function acknowledge() {
    const user = userEvent.setup()
    await user.type(screen.getByRole('textbox', { name: 'เหตุผลพิมพ์สำเนาใบแจ้งย้าย' }), 'Inspected')
    await user.click(screen.getByRole('checkbox', { name: 'ตรวจเครื่องพิมพ์จริงแล้ว' }))
    await user.click(screen.getByRole('checkbox', { name: 'ยอมรับความเสี่ยงที่กระดาษอาจพิมพ์ซ้ำ' }))
    await waitFor(() => expect((screen.getByRole('button', { name: 'ยืนยันสร้างงานสำเนาใหม่' }) as HTMLButtonElement).disabled).toBe(false))
    return user
  }
  it('persists before its sole POST and exposes no PIN prompt', async () => {
    const factory = new IDBFactory(); let calls = 0
    const journal = createNoticeCopyJournal(scope, target, factory)
    const client = createOrderingClient(identity, { fetch: async (_, init) => {
      calls++; const body = JSON.parse(String(init.body)); expect(await journal.load()).toEqual(body); expect(body.pin).toBeUndefined()
      return json(receipt(body.commandRequestId))
    } })
    render(<NoticeReprint client={client} target={target} factory={factory} />)
    expect(calls).toBe(0); expect(screen.queryByRole('textbox', { name: /^PIN/ })).toBeNull()
    const user = await acknowledge(); await user.click(screen.getByRole('button', { name: 'ยืนยันสร้างงานสำเนาใหม่' }))
    await screen.findByText(/บันทึกงานสำเนาแล้ว/); expect(calls).toBe(1); expect(await journal.load()).toBeNull()
  })
  it('recovers a lost response after remount by GET without automatically posting again', async () => {
    const factory = new IDBFactory(); let saved: ReturnType<typeof receipt> | undefined; const methods: string[] = []
    const client = createOrderingClient(identity, { fetch: async (_, init) => {
      methods.push(init.method!)
      if (init.method === 'POST') { saved = receipt(JSON.parse(String(init.body)).commandRequestId); throw new Error('Lost response') }
      return json({ receipt: saved, status: 'Unknown', attemptCount: 1 })
    } })
    const first = render(<NoticeReprint client={client} target={target} factory={factory} />)
    const user = await acknowledge(); await user.click(screen.getByRole('button', { name: 'ยืนยันสร้างงานสำเนาใหม่' })); await screen.findByText('มีคำสั่งสำเนาเดิมรอยืนยันผล')
    first.unmount(); render(<NoticeReprint client={client} target={target} factory={factory} />)
    await screen.findByRole('button', { name: 'ตรวจสถานะคำสั่งสำเนาเดิม' }); expect(methods).toEqual(['POST'])
    await user.click(screen.getByRole('button', { name: 'ตรวจสถานะคำสั่งสำเนาเดิม' })); await screen.findByText(/บันทึกงานสำเนาแล้ว: Unknown/)
    expect(methods).toEqual(['POST', 'GET'])
  })
  it('retains a not-found pending intent and explicitly retries the exact UUID and body', async () => {
    const factory = new IDBFactory(); await createNoticeCopyJournal(scope, target, factory).add(intent()); const calls: string[] = []
    const client = createOrderingClient(identity, { fetch: async (_, init) => {
      calls.push(init.method!)
      if (init.method === 'GET') return json({ schemaVersion: 1, errorCode: 'NoticeReprintNotFound' }, 404)
      expect(JSON.parse(String(init.body))).toEqual(intent()); return json(receipt())
    } })
    render(<NoticeReprint client={client} target={target} factory={factory} />)
    const user = userEvent.setup(); await screen.findByRole('button', { name: 'ตรวจสถานะคำสั่งสำเนาเดิม' }); expect(calls).toEqual([])
    await user.click(screen.getByRole('button', { name: 'ตรวจสถานะคำสั่งสำเนาเดิม' })); await screen.findByText(/ยังไม่พบคำสั่งเดิม/)
    expect((await createNoticeCopyJournal(scope, target, factory).load())?.commandRequestId).toBe(commandId)
    await user.click(screen.getByRole('button', { name: 'ส่งคำสั่งสำเนาเดิมอีกครั้ง' })); await screen.findByText(/บันทึกงานสำเนาแล้ว/)
    expect(calls).toEqual(['GET', 'POST'])
  })
  it('blocks dispatch when durable storage cannot open', async () => {
    let calls = 0
    const factory = { open: () => { throw new Error('Unavailable') } } as unknown as IDBFactory
    const client = createOrderingClient(identity, { fetch: async () => { calls++; return json(receipt()) } })
    render(<NoticeReprint client={client} target={target} factory={factory} />)
    await screen.findByText('บันทึกกู้สถานะไม่พร้อม จึงยังส่งคำสั่งไม่ได้')
    expect((screen.getByRole('button', { name: 'ยืนยันสร้างงานสำเนาใหม่' }) as HTMLButtonElement).disabled).toBe(true); expect(calls).toBe(0)
  })
  it('hides and aborts an in-flight old-client result when the employee changes', async () => {
    const factory = new IDBFactory(); await createNoticeCopyJournal(scope, target, factory).add(intent())
    let release!: (value: Response) => void, signal: AbortSignal | null | undefined
    const pending = new Promise<Response>(resolve => { release = resolve }), user = userEvent.setup()
    const first = createOrderingClient(identity, { fetch: async (_, init) => { signal = init.signal; return pending } })
    const second = createOrderingClient({ ...identity, employeeId: 'OTHER' }, { fetch: async () => json(receipt()) })
    const view = render(<NoticeReprint client={first} target={target} factory={factory} />)
    await screen.findByRole('button', { name: 'ตรวจสถานะคำสั่งสำเนาเดิม' }); await user.click(screen.getByRole('button', { name: 'ตรวจสถานะคำสั่งสำเนาเดิม' }))
    view.rerender(<NoticeReprint client={second} target={target} factory={factory} />); expect(signal?.aborted).toBe(true)
    release(json({ receipt: receipt(), status: 'PrintDispatched', attemptCount: 1 })); await waitFor(() => expect(screen.queryByText(/บันทึกงานสำเนาแล้ว/)).toBeNull())
    expect(screen.queryByText('มีคำสั่งสำเนาเดิมรอยืนยันผล')).toBeNull()
  })
})

it('keeps the original copy request on timeout and reads it again without queueing a copy', async () => {
  const factory = new IDBFactory(), journal = createNoticeCopyJournal(scope, target, factory)
  await journal.add(intent())
  const base = createOrderingClient(identity), queue = vi.fn(base.queueNoticeReprint)
  const result = { kind: 'ok' as const, value: { receipt: parseNoticeCopyReceipt(receipt(), identity.branchId, commandId, target), status: 'Unknown' as const, attemptCount: 1 } }
  let release!: (value: typeof result) => void
  const read = vi.fn(base.noticeReprintStatus).mockImplementationOnce(() => new Promise(resolve => { release = resolve })).mockResolvedValueOnce(result)
  render(<NoticeReprint client={{ ...base, noticeReprintStatus: read, queueNoticeReprint: queue }} target={target} factory={factory} />)
  const button = await screen.findByRole('button', { name: 'ตรวจสถานะคำสั่งสำเนาเดิม' })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    fireEvent.click(button)
    await act(() => vi.advanceTimersByTimeAsync(10000))
    expect(read.mock.calls[0][2]!.aborted).toBe(true)
    expect(button.hasAttribute('disabled')).toBe(false)
    expect(screen.getByRole('alert').textContent).toContain('ยังยืนยันผลคำสั่งไม่ได้')
    await act(async () => { release(result) })
    expect(screen.queryByText(/บันทึกงานสำเนาแล้ว/)).toBeNull()
    expect(await journal.load()).toEqual(intent())
    expect(read).toHaveBeenCalledOnce()
  } finally { vi.useRealTimers() }
  fireEvent.click(button)
  await screen.findByText(/บันทึกงานสำเนาแล้ว: Unknown/)
  expect(read.mock.calls.map(call => call.slice(0, 2))).toEqual([[commandId, target], [commandId, target]])
  expect(queue).not.toHaveBeenCalled()
  expect(await journal.load()).toBeNull()
})

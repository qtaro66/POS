import { StrictMode } from 'react'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it, vi } from 'vitest'
import { createOrderingClient } from '../api/orderingClient.ts'
import type { CommandResponse } from '../api/orderingContracts.ts'
import { createCommandJournal } from './commandJournal.ts'
import { createCommandRecovery } from './commandRecovery.ts'
import { previewDetail } from './preview.ts'
import { CancelPaymentActions } from './CancelPaymentActions.tsx'

const session = { serviceOrigin: 'https://branch.example.test', branchId: 'BRANCH-01', deviceId: 'DEVICE-01', employeeId: 'EMP-01', deviceCredential: 'v1.aaaa', employeeSessionToken: 'v1.bbbb' }
const detail = { ...previewDetail('SESSION-01', 'B12'), session: { tableSessionId: 'SESSION-01', tableId: 'B12', status: 'PaymentPending' as const, tableVersion: 2 } }
function receipt(status = 'BranchAccepted', sessionId: string | null = 'SESSION-01') {
  const missing = status === 'NoDurableResult'
  return { result: { schemaVersion: 1, requestId: 'REQUEST-01', status,
    tableSessionId: missing ? null : sessionId, tableSessionStatus: missing ? null : 'Ordering',
    tableVersion: missing ? null : 3, errorCode: status === 'Rejected' ? 'TableVersionConflict' : null,
    serverReceivedAt: missing ? null : '2026-12-04T05:00:00Z', branchSequence: null }, validationDetails: null }
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
function harness(replies: (Response | Error)[] = [], factory = new IDBFactory(), employeeId = session.employeeId) {
  const calls: { url: string; init: RequestInit }[] = []
  const client = createOrderingClient({ ...session, employeeId }, {
    requestId: () => 'REQUEST-01', now: () => new Date('2026-12-04T05:00:00Z'),
    fetch: async (url, init) => { calls.push({ url, init }); const result = replies.shift(); if (result instanceof Error) throw result; if (!result) throw new Error('Unexpected request'); return result },
  })
  return { port: { client, factory }, calls }
}
const cash = <button>รับเงินสด</button>

describe('cancel payment request workspace', () => {
  it('fails closed before POST when local recovery storage is unavailable', async () => {
    const h = harness()
    vi.spyOn(h.port.factory, 'open').mockImplementation(() => { throw new Error('Storage denied') })
    render(<CancelPaymentActions port={h.port} detail={detail} refresh={vi.fn()}>{cash}</CancelPaymentActions>)
    await screen.findByText('อ่านคำขอเดิมไม่ได้ กรุณาเปิดหน้านี้ใหม่')
    expect(screen.queryByRole('button')).toBeNull()
    expect(h.calls).toHaveLength(0)
  })

  it('ignores a late accepted result after the employee workspace is replaced', async () => {
    const user = userEvent.setup(), h = harness(), refresh = vi.fn()
    let finish!: (value: Awaited<ReturnType<typeof h.port.client.execute>>) => void
    vi.spyOn(h.port.client, 'execute').mockImplementation(() => new Promise(resolve => { finish = resolve }))
    const view = render(<CancelPaymentActions port={h.port} detail={detail} refresh={refresh}>{cash}</CancelPaymentActions>)
    await user.click(await screen.findByRole('button', { name: 'ยกเลิกคำขอชำระเงิน' }))
    await user.click(screen.getByRole('button', { name: 'ยืนยันยกเลิกคำขอชำระเงิน' }))
    await waitFor(() => expect(finish).toBeDefined())
    view.unmount()
    const next = harness([], h.port.factory, 'EMP-02')
    render(<CancelPaymentActions port={next.port} detail={detail} refresh={vi.fn()}>{cash}</CancelPaymentActions>)
    await screen.findByText('มีคำขอค้างของพนักงานเดิม กรุณาให้พนักงานเดิมเข้าสู่ระบบเพื่อตรวจผล')
    await act(async () => { finish({ kind: 'durable', response: receipt() as CommandResponse }) })
    expect(refresh).not.toHaveBeenCalled()
    expect(next.calls).toHaveLength(0)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('requires confirmation, saves before POST and hides payment while resolving the command', async () => {
    const user = userEvent.setup(), h = harness([json(receipt())]), refresh = vi.fn()
    render(<StrictMode><CancelPaymentActions port={h.port} detail={detail} refresh={refresh}>{cash}</CancelPaymentActions></StrictMode>)
    await screen.findByRole('button', { name: 'รับเงินสด' })
    expect(h.calls).toHaveLength(0)
    await user.click(screen.getByRole('button', { name: 'ยกเลิกคำขอชำระเงิน' }))
    expect(screen.queryByRole('button', { name: 'รับเงินสด' })).toBeNull()
    expect(h.calls).toHaveLength(0)
    await user.click(screen.getByRole('button', { name: 'ยืนยันยกเลิกคำขอชำระเงิน' }))
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
    expect(h.calls).toHaveLength(1)
    expect(h.calls[0].url).toMatch(/\/tables\/cancel-payment-request$/)
    expect(JSON.parse(h.calls[0].init.body as string).expectedVersion).toBe(2)
    expect(await createCommandJournal(h.port.factory).list(h.port.client.scope)).toEqual([])
    expect(screen.queryByRole('button', { name: 'ยกเลิกคำขอชำระเงิน' })).toBeNull()
  })

  it('survives a lost response and reload, reads GET first, then explicitly reuses the original bytes', async () => {
    const user = userEvent.setup(), first = harness([new Error('Lost response')]), refresh = vi.fn()
    const view = render(<CancelPaymentActions port={first.port} detail={detail} refresh={refresh}>{cash}</CancelPaymentActions>)
    await user.click(await screen.findByRole('button', { name: 'ยกเลิกคำขอชำระเงิน' }))
    await user.click(screen.getByRole('button', { name: 'ยืนยันยกเลิกคำขอชำระเงิน' }))
    await screen.findByText('ยังยืนยันผลไม่ได้ ตรวจผลคำขอเดิมก่อนทำรายการใหม่')
    view.unmount()
    const second = harness([json(receipt('NoDurableResult'), 404), json(receipt('NoDurableResult'), 404), json(receipt())], first.port.factory)
    render(<CancelPaymentActions port={second.port} detail={detail} refresh={refresh}>{cash}</CancelPaymentActions>)
    const check = await screen.findByRole('button', { name: 'ตรวจผลคำขอยกเลิกเดิม' })
    expect(second.calls).toHaveLength(0)
    expect(screen.queryByRole('button', { name: 'รับเงินสด' })).toBeNull()
    await user.click(check)
    expect(second.calls.map(call => call.init.method)).toEqual(['GET'])
    await user.click(await screen.findByRole('button', { name: 'ยืนยันส่งคำขอเดิมซ้ำ' }))
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
    expect(second.calls.map(call => call.init.method)).toEqual(['GET', 'GET', 'POST'])
    expect(second.calls[2].init.body).toBe(first.calls[0].init.body)
  })

  it('recovers an already accepted result with GET only even when the table is already Ordering', async () => {
    const h = harness([new Error('Lost response')])
    await createCommandRecovery(h.port.client, createCommandJournal(h.port.factory)).send(h.port.client.prepareCancelPaymentRequest('SESSION-01', 2))
    const next = harness([json(receipt())], h.port.factory), refresh = vi.fn(), user = userEvent.setup()
    render(<CancelPaymentActions port={next.port} detail={{ ...detail, session: { ...detail.session, status: 'Ordering', tableVersion: 3 } }} refresh={refresh}>{cash}</CancelPaymentActions>)
    await user.click(await screen.findByRole('button', { name: 'ตรวจผลคำขอยกเลิกเดิม' }))
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
    expect(next.calls.map(call => call.init.method)).toEqual(['GET'])
  })

  it('blocks a replacement employee from sending, reading or taking over the previous request', async () => {
    const h = harness(), command = h.port.client.prepareCancelPaymentRequest('SESSION-01', 2)
    await createCommandJournal(h.port.factory).add(h.port.client.snapshot(command))
    const next = harness([], h.port.factory, 'EMP-02')
    render(<CancelPaymentActions port={next.port} detail={detail} refresh={vi.fn()}>{cash}</CancelPaymentActions>)
    await screen.findByText('มีคำขอค้างของพนักงานเดิม กรุณาให้พนักงานเดิมเข้าสู่ระบบเพื่อตรวจผล')
    expect(screen.queryByRole('button')).toBeNull()
    expect(next.calls).toHaveLength(0)
  })

  it('keeps an unavailable or mismatched status unresolved without exposing a retry', async () => {
    const h = harness(), command = h.port.client.prepareCancelPaymentRequest('SESSION-01', 2)
    await createCommandJournal(h.port.factory).add(h.port.client.snapshot(command))
    const next = harness([json(receipt('BranchAccepted', 'OTHER'))], h.port.factory), user = userEvent.setup()
    render(<CancelPaymentActions port={next.port} detail={detail} refresh={vi.fn()}>{cash}</CancelPaymentActions>)
    await user.click(await screen.findByRole('button', { name: 'ตรวจผลคำขอยกเลิกเดิม' }))
    await screen.findByText('ยังยืนยันผลไม่ได้ ตรวจผลคำขอเดิมก่อนทำรายการใหม่')
    expect(screen.queryByRole('button', { name: 'ยืนยันส่งคำขอเดิมซ้ำ' })).toBeNull()
    expect((await createCommandJournal(h.port.factory).list(h.port.client.scope))[0].state).toBe('pending')
  })

  it('applies a durable rejection and refreshes the latest table without a new mutation', async () => {
    const h = harness([json(receipt('Rejected'), 409)]), user = userEvent.setup(), refresh = vi.fn()
    render(<CancelPaymentActions port={h.port} detail={detail} refresh={refresh}>{cash}</CancelPaymentActions>)
    await user.click(await screen.findByRole('button', { name: 'ยกเลิกคำขอชำระเงิน' }))
    await user.click(screen.getByRole('button', { name: 'ยืนยันยกเลิกคำขอชำระเงิน' }))
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
    expect(h.calls).toHaveLength(1)
    expect(await createCommandJournal(h.port.factory).list(h.port.client.scope)).toEqual([])
  })
})

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createOrderingClient } from '../api/orderingClient.ts'
import { parseCashSaleResult, validateCashCommandArguments } from '../api/cashSaleContracts.ts'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { CashSaleForm } from './CashSaleForm.tsx'
import { previewDetail } from './preview.ts'
import { CashReloadRecovery } from './CashReloadRecovery.tsx'
import { CashDispatchBlocked, cashRecovery } from './cashRecovery.ts'

const session = { serviceOrigin: 'https://branch.example.test', branchId: 'BRANCH', deviceId: 'DEVICE', employeeId: 'EMPLOYEE', deviceCredential: 'v1.test', employeeSessionToken: 'v1.test-session' }
const scope = [session.serviceOrigin, session.branchId, session.deviceId, session.employeeId]
const args = ['complete-cash-sale', 'SESSION', 2, 'REQUEST', '2026-12-04T05:00:00Z', 120] as const
const good = () => ({ tableSessionId: 'SESSION', expectedVersion: 2, employeeId: 'EMPLOYEE', deviceId: 'DEVICE',
  shiftId: 'SHIFT', storeSessionId: 'STORE', businessDate: '2026-12-04', tenderedAmount: 120,
  appliedAmount: 100, changeAmount: 20, receiptNumber: 'TEST-001', printStatus: 'QueuedForSimulation' })
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
function client(body: unknown, status = 200) {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => json(body, status))
  return { client: createOrderingClient(session, { fetch }), fetch }
}
beforeEach(() => sessionStorage.clear())

describe('cash response identity, arithmetic and recovery', () => {
  const malformed: [string, unknown][] = [
    ['null', null], ['empty', {}], ['array', []],
    ['other session', { ...good(), tableSessionId: 'OTHER' }],
    ['other employee', { ...good(), employeeId: 'OTHER' }],
    ['other device', { ...good(), deviceId: 'OTHER' }],
    ['other version', { ...good(), expectedVersion: 3 }],
    ['other tender', { ...good(), tenderedAmount: 130, changeAmount: 30 }],
    ['negative applied', { ...good(), appliedAmount: -100, changeAmount: 220 }],
    ['negative change', { ...good(), appliedAmount: 130, changeAmount: -10 }],
    ['fractional cent', { ...good(), appliedAmount: 99.999, changeAmount: 20.001 }],
    ['unbalanced', { ...good(), changeAmount: 10 }],
    ['nonfinite', { ...good(), changeAmount: Infinity }],
    ['missing receipt', { ...good(), receiptNumber: undefined }],
    ['control receipt', { ...good(), receiptNumber: 'TEST\n001' }],
    ['missing shift', { ...good(), shiftId: null }],
    ['blank store', { ...good(), storeSessionId: ' ' }],
    ['overflow date', { ...good(), businessDate: '2026-02-30' }],
    ['zero year', { ...good(), businessDate: '0000-01-01' }],
    ['invalid date', { ...good(), businessDate: 'tomorrow' }],
    ['physical status', { ...good(), printStatus: 'Printed' }],
  ]
  it.each(malformed)('keeps original request after malformed 200: %s, then accepts matching recovery', async (_, body) => {
    const first = client(body), recovery = cashRecovery(sessionStorage, scope, first.client.cashStep)
    expect(await recovery.submit(...args)).toEqual({ reason: 'protocol' })
    expect(recovery.pending()).toEqual(args)
    const second = client(good()), restored = cashRecovery(sessionStorage, scope, second.client.cashStep)
    expect(await restored.submit(...restored.pending()!)).toEqual({ status: 200, body: good() })
    expect(restored.pending()).toBeUndefined()
    const wire = (calls: typeof first.fetch.mock.calls) => calls.map(([url, init]) => [url, init.method, init.body, init.headers])
    expect(wire(second.fetch.mock.calls)).toEqual(wire(first.fetch.mock.calls))
  })
  it('also defends recovery when a caller bypasses the HTTP parser', async () => {
    const recovery = cashRecovery(sessionStorage, scope, async () => ({ status: 200, body: { receiptNumber: 'UNBOUND' } }))
    expect(await recovery.submit(...args)).toEqual({ reason: 'protocol' })
    expect(recovery.pending()).toEqual(args)
  })
  it('freezes the recovery owner while a response is pending', async () => {
    const mutable = [...scope]
    let finish!: (value: { status: number; body: unknown }) => void
    const recovery = cashRecovery(sessionStorage, mutable, () => new Promise(resolve => { finish = resolve }))
    const result = recovery.submit(...args)
    mutable[3] = 'OTHER'
    finish({ status: 200, body: { ...good(), employeeId: 'OTHER' } })
    expect(await result).toEqual({ reason: 'protocol' })
    expect(recovery.pending()).toEqual(args)
  })
  it('freezes the authenticated command identity against caller mutation', async () => {
    const mutable = { ...session }, fetch = vi.fn(async (_url: string, _init: RequestInit) => json(good()))
    const client = createOrderingClient(mutable, { fetch })
    mutable.employeeId = 'OTHER'; mutable.deviceId = 'OTHER'
    expect(await client.cashStep(...args)).toEqual({ status: 200, body: good() })
    expect(JSON.parse(fetch.mock.calls[0][1].body as string).context.employeeId).toBe(session.employeeId)
    expect(JSON.parse(fetch.mock.calls[0][1].body as string).context.deviceId).toBe(session.deviceId)
  })
  it.each([{}, null, { schemaVersion: 2, errorCode: 'CashSaleUnavailable' }, { schemaVersion: 1, errorCode: 'Other' },
    { schemaVersion: 1, errorCode: 'CashSaleUnavailable', receiptNumber: 'INJECTED' }])('retains recovery on an unrecognized 409: %j', async body => {
    const h = client(body, 409), recovery = cashRecovery(sessionStorage, scope, h.client.cashStep)
    expect(await recovery.submit(...args)).toEqual({ reason: 'protocol' })
    expect(recovery.pending()).toEqual(args)
  })
  it('preserves existing retirement semantics for the exact known server rejection', async () => {
    const body = { schemaVersion: 1, errorCode: 'CashSaleUnavailable' }, h = client(body, 409)
    const recovery = cashRecovery(sessionStorage, scope, h.client.cashStep)
    expect(await recovery.submit(...args)).toEqual({ status: 409, body })
    expect(recovery.pending()).toBeUndefined()
  })
  it.each([401, 403, 500, 503])('retains the original tuple after HTTP %s', async status => {
    const h = client({ error: 'Unavailable' }, status), recovery = cashRecovery(sessionStorage, scope, h.client.cashStep)
    expect(await recovery.submit(...args)).toEqual({ status, body: null })
    expect(recovery.pending()).toEqual(args)
  })
  it('retains recovery on network loss and never sends when storage cannot commit', async () => {
    const fetch = vi.fn(async () => { throw new Error('Lost response') })
    const client = createOrderingClient(session, { fetch }), recovery = cashRecovery(sessionStorage, scope, client.cashStep)
    expect(await recovery.submit(...args)).toEqual({ reason: 'network' })
    expect(recovery.pending()).toEqual(args)
    sessionStorage.clear(); fetch.mockClear()
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new Error('Storage unavailable') })
    try {
      await expect(recovery.submit(...args)).rejects.toThrow()
      expect(fetch).not.toHaveBeenCalled()
    } finally { write.mockRestore() }
  })
  it('does not remove a replacement stored request when an older receipt arrives', async () => {
    let finish!: (value: { status: number; body: unknown }) => void
    const recovery = cashRecovery(sessionStorage, scope, () => new Promise(resolve => { finish = resolve }))
    const result = recovery.submit(...args), newer: unknown[] = [...args]
    newer[3] = 'NEW-REQUEST'
    sessionStorage.setItem(sessionStorage.key(0)!, JSON.stringify(newer))
    finish({ status: 200, body: good() })
    expect(await result).toEqual({ status: 200, body: good() })
    expect(recovery.pending()).toEqual(newer)
  })
  it('accepts exact cents, including 0.29 and a zero bill, without floating arithmetic errors', () => {
    for (const [tender, applied, change] of [[0.29, 0.19, 0.10], [0, 0, 0], [120, 100, 20]]) {
      const command = [...args] as unknown[]; command[5] = tender
      validateCashCommandArguments(command)
      expect(parseCashSaleResult({ ...good(), tenderedAmount: tender, appliedAmount: applied, changeAmount: change }, command, session).appliedAmount).toBe(applied)
    }
  })
  it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER, Infinity])('rejects invalid version before POST/storage: %s', async version => {
    const h = client(good()), recovery = cashRecovery(sessionStorage, scope, h.client.cashStep)
    await expect(recovery.submit(args[0], args[1], version, args[3], args[4], args[5])).rejects.toThrow()
    expect(h.fetch).not.toHaveBeenCalled(); expect(recovery.pending()).toBeUndefined()
  })
  it.each([-1, 1.001, Infinity, NaN])('rejects invalid money before POST/storage: %s', async money => {
    const h = client(good()), recovery = cashRecovery(sessionStorage, scope, h.client.cashStep)
    await expect(recovery.submit(args[0], args[1], args[2], args[3], args[4], money)).rejects.toThrow()
    expect(h.fetch).not.toHaveBeenCalled(); expect(recovery.pending()).toBeUndefined()
  })
  it('blocks malformed stored commands and replacement employees from taking over', async () => {
    const original = cashRecovery(sessionStorage, scope, async () => ({ reason: 'network' as const }))
    await original.submit(...args)
    const other = cashRecovery(sessionStorage, [...scope.slice(0, 3), 'OTHER'], async () => ({ reason: 'network' as const }))
    expect(other.pending()).toBeUndefined(); expect(original.pending()).toEqual(args)
    const key = sessionStorage.key(0)!
    sessionStorage.setItem(key, JSON.stringify([args[0], args[1], 0, args[3], 'invalid date', -1]))
    expect(() => original.pending()).toThrow()
  })
  it('does not POST invalid commands even when recovery is bypassed', async () => {
    const h = client(good())
    expect(await h.client.cashStep(args[0], '', 0, '', 'invalid', -1)).toEqual({ reason: 'protocol' })
    expect(h.fetch).not.toHaveBeenCalled()
  })
  it('rejects a timestamp year outside the server DateTimeOffset range before transport', async () => {
    const h = client(good())
    expect(await h.client.cashStep(args[0], args[1], args[2], args[3], '0000-01-01T00:00:00Z', args[5])).toEqual({ reason: 'protocol' })
    expect(h.fetch).not.toHaveBeenCalled()
  })
  const paymentReceipt = () => ({ result: { schemaVersion: 1, requestId: 'REQUEST', status: 'BranchAccepted', tableSessionId: 'SESSION',
    tableSessionStatus: 'PaymentPending', tableVersion: 3, errorCode: null, serverReceivedAt: args[4], branchSequence: null }, validationDetails: null })
  it('validates request-payment acceptance before allowing the workspace to refresh', async () => {
    const h = client(paymentReceipt())
    expect(await h.client.cashStep('request-payment', args[1], args[2], args[3], args[4])).toEqual({ status: 200, body: paymentReceipt() })
  })
  it.each(['requestId', 'tableSessionId', 'tableSessionStatus', 'tableVersion'])('request-payment rejects wrong %s', async field => {
    const body = paymentReceipt(), changed = { ...body, result: { ...body.result, [field]: field === 'tableVersion' ? 4 : 'OTHER' } }
    const h = client(changed)
    expect(await h.client.cashStep('request-payment', args[1], args[2], args[3], args[4])).toEqual({ reason: 'protocol' })
  })
})

describe('cash retry review', () => {
  const retry = 'ลองส่งคำขอรับเงินสดเดิมอีกครั้ง'
  const recover = 'กู้ผลรับเงินจากคำขอเดิม'
  const settle = 'ปิดบิลเงินสด (ทดสอบ)'
  const rejected = 'สาขาไม่รับคำขอรับเงินสด กรุณาตรวจสอบข้อมูลโต๊ะล่าสุด'
  const button = (name: string) => screen.getByRole('button', { name })
  const detail = { ...previewDetail('SESSION', 'B12'), session: { ...previewDetail('SESSION', 'B12').session, tableVersion: 2 },
    billPreviewTotals: { ...previewDetail().billPreviewTotals!, netTotal: 100 } }
  function tender(amount: string) {
    fireEvent.change(screen.getByLabelText('เงินสดที่รับ'), { target: { value: amount } })
    fireEvent.click(button(settle))
  }
  async function saved() {
    const send = vi.fn(async () => ({ reason: 'network' as const }))
    const recovery = cashRecovery(sessionStorage, scope, send)
    await recovery.submit(...args)
    send.mockClear()
    return { recovery, send, key: sessionStorage.key(0)! }
  }
  it('pins the tender and sends only the original tuple after explicit retry', async () => {
    const send = vi.fn<ReturnType<typeof client>['client']['cashStep']>().mockResolvedValue({ reason: 'network' })
    render(<CashSaleForm detail={detail} send={send} refresh={vi.fn()} />)
    tender('120')
    await screen.findByText('ยังยืนยันผลไม่ได้ ตรวจสอบสถานะก่อนทำรายการใหม่')
    expect(screen.queryByLabelText('เงินสดที่รับ')).toBeNull()
    expect(screen.queryByRole('button', { name: settle })).toBeNull()
    expect(screen.getByText('เงินสดตามคำขอเดิม 120.00 บาท')).toBeDefined()
    expect(screen.getByText('คำขอ ' + send.mock.calls[0][3])).toBeDefined()
    expect(send).toHaveBeenCalledOnce()
    await act(async () => fireEvent.click(button(retry)))
    expect(send.mock.calls[1]).toEqual(send.mock.calls[0])
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('releases a verified rejection and starts a new ID with the new tender only on a fresh submit', async () => {
    const h = client({ schemaVersion: 1, errorCode: 'CashSaleUnavailable' }, 409)
    const recovery = cashRecovery(sessionStorage, scope, h.client.cashStep)
    render(<CashSaleForm detail={detail} send={recovery.submit} refresh={vi.fn()} />)
    tender('120')
    await screen.findByText(rejected)
    expect(screen.queryByRole('button', { name: retry })).toBeNull()
    expect(recovery.pending()).toBeUndefined()
    expect((screen.getByLabelText('เงินสดที่รับ') as HTMLInputElement).value).toBe('')
    tender('130')
    await waitFor(() => expect(h.fetch).toHaveBeenCalledTimes(2))
    const [first, second] = h.fetch.mock.calls.map(([, init]) => JSON.parse(String(init.body)))
    expect(second.context.requestId).not.toBe(first.context.requestId)
    expect(second.tenderedAmount).toBe(130)
  })

  it.each(['removed', 'replaced', 'amount', 'corrupt'])('never revives a %s saved request from a stale recovery button', async change => {
    const { recovery, key, send } = await saved()
    render(<CashReloadRecovery recovery={recovery} refresh={vi.fn()} />)
    const original = button(recover)
    if (change === 'removed') sessionStorage.removeItem(key)
    else if (change === 'corrupt') sessionStorage.setItem(key, 'invalid')
    else {
      const other: unknown[] = [...args]
      if (change === 'amount') other[5] = 150
      else other[3] = 'NEW'
      sessionStorage.setItem(key, JSON.stringify(other))
    }
    const before = sessionStorage.getItem(key)
    await act(async () => fireEvent.click(original))
    expect(send).not.toHaveBeenCalled()
    expect(sessionStorage.getItem(key)).toEqual(before)
  })
})

describe('cash retry review storage boundaries', () => {
  const recover = 'กู้ผลรับเงินจากคำขอเดิม'
  const button = () => screen.getByRole('button', { name: recover })
  const lost = async () => ({ reason: 'network' as const })
  const seed = () => cashRecovery(sessionStorage, scope, lost).submit(...args)

  it('rejects a duplicate dispatch while a request is in flight and releases the lock after failure', async () => {
    let finish!: (outcome: { reason: 'network' }) => void
    const send = vi.fn<ReturnType<typeof client>['client']['cashStep']>()
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
      .mockResolvedValueOnce({ status: 200, body: good() })
    const recovery = cashRecovery(sessionStorage, scope, send)
    const first = recovery.submit(...args)
    await expect(recovery.retry(...args)).rejects.toBeInstanceOf(CashDispatchBlocked)
    await expect(recovery.submit(...args)).rejects.toBeInstanceOf(CashDispatchBlocked)
    expect(send).toHaveBeenCalledOnce()
    finish({ reason: 'network' })
    await first
    expect(await recovery.retry(...args)).toEqual({ status: 200, body: good() })
    await expect(recovery.retry(...args)).rejects.toBeInstanceOf(CashDispatchBlocked)
    expect(send).toHaveBeenCalledTimes(2)
    expect(recovery.pending()).toBeUndefined()
  })

  it.each([1, 2, 3, 4, 5])('binds explicit replay to saved field %i without rewriting the request', async field => {
    await seed()
    const send = vi.fn(lost), recovery = cashRecovery(sessionStorage, scope, send)
    const changed = recovery.pending()!
    const other = ['complete-cash-sale', 'S2', 3, 'NEW', '2026-12-04T05:00:01Z', 125]
    Object.assign(changed, { [field]: other[field] })
    const write = vi.spyOn(Storage.prototype, 'setItem')
    try {
      await expect(recovery.retry(...changed)).rejects.toBeInstanceOf(CashDispatchBlocked)
      expect(send).not.toHaveBeenCalled()
      await recovery.retry(...args)
      expect(send).toHaveBeenCalledOnce()
      expect(write).not.toHaveBeenCalled()
      expect(recovery.pending()).toEqual(args)
    } finally { write.mockRestore() }
  })

  it('checks the committed tuple before transport when storage silently loses the write', async () => {
    const send = vi.fn(lost), recovery = cashRecovery(sessionStorage, scope, send)
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {})
    try {
      await expect(recovery.submit(...args)).rejects.toBeInstanceOf(CashDispatchBlocked)
      expect(send).not.toHaveBeenCalled()
      expect(recovery.pending()).toBeUndefined()
    } finally { write.mockRestore() }
  })

  it('leaves an existing request for another bill intact and does not offer a phantom retry', async () => {
    await seed()
    const send = vi.fn(lost), recovery = cashRecovery(sessionStorage, scope, send)
    const lock = vi.fn()
    render(<CashSaleForm detail={previewDetail('OTHER', 'B12')} send={recovery.submit} retryCash={recovery.retry} refresh={vi.fn()} onCashLockChange={lock} />)
    fireEvent.change(screen.getByLabelText('เงินสดที่รับ'), { target: { value: '600' } })
    fireEvent.click(screen.getByRole('button', { name: 'ปิดบิลเงินสด (ทดสอบ)' }))
    await screen.findByText('ยังไม่ได้ส่งคำขอ กรุณาตรวจคำขอรับเงินสดล่าสุด')
    expect(screen.queryByRole('region', { name: 'ตรวจสอบคำขอรับเงินสดเดิม' })).toBeNull()
    expect(lock).toHaveBeenLastCalledWith(false)
    expect(send).not.toHaveBeenCalled()
    expect(recovery.pending()).toEqual(args)
  })

  it.each(['unmount', 'owner'])('ignores late settlement UI and refresh after %s', async change => {
    await seed()
    let finish!: (result: { status: number; body: unknown }) => void
    const recovery = cashRecovery(sessionStorage, scope, () => new Promise(resolve => { finish = resolve }))
    const refresh = vi.fn()
    const view = render(<CashReloadRecovery recovery={recovery} refresh={refresh} />)
    fireEvent.click(button())
    if (change === 'owner') {
      const other = cashRecovery(sessionStorage, [...scope.slice(0, 3), 'OTHER'], lost)
      view.rerender(<CashReloadRecovery recovery={other} refresh={refresh} />)
    } else view.unmount()
    await act(async () => finish({ status: 200, body: good() }))
    expect(screen.queryByText(/TEST-001/)).toBeNull()
    expect(refresh).not.toHaveBeenCalled()
    expect(recovery.pending()).toBeUndefined()
  })

  it('keeps the previous receipt separate from a replacement request on the same client', async () => {
    await seed()
    const h = client(good()), recovery = cashRecovery(sessionStorage, scope, h.client.cashStep)
    const refresh = vi.fn(), panel = () => <CashReloadRecovery recovery={recovery} refresh={refresh} />
    const view = render(panel())
    fireEvent.click(button())
    await screen.findByText(/TEST-001/)
    await cashRecovery(sessionStorage, scope, lost).submit(args[0], args[1], args[2], 'NEXT', args[4], 150)
    view.rerender(panel())
    expect(screen.getByText('คำขอ NEXT')).toBeDefined()
    expect(screen.getByText('เงินสดตามคำขอเดิม 150.00 บาท')).toBeDefined()
    expect(screen.queryByText(/TEST-001/)).toBeNull()
    expect(h.fetch).toHaveBeenCalledOnce()
  })

  it.each([0, 0.29])('displays the original tender to two places for %s', async amount => {
    const recovery = cashRecovery(sessionStorage, scope, lost)
    await recovery.submit(args[0], args[1], args[2], args[3], args[4], amount)
    render(<CashReloadRecovery recovery={recovery} refresh={vi.fn()} />)
    expect(screen.getByText('เงินสดตามคำขอเดิม ' + amount.toFixed(2) + ' บาท')).toBeDefined()
  })

  it.each([200, 409])('preserves verified %i after a failed table refresh', async status => {
    await seed()
    const h = client(status === 200 ? good() : { schemaVersion: 1, errorCode: 'CashSaleUnavailable' }, status)
    const recovery = cashRecovery(sessionStorage, scope, h.client.cashStep)
    render(<CashReloadRecovery recovery={recovery} refresh={() => { throw new Error('refresh') }} />)
    expect(screen.getByText('เงินสดตามคำขอเดิม 120.00 บาท')).toBeDefined()
    expect(screen.getByText('บิล SESSION · รุ่น 2')).toBeDefined()
    expect(screen.getByText('คำขอ REQUEST')).toBeDefined()
    expect(h.fetch).not.toHaveBeenCalled()
    fireEvent.click(button())
    await screen.findByText('อ่านข้อมูลโต๊ะล่าสุดไม่ได้ กรุณารีเฟรชข้อมูล')
    expect(screen.getByText(status === 200 ? /TEST-001/ : /สาขาไม่รับคำขอรับเงินสด/)).toBeDefined()
    expect(screen.queryByRole('button', { name: recover })).toBeNull()
    expect(recovery.pending()).toBeUndefined()
  })
})

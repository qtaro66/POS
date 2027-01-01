import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPreviewReadClient } from './preview.ts'
import { SentOrdersWorkspace } from './SentOrdersWorkspace.tsx'
import { strings as s } from './strings.ts'
import type { OrderingReadClient } from './readController.ts'
import type { CashHistoryReceiptEvidence } from '../api/cashHistoryContextContracts.ts'
import { cashDetail, cashItem, cashPage } from '../api/cashHistoryTestFixtures.ts'
import { PcPosShell } from '../shell/PcPosShell.tsx'
import { cashRecovery } from './cashRecovery.ts'

const scope = { serviceOrigin: 'https://branch.example.test', branchId: 'TEST', deviceId: 'PC-1' }
const sale = {
  tableSessionId: 'S-B12', expectedVersion: 1, employeeId: 'EMP', deviceId: 'PC-1',
  shiftId: 'SHIFT', storeSessionId: 'STORE', businessDate: '2026-12-04', tenderedAmount: 600,
  appliedAmount: 530, changeAmount: 70, receiptNumber: 'TEST-001', printStatus: 'QueuedForSimulation',
}
const accepted = { status: 200, body: sale }
const settle = 'ปิดบิลเงินสด (ทดสอบ)'
const change = 'เงินทอนจากการรับเงินสด'
const fail = 'จำลองพิมพ์ล้มเหลว'
const warning = 'พิมพ์ใบเสร็จไม่สำเร็จ'
const overlay = () => screen.queryByRole('status', { name: change })
const button = (name: string) => screen.getByRole('button', { name })
const click = async (name: string) => { await act(async () => fireEvent.click(button(name))) }
const tick = async (ms: number) => { await act(async () => vi.advanceTimersByTimeAsync(ms)) }
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}
function harness() {
  const read = createPreviewReadClient()
  const cashStep = vi.fn<NonNullable<OrderingReadClient['cashStep']>>().mockResolvedValue(accepted)
  const simulateReceipt = vi.fn<NonNullable<OrderingReadClient['simulateReceipt']>>().mockResolvedValue({ status: 200, body: { status: 'Failed', text: null } })
  const cashHistoryReceiptEvidence = vi.fn<NonNullable<OrderingReadClient['cashHistoryReceiptEvidence']>>()
  const activeTables = vi.fn(read.activeTables)
  const client = { ...read, scope, employeeId: 'EMP', cashStep, activeTables, simulateReceipt, cashHistoryReceiptEvidence }
  return { client, cashStep, activeTables, simulateReceipt, cashHistoryReceiptEvidence }
}
const panel = (client: OrderingReadClient) => <SentOrdersWorkspace client={client} branchLabel="Test" preview={false} onLock={vi.fn()} />
async function open(enter = false, amount = '600') {
  const h = harness(), view = render(panel(h.client))
  fireEvent.click(await screen.findByRole('button', { name: /B12/ }))
  await screen.findByLabelText('เงินสดที่รับ')
  if (enter) await click(s.openTableWorkspace)
  fireEvent.change(screen.getByLabelText('เงินสดที่รับ'), { target: { value: amount } })
  return { ...h, view }
}
afterEach(() => { vi.useRealTimers(); sessionStorage.clear() })

describe('cash completion on the floor', () => {
  it('leaves the paid workspace immediately and starts ten seconds only after the verified result', async () => {
    const h = await open(true)
    const response = deferred<typeof accepted>()
    h.cashStep.mockReturnValueOnce(response.promise)
    vi.useFakeTimers()
    await click(settle)
    await tick(11000)
    expect(overlay()).toBeNull()
    expect(screen.getByRole('heading', { name: s.tableWorkspace })).toBeDefined()
    await act(async () => response.resolve(accepted))
    expect(overlay()?.textContent).toContain('70.00 บาท')
    expect(overlay()?.textContent).toContain('B12')
    expect(overlay()?.textContent).toContain('TEST-001')
    expect(screen.queryByLabelText('เงินสดที่รับ')).toBeNull()
    expect(screen.queryByRole('heading', { name: s.tableWorkspace })).toBeNull()
    expect(h.activeTables).toHaveBeenCalledTimes(2)
    expect(h.simulateReceipt).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: /ดูประวัติใบเสร็จ/ })).toBeNull()
    expect(within(overlay()!).queryByRole('button')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /A04/ }))
    await tick(9999)
    expect(overlay()).not.toBeNull()
    expect(screen.getByRole('heading', { name: 'โต๊ะ: A04' })).toBeDefined()
    await tick(1)
    expect(overlay()).toBeNull()
    expect(button(fail)).toBeDefined()
    expect(h.cashStep).toHaveBeenCalledOnce()
  })

  it.each(['early', 'late'])('shows a persistent %s print failure on the floor and System', async when => {
    const h = await open()
    vi.useFakeTimers()
    await click(settle)
    if (when === 'late') await tick(10000)
    await click(fail)
    if (when === 'early') {
      expect(overlay()?.textContent).toContain(warning)
      await tick(10000)
    }
    expect(overlay()).toBeNull()
    expect(screen.getByText(warning)).toBeDefined()
    await click('สถานะระบบ')
    expect(screen.getByText(warning).parentElement?.textContent).toContain('TEST-001')
    await click('โต๊ะ')
    expect(screen.getByText(warning)).toBeDefined()
    expect(h.simulateReceipt).toHaveBeenCalledExactlyOnceWith('TEST-001', true)
    expect(h.cashStep).toHaveBeenCalledOnce()
  })
})

describe('cash receipt ownership and recovery', () => {
  it('shows the recovered receipt and Branch change without inventing a table or using the selected one', async () => {
    const h = harness()
    const recovery = cashRecovery(sessionStorage, [scope.serviceOrigin, scope.branchId, scope.deviceId, 'EMP'], h.cashStep)
    h.cashStep.mockResolvedValueOnce({ reason: 'network' })
    await recovery.submit('complete-cash-sale', sale.tableSessionId, 1, 'REQ', '2026-12-04T05:00:00Z', 600)
    render(panel({ ...h.client, cashRecovery: recovery }))
    fireEvent.click(await screen.findByRole('button', { name: /A04/ }))
    await screen.findByRole('heading', { name: 'โต๊ะ: A04' })
    expect(overlay()).toBeNull()
    await click('กู้ผลรับเงินจากคำขอเดิม')
    await waitFor(() => expect(overlay()?.textContent).toContain('กู้ผลรับเงินสด'))
    expect(overlay()?.textContent).toContain('70.00 บาท')
    expect(overlay()?.textContent).toContain('TEST-001')
    expect(overlay()?.textContent).not.toContain('A04')
    expect(screen.getByRole('heading', { name: 'โต๊ะ: A04' })).toBeDefined()
    expect(h.cashStep).toHaveBeenCalledTimes(2)
    expect(recovery.pending()).toBeUndefined()
  })

  it.each(['lost', 'rejected', 'wrong amount', 'other device', 'other bill'])('does not show change or leave payment for %s', async outcome => {
    const h = await open()
    const body = outcome === 'wrong amount' ? { ...sale, changeAmount: 0 }
      : outcome === 'other device' ? { ...sale, deviceId: 'OTHER' } : { ...sale, tableSessionId: 'OTHER' }
    h.cashStep.mockResolvedValueOnce(outcome === 'lost' ? { reason: 'network' }
      : outcome === 'rejected' ? { status: 409, body: { schemaVersion: 1, errorCode: 'CashSaleUnavailable' } } : { status: 200, body })
    await click(settle)
    expect(overlay()).toBeNull()
    expect(screen.queryByRole('region', { name: 'ผลรับเงินสดล่าสุด' })).toBeNull()
    expect(h.activeTables).toHaveBeenCalledOnce()
    expect(h.simulateReceipt).not.toHaveBeenCalled()
    expect(screen.getByRole('heading', { name: 'โต๊ะ: B12' })).toBeDefined()
  })

  it.each([0, 0.29, 70])('shows the exact committed change %s without computing it from the preview', async amount => {
    const h = await open()
    h.cashStep.mockResolvedValueOnce({ status: 200, body: { ...sale, appliedAmount: 600 - amount, changeAmount: amount } })
    await click(settle)
    expect(overlay()?.textContent).toContain(amount.toFixed(2) + ' บาท')
    expect(screen.getByText(/รับเงิน 600.00 บาท/).textContent).toContain((600 - amount).toFixed(2))
  })

  it('keeps receipt and change through a failed floor refresh', async () => {
    const h = await open(true)
    h.activeTables.mockRejectedValueOnce(new Error('read'))
    await click(settle)
    expect(overlay()?.textContent).toContain('70.00 บาท')
    expect(screen.queryByLabelText('เงินสดที่รับ')).toBeNull()
    expect(screen.getByText('ใบเสร็จทดสอบ TEST-001')).toBeDefined()
    expect(h.cashStep).toHaveBeenCalledOnce()
  })

  it('does not reset the deadline on page navigation', async () => {
    await open()
    vi.useFakeTimers()
    await click(settle)
    await tick(8000)
    await click('สถานะระบบ')
    expect(overlay()).toBeNull()
    await tick(1999)
    await click('โต๊ะ')
    expect(overlay()).not.toBeNull()
    await tick(1)
    expect(overlay()).toBeNull()
  })

  it.each(['network', 'empty', 'invalid'])('keeps an uncertain %s print visible without automatic replay', async reason => {
    const h = await open()
    if (reason === 'network') h.simulateReceipt.mockRejectedValueOnce(new Error('offline'))
    else h.simulateReceipt.mockResolvedValueOnce({ status: 200, body: reason === 'empty' ? { status: 'Simulated', text: ' ' } : null })
    vi.useFakeTimers()
    await click(settle)
    await click(fail)
    expect(overlay()?.textContent).toContain('ยังยืนยันผลพิมพ์ใบเสร็จไม่ได้')
    await tick(20000)
    await click('สถานะระบบ')
    expect(screen.getByText('ยังยืนยันผลพิมพ์ใบเสร็จไม่ได้')).toBeDefined()
    await click('โต๊ะ')
    expect(screen.queryByRole('button', { name: fail })).toBeNull()
    expect(h.simulateReceipt).toHaveBeenCalledOnce()
    expect(h.cashStep).toHaveBeenCalledOnce()
  })
})

describe('cash completion across visits', () => {
  it('starts a new timer for the next receipt and attributes a late failure to the original only', async () => {
    const h = await open()
    const print = deferred<{ status: number; body: { status: string; text: null } }>()
    h.simulateReceipt.mockReturnValueOnce(print.promise)
    vi.useFakeTimers()
    await click(settle)
    await click(fail)
    expect(screen.queryByRole('button', { name: fail })).toBeNull()
    await tick(7000)
    // The fixture lists the same session to exercise repeated observations with distinct receipts.
    h.cashStep.mockResolvedValueOnce({ status: 200, body: { ...sale, receiptNumber: 'TEST-002' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /B12/ })))
    fireEvent.change(screen.getByLabelText('เงินสดที่รับ'), { target: { value: '600' } })
    await click(settle)
    await act(async () => print.resolve({ status: 200, body: { status: 'Failed', text: null } }))
    await tick(3000)
    expect(overlay()?.textContent).toContain('TEST-002')
    expect(overlay()?.textContent).not.toContain(warning)
    expect(screen.getByText(warning).parentElement?.textContent).toContain('TEST-001')
    expect(button(fail)).toBeDefined()
    expect(h.simulateReceipt).toHaveBeenCalledOnce()
    await tick(7000)
    expect(overlay()).toBeNull()
  })

  it('does not show the paid table again if an older payment result arrives after another selection', async () => {
    const h = await open()
    const response = deferred<typeof accepted>()
    h.cashStep.mockReturnValueOnce(response.promise)
    await click(settle)
    fireEvent.click(screen.getByRole('button', { name: /A04/ }))
    await screen.findByRole('heading', { name: 'โต๊ะ: A04' })
    await act(async () => response.resolve(accepted))
    expect(overlay()?.textContent).toContain('B12')
    expect(screen.getByRole('heading', { name: 'โต๊ะ: A04' })).toBeDefined()
    expect(h.activeTables).toHaveBeenCalledOnce()
  })

  it.each(['cash', 'printing', 'issue'])('isolates %s results after replacing the authenticated client', async stage => {
    const h = await open()
    const response = deferred<typeof accepted>()
    const print = deferred<{ status: number; body: { status: string; text: null } }>()
    if (stage === 'cash') h.cashStep.mockReturnValueOnce(response.promise)
    if (stage === 'printing') h.simulateReceipt.mockReturnValueOnce(print.promise)
    await click(settle)
    if (stage !== 'cash') await click(fail)
    const next = harness()
    h.view.rerender(panel({ ...next.client, employeeId: 'OTHER' }))
    await act(async () => {
      response.resolve(accepted)
      print.resolve({ status: 200, body: { status: 'Failed', text: null } })
    })
    expect(overlay()).toBeNull()
    expect(screen.queryByText(/TEST-001/)).toBeNull()
    await click('สถานะระบบ')
    expect(screen.queryByText(warning)).toBeNull()
    expect(next.activeTables).toHaveBeenCalledOnce()
    expect(next.simulateReceipt).not.toHaveBeenCalled()
  })

  it('keeps the original deadline after a successful receipt simulation', async () => {
    const h = await open()
    h.simulateReceipt.mockResolvedValueOnce({ status: 200, body: { status: 'Simulated', text: 'RECEIPT EVIDENCE' } })
    vi.useFakeTimers()
    await click(settle)
    await tick(9999)
    await click('จำลองพิมพ์สำเร็จ')
    expect(overlay()).not.toBeNull()
    await tick(1)
    expect(overlay()).toBeNull()
    expect(screen.getByText('RECEIPT EVIDENCE')).toBeDefined()
    expect(h.simulateReceipt).toHaveBeenCalledExactlyOnceWith('TEST-001', false)
    expect(h.cashStep).toHaveBeenCalledOnce()
  })
})

const receiptLink = 'ดูประวัติใบเสร็จ TEST-001'
async function linkedSale() {
  const h = harness()
  const cashHistory = vi.fn<NonNullable<OrderingReadClient['cashHistory']>>()
  const cashHistoryDetail = vi.fn<NonNullable<OrderingReadClient['cashHistoryDetail']>>()
  const client = { ...h.client, cashHistory, cashHistoryDetail }
  const view = render(panel(client))
  fireEvent.click(await screen.findByRole('button', { name: /B12/ }))
  fireEvent.change(await screen.findByLabelText('เงินสดที่รับ'), { target: { value: '600' } })
  await click(settle)
  const requestId = h.cashStep.mock.calls[0][3]
  const { businessDate, receiptNumber, tableSessionId } = sale
  const item = cashItem({ requestId, businessDate, receiptNumber, tableSessionId })
  cashHistory.mockResolvedValue({ kind: 'ok', value: { ...cashPage([item]), branchId: scope.branchId, businessDate } })
  cashHistoryDetail.mockResolvedValue({ kind: 'ok', value: { ...cashDetail(item), branchId: scope.branchId } })
  return { ...h, client, view, requestId, cashHistory, cashHistoryDetail, query: { limit: 20, businessDate, receiptNumber, tableSessionId } }
}

describe('receipt history links', () => {
  it('opens the captured receipt and returns focus without repeating payment or simulation', async () => {
    const h = await linkedSale()
    expect(h.cashHistory).not.toHaveBeenCalled()
    await click(receiptLink)
    expect(h.cashHistory).toHaveBeenCalledExactlyOnceWith(h.query, expect.any(AbortSignal))
    expect(h.cashHistoryDetail).toHaveBeenCalledExactlyOnceWith(h.requestId, expect.any(AbortSignal))
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'รายละเอียดที่บันทึกไว้' }))
    expect(screen.getByRole('heading', { name: sale.receiptNumber })).toBeDefined()
    expect(screen.getByDisplayValue(sale.businessDate)).toBeDefined()
    expect(screen.getByDisplayValue(sale.tableSessionId)).toBeDefined()
    await click('กลับไปรายการเงินสด')
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /TEST-001/ }))
    await click('โต๊ะ')
    await click('ประวัติธุรกรรม')
    expect(h.cashHistory.mock.calls[1][0]).toEqual({ limit: 20 })
    expect(h.cashHistoryDetail).toHaveBeenCalledOnce()
    expect(h.cashStep).toHaveBeenCalledOnce()
    expect(h.simulateReceipt).not.toHaveBeenCalled()
  })

  it('keeps an older uncertain issue on System independent from the next receipt and its lookup', async () => {
    const h = await linkedSale()
    h.simulateReceipt.mockRejectedValueOnce(new Error('lost'))
    await click(fail)
    h.cashStep.mockResolvedValueOnce({ status: 200, body: { ...sale, receiptNumber: 'TEST-002' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /B12/ })))
    fireEvent.change(screen.getByLabelText('เงินสดที่รับ'), { target: { value: '600' } })
    await click(settle)
    expect(button(receiptLink)).toBeDefined()
    expect(button('ดูประวัติใบเสร็จ TEST-002')).toBeDefined()
    await click('สถานะระบบ')
    await click(receiptLink)
    expect(h.cashHistoryDetail).toHaveBeenCalledExactlyOnceWith(h.requestId, expect.any(AbortSignal))
    await click('สถานะระบบ')
    expect(button(lookup)).toBeDefined()
    expect(screen.getByText(unknown)).toBeDefined()
    expect(h.simulateReceipt).toHaveBeenCalledOnce()
    expect(h.cashStep).toHaveBeenCalledTimes(2)
  })

  it('drops the receipt and applied filters on client replacement even with the same branch', async () => {
    const h = await linkedSale()
    await click(receiptLink)
    h.view.rerender(panel({ ...h.client, employeeId: 'OTHER' }))
    await waitFor(() => expect(h.cashHistory.mock.calls[1][0]).toEqual({ limit: 20 }))
    expect(screen.queryByDisplayValue(sale.receiptNumber)).toBeNull()
    expect(screen.queryByRole('region', { name: 'รายละเอียดธุรกรรมเงินสด' })).toBeNull()
    expect(h.cashHistoryDetail).toHaveBeenCalledOnce()
  })

  it('waits for the existing leave-tables guard before opening a receipt', async () => {
    const leave = vi.fn<(_label: string, _proceed: () => void) => void>()
    const receipt = { ...sale, branchId: scope.branchId, receipt: sale.receiptNumber, requestId: 'CASH' }
    render(<PcPosShell branchLabel="Test" preview={false} onLock={vi.fn()} leaveTables={leave}
      historyPage={target => <p>{target && 'receipt' in target && target.receipt}</p>}>
      {openReceipt => <button onClick={() => openReceipt(receipt)}>inspect</button>}
    </PcPosShell>)
    await click('inspect')
    expect(leave.mock.calls[0][0]).toBe('ประวัติธุรกรรม')
    expect(screen.queryByText(sale.receiptNumber)).toBeNull()
    act(() => leave.mock.calls[0][1]())
    expect(screen.getByText(sale.receiptNumber)).toBeDefined()
  })
})

const lookup = 'ตรวจผลจำลองใบเสร็จ TEST-001'
const unknown = 'ยังยืนยันผลพิมพ์ใบเสร็จไม่ได้'
const confirmed = 'สาขาบันทึกผลจำลองสำเร็จ · ใบเสร็จ TEST-001'
function recorded(request: string, simulation: CashHistoryReceiptEvidence['simulation'] = { status: 'Simulated', text: 'ORIGINAL TEXT' }): CashHistoryReceiptEvidence {
  return {
    schemaVersion: 1, branchId: scope.branchId, cashRequestId: request, tableSessionId: sale.tableSessionId,
    asOf: '2026-12-04T10:01:00Z', queuedAt: '2026-12-04T10:00:00Z', capturedPrintStatus: 'QueuedForSimulation',
    receiptNumber: sale.receiptNumber, simulation,
  }
}
async function uncertain() {
  const h = await open()
  h.simulateReceipt.mockRejectedValueOnce(new Error('lost'))
  vi.useFakeTimers()
  await click(settle)
  await click(fail)
  expect(h.cashHistoryReceiptEvidence).not.toHaveBeenCalled()
  const request = h.cashStep.mock.calls[0][3]
  return { ...h, request }
}

describe('read-only receipt outcome recovery', () => {
  it('reads the same sale once on demand without restarting change or posting again', async () => {
    const h = await uncertain()
    expect(overlay()?.textContent).toContain(unknown)
    expect(within(overlay()!).queryByRole('button')).toBeNull()
    h.cashHistoryReceiptEvidence.mockResolvedValueOnce({ kind: 'ok', value: recorded(h.request) })
    await tick(9999)
    await click(lookup)
    expect(h.cashHistoryReceiptEvidence).toHaveBeenCalledExactlyOnceWith(h.request, expect.any(AbortSignal))
    expect(overlay()?.textContent).not.toContain(unknown)
    expect(screen.getByText('ORIGINAL TEXT')).toBeDefined()
    await tick(1)
    expect(overlay()).toBeNull()
    expect(screen.queryByText(unknown)).toBeNull()
    expect(screen.queryByRole('button', { name: lookup })).toBeNull()
    await click('สถานะระบบ')
    expect(screen.getByText(confirmed)).toBeDefined()
    expect(h.cashStep).toHaveBeenCalledOnce()
    expect(h.simulateReceipt).toHaveBeenCalledOnce()
  })

  it('shows a recorded failure across pages and never offers another simulation', async () => {
    const h = await uncertain()
    await click('สถานะระบบ')
    h.cashHistoryReceiptEvidence.mockResolvedValueOnce({ kind: 'ok', value: recorded(h.request, { status: 'Failed', text: null }) })
    await click(lookup)
    expect(screen.getByText(warning)).toBeDefined()
    expect(screen.queryByRole('button', { name: lookup })).toBeNull()
    await click('โต๊ะ')
    expect(overlay()?.textContent).toContain(warning)
    await tick(10000)
    expect(screen.getByText(warning)).toBeDefined()
    expect(screen.queryByRole('button', { name: fail })).toBeNull()
    expect(h.simulateReceipt).toHaveBeenCalledOnce()
    expect(h.cashStep).toHaveBeenCalledOnce()
  })

  it.each([
    { branchId: 'OTHER' }, { cashRequestId: 'ANOTHER' }, { tableSessionId: 'OTHER' },
    { receiptNumber: 'TEST-999' }, { schemaVersion: 2 }, { queuedAt: 'bad' },
    { capturedPrintStatus: 'Printed' }, { simulation: { status: 'Failed', text: 'ORIGINAL TEXT' } },
    { simulation: { status: 'Simulated', text: '' } },
  ])('rejects mismatched or malformed evidence %j', async patch => {
    const h = await uncertain()
    h.cashHistoryReceiptEvidence.mockResolvedValueOnce({ kind: 'ok', value: { ...recorded(h.request), ...patch } as CashHistoryReceiptEvidence })
    await click(lookup)
    expect(screen.getByText('ยังอ่านผลจำลองที่ตรงกับใบเสร็จนี้ไม่ได้')).toBeDefined()
    expect(screen.queryByText('ORIGINAL TEXT')).toBeNull()
    expect(overlay()?.textContent).toContain(unknown)
    expect(button(lookup).hasAttribute('disabled')).toBe(false)
    expect(h.simulateReceipt).toHaveBeenCalledOnce()
  })

  it.each(['absent', 'notFound', 'offline'])('preserves uncertainty for %s and permits only another explicit read', async reason => {
    const h = await uncertain()
    await tick(10000)
    if (reason === 'offline') h.cashHistoryReceiptEvidence.mockRejectedValueOnce(new Error('offline'))
    else h.cashHistoryReceiptEvidence.mockResolvedValueOnce(reason === 'absent' ? { kind: 'ok', value: recorded(h.request, null) } : { kind: 'notFound' })
    await click(lookup)
    expect(screen.getByText(reason === 'absent' ? 'ยังไม่มีผลจำลองที่บันทึกไว้' : 'ยังอ่านผลจำลองที่ตรงกับใบเสร็จนี้ไม่ได้')).toBeDefined()
    await tick(20000)
    expect(screen.getByText(unknown)).toBeDefined()
    expect(h.cashHistoryReceiptEvidence).toHaveBeenCalledOnce()
    h.cashHistoryReceiptEvidence.mockResolvedValueOnce({ kind: 'ok', value: recorded(h.request) })
    await click(lookup)
    expect(screen.getByText('ORIGINAL TEXT')).toBeDefined()
    expect(overlay()).toBeNull()
    expect(h.simulateReceipt).toHaveBeenCalledOnce()
    expect(h.cashStep).toHaveBeenCalledOnce()
  })

  it('bounds a stalled read, coalesces clicks across pages and ignores a late reply', async () => {
    const h = await uncertain()
    const late = deferred<{ kind: 'ok'; value: CashHistoryReceiptEvidence }>()
    h.cashHistoryReceiptEvidence.mockReturnValueOnce(late.promise)
    await click(lookup)
    await click('สถานะระบบ')
    expect(button(lookup).hasAttribute('disabled')).toBe(true)
    await click(lookup)
    expect(h.cashHistoryReceiptEvidence).toHaveBeenCalledOnce()
    await tick(10000)
    expect(h.cashHistoryReceiptEvidence.mock.calls[0][1]?.aborted).toBe(true)
    h.cashHistoryReceiptEvidence.mockResolvedValueOnce({ kind: 'ok', value: recorded(h.request, { status: 'Failed', text: null }) })
    await click(lookup)
    await act(async () => late.resolve({ kind: 'ok', value: recorded(h.request) }))
    expect(screen.getByText(warning)).toBeDefined()
    expect(screen.queryByText(confirmed)).toBeNull()
    expect(h.simulateReceipt).toHaveBeenCalledOnce()
  })

  it('aborts the evidence read when the owner changes', async () => {
    const h = await uncertain()
    const late = deferred<{ kind: 'ok'; value: CashHistoryReceiptEvidence }>()
    h.cashHistoryReceiptEvidence.mockReturnValueOnce(late.promise)
    await click(lookup)
    const next = harness()
    h.view.rerender(panel({ ...next.client, employeeId: 'OTHER' }))
    expect(h.cashHistoryReceiptEvidence.mock.calls[0][1]?.aborted).toBe(true)
    await act(async () => late.resolve({ kind: 'ok', value: recorded(h.request) }))
    await click('สถานะระบบ')
    expect(screen.queryByText(/TEST-001|ORIGINAL TEXT/)).toBeNull()
    expect(next.cashHistoryReceiptEvidence).not.toHaveBeenCalled()
  })

  it('retires the confirmation and receipt text when a new sale completes', async () => {
    const h = await uncertain()
    h.cashHistoryReceiptEvidence.mockResolvedValueOnce({ kind: 'ok', value: recorded(h.request) })
    await click(lookup)
    expect(screen.getByText(confirmed)).toBeDefined()
    h.cashStep.mockResolvedValueOnce({ status: 200, body: { ...sale, receiptNumber: 'TEST-002' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /B12/ })))
    fireEvent.change(screen.getByLabelText('เงินสดที่รับ'), { target: { value: '600' } })
    await click(settle)
    expect(overlay()?.textContent).toContain('TEST-002')
    expect(screen.queryByText(/TEST-001|ORIGINAL TEXT/)).toBeNull()
    await click('สถานะระบบ')
    expect(screen.queryByText(confirmed)).toBeNull()
  })

  it('retains the alert without a lookup when Branch evidence is unavailable on this client', async () => {
    const h = harness()
    h.simulateReceipt.mockRejectedValueOnce(new Error('lost'))
    render(panel({ ...h.client, cashHistoryReceiptEvidence: undefined }))
    fireEvent.click(await screen.findByRole('button', { name: /B12/ }))
    fireEvent.change(await screen.findByLabelText('เงินสดที่รับ'), { target: { value: '600' } })
    await click(settle)
    await click(fail)
    await click('สถานะระบบ')
    expect(screen.getByText(unknown)).toBeDefined()
    expect(screen.queryByRole('button', { name: lookup })).toBeNull()
    expect(h.simulateReceipt).toHaveBeenCalledOnce()
  })

  it('resolves an older receipt independently while the next sale is active', async () => {
    const h = await uncertain()
    const older = deferred<{ kind: 'ok'; value: CashHistoryReceiptEvidence }>()
    h.cashHistoryReceiptEvidence.mockReturnValueOnce(older.promise)
    await click(lookup)
    h.cashStep.mockResolvedValueOnce({ status: 200, body: { ...sale, receiptNumber: 'TEST-002' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /B12/ })))
    fireEvent.change(screen.getByLabelText('เงินสดที่รับ'), { target: { value: '600' } })
    await click(settle)
    h.simulateReceipt.mockRejectedValueOnce(new Error('lost'))
    await click(fail)
    expect(button('ตรวจผลจำลองใบเสร็จ TEST-002').hasAttribute('disabled')).toBe(false)
    await act(async () => older.resolve({ kind: 'ok', value: recorded(h.request) }))
    expect(screen.getByText(confirmed)).toBeDefined()
    expect(screen.queryByText('ORIGINAL TEXT')).toBeNull()
    expect(overlay()?.textContent).toContain('TEST-002')
    expect(overlay()?.textContent).toContain(unknown)
    expect(h.simulateReceipt).toHaveBeenCalledTimes(2)
    expect(h.cashStep).toHaveBeenCalledTimes(2)
  })
})

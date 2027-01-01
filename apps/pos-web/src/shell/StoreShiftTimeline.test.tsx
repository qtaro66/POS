import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeAll, expect, it, vi } from 'vitest'
import App from '../App.tsx'
import { createOrderingPreview } from '../ordering/orderingPreview.ts'
import { StoreShiftTimeline } from './StoreShiftTimeline.tsx'
import type { StoreLifecycleState, StoreWorkspace, StoreShiftEntry } from '../api/storeLifecycleContracts.ts'

const context = (employeeId: string, occurredAt: string) => ({ employeeId, deviceId: 'D1', occurredAt, branchLocalDate: '2026-11-20' })
const first: StoreShiftEntry = {
  storeSessionId: 'S1', shiftId: 'H1', openingCashAmount: 500, opened: context('OPENER-1', '2026-11-20T01:00:00Z'),
  closing: { storeSessionId: 'S1', shiftId: 'H1', closesStore: false, expectedCashAmount: 600, actualCashAmount: null,
    cashDifference: null, reconciliationStatus: 'NotReconciled', context: context('CLOSER-1', '2026-11-20T02:00:00Z') },
}
const second: StoreShiftEntry = { storeSessionId: 'S1', shiftId: 'H2', openingCashAmount: null, opened: context('OPENER-2', '2026-11-20T02:00:00Z'), closing: null }
const state: StoreLifecycleState = { storeSessionId: 'S1', activeShiftId: 'H2', isClosed: false, businessDate: '2026-11-20', openingCashAmount: 500, closing: first.closing }
const workspace: StoreWorkspace = { branchId: 'B1', businessDate: '2026-11-20', asOf: '2026-11-20T04:00:00Z', current: state,
  stores: [{ storeSessionId: 'S1', businessDate: '2026-11-20', openingCashAmount: 500, opened: first.opened, isClosed: false, shifts: [first, second] }] }
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
})
const read = async () => ({ kind: 'ok' as const, value: workspace })

it('shows shift count, opening attribution, Bangkok time and duration from Branch observation', async () => {
  render(<StoreShiftTimeline port={{ storeLifecycleWorkspace: read }} sourceState={state} />)
  await screen.findByText('Business Date 2026-11-20 · จำนวนกะ 2 กะ')
  expect(screen.getByText('OPENER-1')).toBeTruthy()
  expect(screen.getByText('OPENER-2')).toBeTruthy()
  expect(screen.getByText('2 ชม. 0 นาที')).toBeTruthy()
  const opened = screen.getAllByText(/8:00/)[0]
  expect(opened.getAttribute('datetime')).toBe('2026-11-20T01:00:00Z')
  const entries = screen.getAllByRole('listitem')
  expect(entries[0].textContent).toContain('H1')
  expect(entries[1].textContent).toContain('H2')
  expect(screen.queryByLabelText('ยืนยัน PIN')).toBeNull()
})

it('reads the immutable nullable close snapshot without PIN or new lifecycle commands', async () => {
  const closing = vi.fn(async () => ({ kind: 'ok' as const, value: first }))
  render(<StoreShiftTimeline port={{ storeLifecycleWorkspace: read, storeShiftClosing: closing }} sourceState={state} />)
  await screen.findByRole('button', { name: 'ดูผลปิดกะ' })
  fireEvent.click(screen.getByRole('button', { name: 'ดูผลปิดกะ' }))
  const dialog = within(screen.getByRole('dialog'))
  await dialog.findByText('ไม่ได้กระทบยอด (NotReconciled)')
  expect(dialog.getByText('600.00 บาท')).toBeTruthy()
  expect(dialog.queryByLabelText('ยืนยัน PIN')).toBeNull()
  expect(closing).toHaveBeenCalledWith('S1', 'H1', expect.any(AbortSignal))
})

it('ignores a late closing lookup after the selected shift changes', async () => {
  let finishFirst!: (result: { kind: 'ok'; value: StoreShiftEntry }) => void
  const late = new Promise<{ kind: 'ok'; value: StoreShiftEntry }>(resolve => { finishFirst = resolve })
  const closedSecond = { ...second, closing: { ...first.closing!, shiftId: 'H2', actualCashAmount: 700, cashDifference: 100, reconciliationStatus: 'Reconciled' } }
  const readClosed = async () => ({ kind: 'ok' as const, value: { ...workspace, stores: [{ ...workspace.stores[0], shifts: [first, closedSecond] }] } })
  const closing = vi.fn(async (_store: string, shift: string) => shift === 'H1' ? late : { kind: 'ok' as const, value: closedSecond })
  render(<StoreShiftTimeline port={{ storeLifecycleWorkspace: readClosed, storeShiftClosing: closing }} sourceState={state} />)
  await screen.findAllByRole('button', { name: 'ดูผลปิดกะ' })
  fireEvent.click(screen.getAllByRole('button', { name: 'ดูผลปิดกะ' })[0])
  await screen.findByText('กำลังอ่านผลปิดกะ')
  fireEvent.click(screen.getByRole('button', { name: 'ปิดผลปิดกะ' }))
  fireEvent.click(screen.getAllByRole('button', { name: 'ดูผลปิดกะ' })[1])
  await within(screen.getByRole('dialog')).findByText('700.00 บาท')
  await act(async () => finishFirst({ kind: 'ok', value: first }))
  const dialog = within(screen.getByRole('dialog'))
  expect(dialog.getByText('700.00 บาท')).toBeTruthy()
  expect(dialog.queryByText('ไม่ได้กระทบยอด (NotReconciled)')).toBeNull()
})

it('cancels reads on unmount and keeps an older Business Date separate from today', async () => {
  let finish!: (result: { kind: 'ok'; value: StoreWorkspace }) => void
  let signal: AbortSignal | undefined
  const waiting = vi.fn((abort?: AbortSignal) => {
    signal = abort
    return new Promise<{ kind: 'ok'; value: StoreWorkspace }>(resolve => { finish = resolve })
  })
  const view = render(<StoreShiftTimeline port={{ storeLifecycleWorkspace: waiting }} sourceState={state} />)
  view.unmount()
  expect(signal!.aborted).toBe(true)
  await act(async () => finish({ kind: 'ok', value: workspace }))
  const old = { ...state, businessDate: '2026-11-19' }
  const today = async () => ({ kind: 'ok' as const, value: { ...workspace, current: old, stores: [] } })
  render(<StoreShiftTimeline port={{ storeLifecycleWorkspace: today }} sourceState={old} />)
  await screen.findByText('Business Date 2026-11-20 · จำนวนกะ 0 กะ')
  expect(screen.getByText('ยังไม่มีกะในวันธุรกิจนี้')).toBeTruthy()
  expect(screen.queryByText('OPENER-1')).toBeNull()
})

it('is wired through the normal store page', async () => {
  const fixture = createOrderingPreview()
  const client = { ...fixture.client, storeLifecycleCurrent: async () => ({ kind: 'ok' as const, value: state }), storeLifecycleWorkspace: read }
  render(<App client={client} />)
  fireEvent.click(screen.getByRole('button', { name: 'ร้านและกะ' }))
  await screen.findByText('Business Date 2026-11-20 · จำนวนกะ 2 กะ')
  expect(screen.getByText('ผลปิดกะล่าสุด')).toBeTruthy()
})

it('retains Branch ordering after a backward wall clock change and clamps elapsed duration', async () => {
  const earlierClose = { ...first, closing: { ...first.closing!, context: context('CLOSER-1', '2026-11-20T00:59:00Z') } }
  const source = async () => ({ kind: 'ok' as const, value: { ...workspace, stores: [{ ...workspace.stores[0], shifts: [earlierClose, second] }] } })
  render(<StoreShiftTimeline port={{ storeLifecycleWorkspace: source }} sourceState={state} />)
  await screen.findByText('Business Date 2026-11-20 · จำนวนกะ 2 กะ')
  const rows = screen.getAllByRole('listitem')
  expect(rows[0].textContent).toContain('H1')
  expect(rows[0].textContent).toContain('0 ชม. 0 นาที')
  expect(rows[1].textContent).toContain('H2')
})

it('does not show empty financial values when workspace loading fails', async () => {
  render(<StoreShiftTimeline port={{ storeLifecycleWorkspace: async () => ({ kind: 'unavailable' as const, reason: 'network' as const }) }} sourceState={state} />)
  await screen.findByText('ยังอ่านประวัติกะไม่ได้')
  expect(screen.queryByText(/จำนวนกะ 0/)).toBeNull()
  expect(screen.queryByRole('listitem')).toBeNull()
})

it('shows current cash applied totals and receipt count from the normal store page', async () => {
  const fixture = createOrderingPreview()
  const summary = { source: 'CashSales' as const, store: { receiptCount: 3, appliedCashAmount: 360 }, shift: { receiptCount: 1, appliedCashAmount: 200 } }
  const source = async () => ({ kind: 'ok' as const, value: { ...workspace, cashSummary: summary } })
  const client = { ...fixture.client, storeLifecycleCurrent: async () => ({ kind: 'ok' as const, value: state }), storeLifecycleWorkspace: source }
  render(<App client={client} />)
  fireEvent.click(screen.getByRole('button', { name: 'ร้านและกะ' }))
  const live = within(await screen.findByRole('region', { name: 'สรุปเงินสดที่บันทึกล่าสุด' }))
  const currentShift = within(live.getByRole('region', { name: 'เงินสดของกะปัจจุบัน' }))
  expect(currentShift.getByText('1 ใบ')).toBeTruthy()
  expect(currentShift.getByText('200.00 บาท')).toBeTruthy()
  expect(currentShift.queryByText('300.00 บาท')).toBeNull()
  const currentStore = within(live.getByRole('region', { name: 'เงินสดสะสมรอบร้าน' }))
  expect(currentStore.getByText('3 ใบ')).toBeTruthy()
  expect(currentStore.getByText('360.00 บาท')).toBeTruthy()
})

it('keeps a frozen closing cash summary separate from later live totals', async () => {
  const frozen = { source: 'CashSales' as const, store: { receiptCount: 1, appliedCashAmount: 100 }, shift: { receiptCount: 1, appliedCashAmount: 100 } }
  const live = { source: 'CashSales' as const, store: { receiptCount: 2, appliedCashAmount: 300 }, shift: { receiptCount: 1, appliedCashAmount: 200 } }
  const source = async () => ({ kind: 'ok' as const, value: { ...workspace, cashSummary: live } })
  const closing = vi.fn(async () => ({ kind: 'ok' as const, value: { ...first, cashSummary: frozen } }))
  render(<StoreShiftTimeline port={{ storeLifecycleWorkspace: source, storeShiftClosing: closing }} sourceState={state} />)
  await screen.findByRole('region', { name: 'สรุปเงินสดที่บันทึกล่าสุด' })
  fireEvent.click(screen.getByRole('button', { name: 'ดูผลปิดกะ' }))
  const recorded = within(await screen.findByRole('region', { name: 'สรุปเงินสดที่บันทึก ณ เวลาปิด' }))
  expect(recorded.getAllByText('100.00 บาท')).toHaveLength(2)
  expect(recorded.queryByText('300.00 บาท')).toBeNull()
  const dialog = within(screen.getByRole('dialog'))
  expect(dialog.getByText('ไม่ได้กระทบยอด (NotReconciled)')).toBeTruthy()
})

it('shows legacy missing captured cash totals as unavailable and never substitutes live cash totals', async () => {
  const source = async () => ({ kind: 'ok' as const, value: { ...workspace, cashSummary: {
    source: 'CashSales' as const, store: { receiptCount: 2, appliedCashAmount: 300 }, shift: null,
  } } })
  const closing = vi.fn(async () => ({ kind: 'ok' as const, value: { ...first, cashSummary: null } }))
  render(<StoreShiftTimeline port={{ storeLifecycleWorkspace: source, storeShiftClosing: closing }} sourceState={state} />)
  await screen.findByRole('button', { name: 'ดูผลปิดกะ' })
  fireEvent.click(screen.getByRole('button', { name: 'ดูผลปิดกะ' }))
  const dialog = within(screen.getByRole('dialog'))
  await dialog.findByText('ผลปิดกะนี้ไม่มีสรุปยอดขายเงินสดที่บันทึกไว้')
  expect(dialog.queryByText('300.00 บาท')).toBeNull()
  expect(dialog.queryByText('0.00 บาท')).toBeNull()
})

it('invalidates live cash totals while refreshing and keeps them hidden on a failed response', async () => {
  let finish!: (value: { kind: 'unavailable'; reason: 'protocol' }) => void
  const source = vi.fn()
    .mockResolvedValueOnce({ kind: 'ok', value: { ...workspace, cashSummary: {
      source: 'CashSales', store: { receiptCount: 1, appliedCashAmount: 999 }, shift: null,
    } } })
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  render(<StoreShiftTimeline port={{ storeLifecycleWorkspace: source }} sourceState={state} />)
  await screen.findByText('999.00 บาท')
  fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติกะอีกครั้ง' }))
  await screen.findByText('กำลังอ่านประวัติกะ')
  expect(screen.queryByText('999.00 บาท')).toBeNull()
  await act(async () => finish({ kind: 'unavailable', reason: 'protocol' }))
  await screen.findByText('ยังอ่านประวัติกะไม่ได้')
  expect(screen.queryByText('999.00 บาท')).toBeNull()
  expect(screen.queryByText('0.00 บาท')).toBeNull()
})

it('associates live cash totals with the actual older open-store Business Date after rollover', async () => {
  const old = { ...state, businessDate: '2026-11-19' }
  const source = async () => ({ kind: 'ok' as const, value: { ...workspace, current: old, stores: [], cashSummary: {
    source: 'CashSales' as const, store: { receiptCount: 1, appliedCashAmount: 900 }, shift: { receiptCount: 1, appliedCashAmount: 900 },
  } } })
  render(<StoreShiftTimeline port={{ storeLifecycleWorkspace: source }} sourceState={old} />)
  await screen.findByText('Business Date 2026-11-20 · จำนวนกะ 0 กะ')
  const summary = within(screen.getByRole('region', { name: 'สรุปเงินสดที่บันทึกล่าสุด' }))
  expect(summary.getByText('รอบร้าน S1 · Business Date 2026-11-19')).toBeTruthy()
  expect(summary.getAllByText('900.00 บาท')).toHaveLength(2)
  expect(summary.queryByText(/Business Date 2026-11-20/)).toBeNull()
})

const financials = {
  itemGrossAmount: 120, lineDiscountAmount: 10, billDiscountAmount: 5, serviceChargeAmount: 5.9,
  totalBeforeRounding: 110.9, roundingAdjustment: -0.9, amountDue: 110, vatInclusiveAmount: 7.26, amountBeforeVat: 103.64,
}

it('shows recorded bill tax, discounts and rounding separately from newer live cash totals', async () => {
  const captured = { ...first, cashSummary: { source: 'CashSales' as const,
    store: { receiptCount: 1, appliedCashAmount: 110, financials },
    shift: { receiptCount: 1, appliedCashAmount: 110, financials } } }
  const live = { ...workspace, cashSummary: { source: 'CashSales' as const,
    store: { receiptCount: 2, appliedCashAmount: 220 }, shift: { receiptCount: 1, appliedCashAmount: 110 } } }
  render(<StoreShiftTimeline sourceState={state} port={{
    storeLifecycleWorkspace: async () => ({ kind: 'ok', value: live }),
    storeShiftClosing: async () => ({ kind: 'ok', value: captured }),
  }} />)
  await screen.findByText('Business Date 2026-11-20 · จำนวนกะ 2 กะ')
  fireEvent.click(screen.getAllByRole('button', { name: 'ดูผลปิดกะ' })[0])
  const dialog = within(screen.getByRole('dialog'))
  await dialog.findByText('ยอดขายเงินสด ณ เวลาปิด')
  const shift = within(dialog.getByRole('region', { name: 'เงินสดของกะที่ปิด' }))
  fireEvent.click(shift.getByText('รายละเอียดบิลเงินสด'))
  expect(shift.getByText('7.26 บาท')).toBeTruthy()
  expect(shift.getByText('-0.90 บาท')).toBeTruthy()
  expect(shift.getByText('ส่วนลดท้ายบิล')).toBeTruthy()
  expect(dialog.queryByText('220.00 บาท')).toBeNull()
})

it('labels older captured cash data without complete financial fields as unavailable', async () => {
  const saved = { ...first, cashSummary: { source: 'CashSales' as const,
    store: { receiptCount: 1, appliedCashAmount: 100 }, shift: { receiptCount: 1, appliedCashAmount: 100 } } }
  render(<StoreShiftTimeline sourceState={state} port={{
    storeLifecycleWorkspace: read,
    storeShiftClosing: async () => ({ kind: 'ok', value: saved }),
  }} />)
  await screen.findByText('Business Date 2026-11-20 · จำนวนกะ 2 กะ')
  fireEvent.click(screen.getAllByRole('button', { name: 'ดูผลปิดกะ' })[0])
  const dialog = within(screen.getByRole('dialog'))
  await dialog.findByText('ยอดขายเงินสด ณ เวลาปิด')
  expect(dialog.getAllByText('ยังไม่มีรายละเอียดภาษีและส่วนลดที่บันทึกไว้ครบ')).toHaveLength(2)
  expect(dialog.queryByText('รายละเอียดบิลเงินสด')).toBeNull()
})

it('shows live table state separately from the immutable carryover counts at closing', async () => {
  const live = { ...workspace, tables: { openTableCount: 3, awaitingPaymentTableCount: 2, partiallyPaidTableCount: 1 } }
  const saved = { ...first, cashSummary: { source: 'CashSales' as const,
    store: { receiptCount: 0, appliedCashAmount: 0 }, shift: null,
    tables: { openTableCount: 2, awaitingPaymentTableCount: 1, partiallyPaidTableCount: 0 } } }
  render(<StoreShiftTimeline sourceState={state} port={{
    storeLifecycleWorkspace: async () => ({ kind: 'ok', value: live }),
    storeShiftClosing: async () => ({ kind: 'ok', value: saved }),
  }} />)
  const currentTables = within(await screen.findByRole('region', { name: 'สถานะโต๊ะล่าสุด' }))
  expect(currentTables.getByText('3 โต๊ะ')).toBeTruthy()
  expect(currentTables.getByText('1 โต๊ะ')).toBeTruthy()
  fireEvent.click(screen.getAllByRole('button', { name: 'ดูผลปิดกะ' })[0])
  const dialog = within(screen.getByRole('dialog'))
  const recorded = within(await dialog.findByRole('region', { name: 'โต๊ะ ณ เวลาปิด' }))
  expect(recorded.getByText('2 โต๊ะ')).toBeTruthy()
  expect(recorded.getByText('0 โต๊ะ')).toBeTruthy()
  expect(recorded.queryByText('3 โต๊ะ')).toBeNull()
})

it('opens report delivery browsing with the immutable historical store and shift identity', async () => {
  const open = vi.fn()
  render(<StoreShiftTimeline port={{ storeLifecycleWorkspace: read }} sourceState={state} onOpenReport={open} />)
  fireEvent.click(await screen.findByRole('button', { name: 'ดูการส่งรายงานของกะนี้' }))
  expect(open).toHaveBeenCalledWith({ branchId: workspace.branchId, store: workspace.stores[0], shift: first },
    screen.getByRole('button', { name: 'ดูการส่งรายงานของกะนี้' }))
})

const saved: StoreShiftEntry = {
  ...first,
  cashSummary: {
    source: 'CashSales',
    store: { receiptCount: 1, appliedCashAmount: 110, financials },
    shift: { receiptCount: 1, appliedCashAmount: 110, financials },
    tables: { openTableCount: 2, awaitingPaymentTableCount: 1, partiallyPaidTableCount: 0 },
  },
}
const savedTimeline = async () => ({ kind: 'ok' as const, value: {
  ...workspace, stores: [{ ...workspace.stores[0], shifts: [saved, second] }],
} })
const inspect = () => screen.findByRole('button', { name: 'ดูผลปิดกะ' })
const refreshClose = () => screen.getByRole('button', { name: 'อ่านผลปิดกะอีกครั้ง' })
const conflict = 'ผลปิดกะไม่ตรงกับประวัติกะ กรุณาอ่านผลปิดกะอีกครั้ง'

const conflicts: [string, (detail: StoreShiftEntry) => void][] = [
  ['different store', d => { d.storeSessionId = 'S2' }],
  ['different shift', d => { d.shiftId = 'H2' }],
  ['different closing store', d => { d.closing!.storeSessionId = 'S2' }],
  ['different closing shift', d => { d.closing!.shiftId = 'H2' }],
  ['no closing', d => { d.closing = null }],
  ['store close instead of shift close', d => { d.closing!.closesStore = true }],
  ['opening cash', d => { d.openingCashAmount = null }],
  ['opening employee', d => { d.opened.employeeId = 'OTHER' }],
  ['opening date', d => { d.opened.branchLocalDate = '2026-11-19' }],
  ['opening instant', d => { d.opened.occurredAt = '2026-11-20T01:00:00.0000001Z' }],
  ['closing employee', d => { d.closing!.context.employeeId = 'OTHER' }],
  ['closing device', d => { d.closing!.context.deviceId = 'D2' }],
  ['closing instant', d => { d.closing!.context.occurredAt = '2026-11-20T02:00:00.0000001Z' }],
  ['expected cash', d => { d.closing!.expectedCashAmount = 777 }],
  ['actual cash', d => { d.closing!.actualCashAmount = 0 }],
  ['cash difference', d => { d.closing!.cashDifference = 0 }],
  ['reconciliation', d => { d.closing!.reconciliationStatus = 'Reconciled' }],
  ['missing saved totals', d => { d.cashSummary = null }],
  ['store receipts', d => { d.cashSummary!.store.receiptCount++ }],
  ['missing shift totals', d => { d.cashSummary!.shift = null }],
  ['missing financial breakdown', d => { d.cashSummary!.shift!.financials = null }],
  ['discount', d => { d.cashSummary!.store.financials!.billDiscountAmount++ }],
  ['VAT', d => { d.cashSummary!.shift!.financials!.vatInclusiveAmount++ }],
  ['open tables', d => { d.cashSummary!.tables!.openTableCount++ }],
  ['missing table counts', d => { d.cashSummary!.tables = null }],
]

it.each(conflicts)('withholds the entire conflicting closing for %s and retries only on request', async (_, change) => {
  const different = structuredClone(saved)
  change(different)
  const closing = vi.fn().mockResolvedValueOnce({ kind: 'ok', value: different }).mockResolvedValue({ kind: 'ok', value: saved })
  render(<StoreShiftTimeline port={{ storeLifecycleWorkspace: savedTimeline, storeShiftClosing: closing }} sourceState={state} />)
  fireEvent.click(await inspect())
  const dialog = within(screen.getByRole('dialog'))
  await dialog.findByText(conflict)
  expect(dialog.queryByText('ยอดที่ควรมี')).toBeNull()
  expect(dialog.queryByText('ผู้ยืนยัน')).toBeNull()
  expect(dialog.queryByRole('region')).toBeNull()
  expect(closing).toHaveBeenCalledTimes(1)
  fireEvent.click(refreshClose())
  await dialog.findByText('600.00 บาท')
  expect(dialog.queryByText(conflict)).toBeNull()
  expect(closing).toHaveBeenCalledTimes(2)
  expect(closing.mock.calls[1].slice(0, 2)).toEqual(['S1', 'H1'])
})

it('accepts equivalent UTC values and independently ordered saved totals', async () => {
  const detail = structuredClone(saved)
  detail.opened.occurredAt = '2026-11-20T01:00:00.000+00:00'
  detail.closing!.context.occurredAt = '2026-11-20T02:00:00.0000000Z'
  detail.cashSummary!.shift = { financials, appliedCashAmount: 110, receiptCount: 1 }
  render(<StoreShiftTimeline port={{ storeLifecycleWorkspace: savedTimeline,
    storeShiftClosing: async () => ({ kind: 'ok', value: detail }) }} sourceState={state} />)
  fireEvent.click(await inspect())
  await within(screen.getByRole('dialog')).findByText('600.00 บาท')
})

it.each([null, undefined])('honors an explicitly absent timeline summary when the detail has %s totals', async summary => {
  const source = async () => ({ kind: 'ok' as const, value: { ...workspace,
    stores: [{ ...workspace.stores[0], shifts: [{ ...first, cashSummary: null }] }],
  } })
  const closing = vi.fn().mockResolvedValueOnce({ kind: 'ok', value: saved })
    .mockResolvedValue({ kind: 'ok', value: { ...first, cashSummary: summary } })
  render(<StoreShiftTimeline port={{ storeLifecycleWorkspace: source, storeShiftClosing: closing }} sourceState={state} />)
  fireEvent.click(await inspect())
  await screen.findByText(conflict)
  expect(screen.queryByText('ยอดขายเงินสด ณ เวลาปิด')).toBeNull()
  fireEvent.click(refreshClose())
  await screen.findByText('ผลปิดกะนี้ไม่มีสรุปยอดขายเงินสดที่บันทึกไว้')
  expect(screen.getByText('600.00 บาท')).toBeTruthy()
})

it('clears a successful closing immediately when a reread is pending and rejects replacement evidence', async () => {
  let complete!: (value: unknown) => void
  const closing = vi.fn().mockResolvedValueOnce({ kind: 'ok', value: saved })
    .mockReturnValueOnce(new Promise(resolve => { complete = resolve }))
  render(<StoreShiftTimeline port={{ storeLifecycleWorkspace: savedTimeline, storeShiftClosing: closing }} sourceState={state} />)
  fireEvent.click(await inspect())
  await screen.findByText('600.00 บาท')
  fireEvent.click(refreshClose())
  expect(screen.getByText('กำลังอ่านผลปิดกะ')).toBeTruthy()
  expect(screen.queryByText('600.00 บาท')).toBeNull()
  await act(async () => complete({ kind: 'ok', value: first }))
  expect(screen.getByText(conflict)).toBeTruthy()
  expect(screen.queryByText('ยอดที่ควรมี')).toBeNull()
})

it.each(['refresh', 'workspace reader', 'lifecycle state', 'closing access'])('discards a held closing on %s change', async change => {
  let complete!: (value: unknown) => void
  const closing = vi.fn().mockReturnValue(new Promise(resolve => { complete = resolve }))
  const port = { storeLifecycleWorkspace: savedTimeline, storeShiftClosing: closing }
  const view = render(<StoreShiftTimeline port={port} sourceState={state} />)
  fireEvent.click(await inspect())
  expect(screen.getByText('กำลังอ่านผลปิดกะ')).toBeTruthy()
  if (change === 'refresh') fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติกะอีกครั้ง' }))
  if (change === 'workspace reader') view.rerender(<StoreShiftTimeline port={{ ...port, storeLifecycleWorkspace: read }} sourceState={state} />)
  if (change === 'lifecycle state') view.rerender(<StoreShiftTimeline port={port} sourceState={null} />)
  if (change === 'closing access') {
    view.rerender(<StoreShiftTimeline port={{ storeLifecycleWorkspace: savedTimeline }} sourceState={state} />)
    view.rerender(<StoreShiftTimeline port={port} sourceState={state} />)
  }
  expect(closing.mock.calls[0][2].aborted).toBe(true)
  const getter = vi.fn(() => saved)
  await act(async () => complete({ kind: 'ok', get value() { return getter() } }))
  await inspect()
  expect(getter).not.toHaveBeenCalled()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(closing).toHaveBeenCalledTimes(1)
})

it.each(['button', 'cancel'])('returns focus to the selected shift after %s dismissal', async method => {
  const closing = vi.fn().mockResolvedValue({ kind: 'ok', value: saved })
  const timeline = vi.fn(savedTimeline)
  render(<StoreShiftTimeline port={{ storeLifecycleWorkspace: timeline, storeShiftClosing: closing }} sourceState={state} />)
  const row = await inspect()
  fireEvent.click(row)
  await screen.findByText('600.00 บาท')
  if (method === 'button') fireEvent.click(screen.getByRole('button', { name: 'ปิดผลปิดกะ' }))
  else fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement).toBe(row)
  expect(timeline).toHaveBeenCalledTimes(1)
})

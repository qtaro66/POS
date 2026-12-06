import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { createOrderingClient } from '../api/orderingClient.ts'
import { parseTransferItemDetails, validateTransferDetailsEntry } from '../api/transferItemDetailsContracts.ts'
import { TransferItemDetails } from './TransferItemDetails.tsx'

const identity = { serviceOrigin: 'https://branch.example.test', branchId: 'BRANCH', deviceId: 'DEVICE', employeeId: 'EMPLOYEE', deviceCredential: 'v1.synthetic', employeeSessionToken: 'v1.employee' }
const totals = (gross: number, discount: number) => ({ itemGrossAmount: gross, lineDiscountAmount: discount, billDiscountAmount: 0, serviceChargeAmount: 0, vatInclusiveAmount: 0, roundingAdjustment: Math.floor(gross - discount) - (gross - discount), amountDue: Math.floor(gross - discount) })
function fixture(kind: 'FixedAmount' | 'Percentage' | null = 'FixedAmount', whole = false) {
  const allocation = { sourceOrderLineId: 'LINE', destinationOrderLineId: 'MOVED', displayName: 'Frozen item', availableQuantity: 3, movedQuantity: whole ? 3 : 1, remainingQuantity: whole ? 0 : 2,
    originalDiscountRequested: kind === null ? null : kind === 'Percentage' ? 10 : 1,
    remainingDiscountAllocation: kind === null || whole ? null : kind === 'Percentage' ? 10 : .67,
    movedDiscountAllocation: kind === null ? null : kind === 'Percentage' ? 10 : whole ? 1 : .33 }
  const request = { schemaVersion: 1, commandRequestId: '11111111-2222-4333-8444-555555555555', sourceSessionId: 'SOURCE', sourceVersion: 1, destinationSessionId: 'DESTINATION', destinationVersion: 1,
    reason: 'Guests split', items: [{ orderLineId: 'LINE', quantity: allocation.movedQuantity, notifyQuantity: 1 }], previewToken: 'A'.repeat(64) }
  const preview = { schemaVersion: 1, branchId: 'BRANCH', commandRequestId: request.commandRequestId, sourceSessionId: 'SOURCE', destinationSessionId: 'DESTINATION', sourceTableId: 'A01', destinationTableId: 'A02', sourceVersion: 1, destinationVersion: 1,
    sourceBefore: totals(300, kind === null ? 0 : kind === 'Percentage' ? 30 : 1), sourceAfter: totals(whole ? 0 : 200, whole || kind === null ? 0 : kind === 'Percentage' ? 20 : .67),
    destinationBefore: totals(0, 0), destinationAfter: totals(whole ? 300 : 100, kind === null ? 0 : kind === 'Percentage' ? whole ? 30 : 10 : whole ? 1 : .33), lines: [allocation], previewToken: request.previewToken }
  const parent = validateTransferDetailsEntry({ sequence: 1, request, receipt: { schemaVersion: 1, preview, sourceVersion: 2, destinationVersion: 2, committedAt: '2026-12-06T00:00:00Z' } }, identity)
  const body = { schemaVersion: 1, branchId: 'BRANCH', deviceId: 'DEVICE', employeeId: 'EMPLOYEE', commandRequestId: request.commandRequestId, sourceSessionId: 'SOURCE', destinationSessionId: 'DESTINATION', committedAt: parent.receipt.committedAt,
    lines: [{ allocation, sellableItemId: 'ITEM', unitPrice: 90, fulfillmentType: 'Takeaway', comment: 'Captured note', options: [{ optionId: 'TOP', displayName: 'Frozen topping', quantityPerItem: 1, unitPrice: 10 }], discountKind: kind }] }
  return { parent, body }
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe('immutable transfer item evidence', () => {
  it('binds owner, receipt, allocation and metadata, detaching immutable values', () => {
    const { parent, body } = fixture(), parsed = parseTransferItemDetails(body, identity, parent)
    body.lines[0].options[0].displayName = 'Changed caller'
    expect(parsed.lines[0].options[0].displayName).toBe('Frozen topping'); expect(Object.isFrozen(parsed.lines[0].options)).toBe(true)
    expect(JSON.stringify(parsed)).not.toMatch(/deviceCredential|employeeSessionToken|serviceOrigin/)
    for (const value of [
      { ...body, branchId: 'OTHER' }, { ...body, employeeId: 'OTHER' }, { ...body, deviceId: 'OTHER' }, { ...body, sourceSessionId: 'OTHER' }, { ...body, destinationSessionId: 'OTHER' }, { ...body, commandRequestId: 'OTHER' }, { ...body, committedAt: '2026-12-07T00:00:00Z' },
      { ...body, extra: true }, { ...body, lines: [] }, { ...body, lines: [{ ...body.lines[0], unitPrice: -1 }] }, { ...body, lines: [{ ...body.lines[0], fulfillmentType: 'Other' }] },
      { ...body, lines: [{ ...body.lines[0], allocation: { ...body.lines[0].allocation, movedQuantity: 2 } }] }, { ...body, lines: [{ ...body.lines[0], discountKind: null }] },
      { ...body, lines: [{ ...body.lines[0], options: [{ ...body.lines[0].options[0], quantityPerItem: 0 }] }] },
    ]) expect(() => parseTransferItemDetails(value, identity, parent)).toThrow()
  })
  it.each(['FixedAmount', 'Percentage', null] as const)('preserves partial and whole %s request-allocation semantics', kind => {
    for (const whole of [false, true]) {
      const { body, parent } = fixture(kind, whole), parsed = parseTransferItemDetails(body, identity, parent)
      expect(parsed.lines[0].discountKind).toBe(kind); expect(parsed.lines[0].allocation.remainingQuantity).toBe(whole ? 0 : 2)
      if (whole) expect(parsed.lines[0].allocation.remainingDiscountAllocation).toBeNull()
    }
  })
  it('validates parent before transport, sends authenticated GET and distinguishes absence from unavailable evidence', async () => {
    const { parent, body } = fixture(), calls: string[] = []; let count = 0
    const client = createOrderingClient(identity, { fetch: async (url, init) => {
      calls.push(String(url)); expect(init.method).toBe('GET'); expect(init.body).toBeUndefined()
      expect(new Headers(init.headers).get('Authorization')).toBe('Device v1.synthetic'); expect(new Headers(init.headers).get('X-Pos-Employee-Session')).toBe('v1.employee')
      return ++count === 1 ? json(body) : count === 2 ? json({ schemaVersion: 1, errorCode: 'TransferDetailsNotFound' }, 404) : json({ error: 'PRIVATE' }, 503)
    } })
    await expect(client.transferItemDetails({ ...parent, request: { ...parent.request, previewToken: null } })).rejects.toThrow(); expect(calls).toEqual([])
    expect((await client.transferItemDetails(parent)).kind).toBe('ok'); expect(calls[0]).toMatch(new RegExp('/' + parent.request.commandRequestId + '/details$'))
    expect((await client.transferItemDetails(parent)).kind).toBe('notFound'); await expect(client.transferItemDetails(parent)).rejects.toThrow()
  })
  it('reads explicitly and displays captured price/options/fulfillment/note plus parent-fragment discount labels', async () => {
    const { parent, body } = fixture(), calls: string[] = [], user = userEvent.setup()
    const client = createOrderingClient(identity, { fetch: async (_url, init) => { calls.push(init.method!); return json(body) } })
    render(<TransferItemDetails client={client} entry={parent} />); expect(calls).toEqual([])
    await user.click(screen.getByRole('button', { name: 'ตรวจรายละเอียดรายการที่ย้าย' }))
    await screen.findByText('หมายเหตุที่บันทึก: Captured note')
    expect(screen.getByText('ราคาสินค้าต่อหน่วยก่อนรวมตัวเลือก: 90.00 บาท')).toBeDefined()
    expect(screen.getByText('Frozen topping: 1 ต่อสินค้า · ราคาตัวเลือกต่อหน่วย 10.00 บาท')).toBeDefined()
    expect(screen.getByText('กลับบ้าน · ย้าย 1 · เหลือ 2')).toBeDefined()
    expect(screen.getByText('คำขอส่วนลดของส่วนต้นทางก่อนย้ายครั้งนี้: 1 บาท')).toBeDefined()
    expect(screen.getByText('คำขอส่วนลดที่อยู่กับส่วนที่ย้าย: 0.33 บาท')).toBeDefined()
    expect(calls).toEqual(['GET']); expect(screen.getAllByRole('button')).toHaveLength(1)
  })
  it('hides stale success on refresh and fails closed without leaking server details', async () => {
    const { parent, body } = fixture(); let count = 0; const user = userEvent.setup()
    const client = createOrderingClient(identity, { fetch: async () => ++count === 1 ? json(body) : json({ error: 'PRIVATE' }, 503) })
    render(<TransferItemDetails client={client} entry={parent} />)
    await user.click(screen.getByRole('button', { name: 'ตรวจรายละเอียดรายการที่ย้าย' })); await screen.findByText('หมายเหตุที่บันทึก: Captured note')
    await user.click(screen.getByRole('button', { name: 'ตรวจรายละเอียดรายการที่ย้าย' })); await screen.findByRole('alert')
    expect(screen.queryByText('หมายเหตุที่บันทึก: Captured note')).toBeNull(); expect(screen.queryByText(/PRIVATE/)).toBeNull()
  })
  it('aborts and ignores a late response when the parent or actor changes', async () => {
    const { parent, body } = fixture(); let release!: (value: Response) => void; const pending = new Promise<Response>(resolve => { release = resolve })
    let signal: AbortSignal | undefined; const user = userEvent.setup()
    const client = createOrderingClient(identity, { fetch: async (_url, init) => { signal = init.signal!; return pending } })
    const view = render(<TransferItemDetails client={client} entry={parent} />)
    await user.click(screen.getByRole('button', { name: 'ตรวจรายละเอียดรายการที่ย้าย' }))
    const replacement = fixture().parent
    view.rerender(<TransferItemDetails client={client} entry={replacement} />); expect(signal!.aborted).toBe(true)
    await act(async () => { release(json(body)); await pending }); expect(screen.queryByText('หมายเหตุที่บันทึก: Captured note')).toBeNull()
    const other = createOrderingClient({ ...identity, employeeId: 'OTHER' }, { fetch: async () => json({ schemaVersion: 1, errorCode: 'TransferDetailsNotFound' }, 404) })
    view.rerender(<TransferItemDetails client={other} entry={replacement} />)
    await user.click(screen.getByRole('button', { name: 'ตรวจรายละเอียดรายการที่ย้าย' })); await screen.findByText('ไม่พบรายละเอียดสำหรับพนักงานและเครื่องนี้')
  })
})

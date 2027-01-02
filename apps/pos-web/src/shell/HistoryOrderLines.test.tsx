import { fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it } from 'vitest'
import type { CashHistoryProductionLine } from '../api/cashHistoryProductionContracts.ts'
import { HistoryOrderLines } from './HistoryOrderLines.tsx'

function line(orderLineId: string, lineSequence: number): CashHistoryProductionLine {
  return {
    orderLineId, lineSequence, displayName: 'Same name', quantity: 3, fulfillmentType: 'DineIn',
    options: [{ optionGroupId: null, displayName: 'option-' + orderLineId, quantityPerItem: 2 }],
    comment: '<b>' + orderLineId + '</b>',
  }
}
const lines = [line('LINE-10', 4), line('LINE-1', 9), line('line-1', 12)]
const match = 'ตรงกับรหัสรายการที่ค้นหา'
const go = 'ไปยังรายการที่ค้นหา'
const narrow = 'แสดงเฉพาะรายการที่ค้นหา'
const back = 'กลับไปยังตัวเลือกรายการ'

it.each([undefined, 'LINE', 'Line-1', 'Same name'])('does not infer a match for %s', appliedLineId => {
  render(<HistoryOrderLines lines={lines} appliedLineId={appliedLineId} />)
  expect(screen.queryByText(match)).toBeNull()
  expect(screen.queryByRole('button')).toBeNull()
  expect(screen.getAllByText('Same name')).toHaveLength(3)
})

it.each([0, 1, 2])('retains position, submitted sequence and literal evidence for match %i', index => {
  const selected = lines[index]
  render(<HistoryOrderLines lines={lines} appliedLineId={selected.orderLineId} />)
  const list = screen.getByRole('list', { name: 'รายการสินค้าในออร์เดอร์เดิม' })
  const original = Array.from(list.children, item => item.textContent)
  expect(screen.getByText('ตรงกับรายการที่ ' + (index + 1) + ' จาก 3 ในออร์เดอร์')).toBeTruthy()
  const target = screen.getByText(match).closest('li')!
  expect(target).toBe(list.children[index])
  const toggle = screen.getByRole('button', { name: narrow })
  expect(toggle.getAttribute('aria-controls')).toBe(list.id)
  fireEvent.click(toggle)
  expect(toggle.getAttribute('aria-pressed')).toBe('true')
  expect(list.children).toHaveLength(1)
  expect(list.firstElementChild).toBe(target)
  expect(target.value).toBe(index + 1)
  expect(within(target).getByText('รหัสรายการ ' + selected.orderLineId + ' · ลำดับเดิม ' + selected.lineSequence)).toBeTruthy()
  expect(within(target).getByText('option-' + selected.orderLineId + ' ×2 ต่อหน่วย')).toBeTruthy()
  expect(within(target).getByText('หมายเหตุเดิม: ' + selected.comment)).toBeTruthy()
  expect(target.querySelector('b')).toBeNull()
  fireEvent.click(toggle)
  expect(toggle.getAttribute('aria-pressed')).toBe('false')
  expect(Array.from(list.children, item => item.textContent)).toEqual(original)
})

it('keeps keyboard targets local to simultaneously displayed orders with identical IDs', () => {
  render(<>
    <section aria-label="paid"><HistoryOrderLines lines={lines} appliedLineId="LINE-1" /></section>
    <section aria-label="cancelled"><HistoryOrderLines lines={lines} appliedLineId="LINE-1" /></section>
  </>)
  const paid = within(screen.getByRole('region', { name: 'paid' }))
  const cancelled = within(screen.getByRole('region', { name: 'cancelled' }))
  for (const scope of [paid, cancelled]) {
    const jump = scope.getByRole('button', { name: go })
    const target = scope.getByText(match).closest('li')
    expect(document.getElementById(jump.getAttribute('aria-controls')!)).toBe(target)
    fireEvent.click(jump)
    expect(document.activeElement).toBe(target)
    fireEvent.click(scope.getByRole('button', { name: back }))
    expect(document.activeElement).toBe(jump)
  }
  fireEvent.click(cancelled.getByRole('button', { name: narrow }))
  expect(paid.getAllByText('Same name')).toHaveLength(3)
  expect(cancelled.getAllByText('Same name')).toHaveLength(1)
})

it('marks a single line without offering to hide other items or moving focus on load', () => {
  const view = render(<><input aria-label="draft" /><HistoryOrderLines lines={lines} /></>)
  const draft = screen.getByLabelText('draft')
  draft.focus()
  view.rerender(<><input aria-label="draft" /><HistoryOrderLines lines={[lines[1]]} appliedLineId="LINE-1" /></>)
  expect(screen.getByText(match)).toBeTruthy()
  expect(screen.queryByRole('button', { name: narrow })).toBeNull()
  expect(document.activeElement).toBe(draft)
})

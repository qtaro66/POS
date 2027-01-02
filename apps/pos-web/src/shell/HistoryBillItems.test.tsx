import { fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { HistoryBillItems } from './HistoryBillItems.tsx'
import { HistoryBillLink, HistoryBillScope } from './HistoryBillLinks.tsx'

const lines = [
  { orderLineId: 'LINE-1', displayName: 'ข้าวผัด', orderBatchId: 'ORDER', comment: 'ไม่เผ็ด\nแยกน้ำ', options: [{ displayName: 'ไข่ดาว' }] },
  { orderLineId: 'LINE-10', displayName: 'Tea', orderBatchId: 'ORDER-2', comment: null, options: [] },
  { orderLineId: 'line-1', displayName: 'ข้าวผัด', orderBatchId: 'ORDER', comment: 'ข้าวผัด', options: [] },
]
const first = 'ไปยังผลแรกในบิล'
const back = 'กลับไปช่องค้นหาในบิล'
const previous = 'ผลก่อนหน้าในบิล'
const next = 'ผลถัดไปในบิล'
const input = () => screen.getByRole('searchbox') as HTMLInputElement
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement
const search = (value: string) => fireEvent.change(input(), { target: { value } })
const field = (value: string) => fireEvent.change(screen.getByLabelText('ค้นจาก'), { target: { value } })
const row = (id: string) => screen.getByText('Item ' + id).closest('li')
const enter = () => fireEvent.keyDown(input(), { key: 'Enter' })

function Panel({ cancelled = false, inspect = vi.fn() } = {}) {
  return <HistoryBillScope lines={lines} inspectOrder={inspect}>
    <HistoryBillItems items={lines} cancelled={cancelled}>{line => <span>Item {line.orderLineId}</span>}</HistoryBillItems>
    <HistoryBillLink source="discount" lineId="LINE-10" />
  </HistoryBillScope>
}

it('finds one result per row and follows recorded order without replacing list items', () => {
  render(<Panel />)
  const original = screen.getAllByRole('listitem')
  input().focus()
  search('  ข้าวผัด  ')
  expect(screen.getByRole('status').textContent).toBe('พบ 2 จาก 3 รายการในบิล')
  expect(document.activeElement).toBe(input())
  enter()
  expect(document.activeElement).toBe(row('LINE-1'))
  expect(button(previous).disabled).toBe(true)
  fireEvent.click(button(next))
  expect(document.activeElement).toBe(row('line-1'))
  expect(button(next).disabled).toBe(true)
  fireEvent.click(button(previous))
  expect(document.activeElement).toBe(row('LINE-1'))
  fireEvent.click(button(back))
  expect(document.activeElement).toBe(input())
  expect(input().value).toBe('  ข้าวผัด  ')
  enter()
  expect(document.activeElement).toBe(row('LINE-1'))
  original.forEach((item, index) => expect(screen.getAllByRole('listitem')[index]).toBe(item))
})

it.each([['ไม่เผ็ด  แยกน้ำ', 'LINE-1'], ['ไข่ดาว', 'LINE-1'], ['tEA', 'LINE-10']])('matches recorded text %s', (term, id) => {
  render(<Panel />)
  search(term)
  fireEvent.click(button(first))
  expect(document.activeElement).toBe(row(id))
  expect(screen.queryByText(next)).toBeNull()
})

it.each(['.*', '<script>', 'ORDER-2', 'LINE-10', 'ข้าวผัด ไม่เผ็ด'])('never interprets or joins unrelated fields for %s', term => {
  render(<Panel />)
  search(term)
  expect(screen.getByRole('status').textContent).toBe('ไม่พบรายการที่ตรงกันในบิลนี้')
  expect(button(first).disabled).toBe(true)
  expect(screen.getAllByRole('listitem')).toHaveLength(3)
})

it('uses complete case-sensitive line and batch IDs and resets the old result on a mode change', () => {
  render(<Panel />)
  field('line')
  search('Line-1')
  expect(button(first).disabled).toBe(true)
  search('LINE-1')
  enter()
  expect(document.activeElement).toBe(row('LINE-1'))
  expect(screen.getByRole('status').textContent).toBe('พบ 1 จาก 3 รายการในบิล')
  field('batch')
  expect(screen.queryByText(back)).toBeNull()
  expect(button(first).disabled).toBe(true)
  search('ORDER')
  enter()
  fireEvent.click(button(next))
  expect(document.activeElement).toBe(row('line-1'))
})

it('retains the full cancellation ID and offers no batch search for cancelled evidence', () => {
  const id = 'ก'.repeat(1024)
  const items = [{ ...lines[0], orderLineId: id }]
  render(<HistoryBillItems cancelled items={items}>{item => <span>Item {item.orderLineId}</span>}</HistoryBillItems>)
  expect(screen.queryByText('รหัสชุดออเดอร์เต็ม')).toBeNull()
  field('line')
  search(id.slice(0, 256))
  expect(button(first).disabled).toBe(true)
  search(id)
  enter()
  expect(document.activeElement).toBe(row(id))
})

it('clears locally and ignores composing keys', () => {
  render(<Panel />)
  input().focus()
  search('Tea')
  fireEvent.keyDown(input(), { key: 'Enter', isComposing: true })
  expect(document.activeElement).toBe(input())
  fireEvent.keyDown(input(), { key: 'Escape', isComposing: true })
  expect(input().value).toBe('Tea')
  fireEvent.keyDown(input(), { key: 'Escape' })
  expect(input().value).toBe('')
  search('Tea')
  fireEvent.click(button('ล้างคำค้นในบิล'))
  expect(input().value).toBe('')
  expect(document.activeElement).toBe(input())
  expect(screen.getByRole('status').textContent).toBe('ทั้งหมด 3 รายการ')
})

it('keeps unrelated evidence links usable and preserves their return target', () => {
  const inspect = vi.fn()
  render(<Panel inspect={inspect} />)
  search('ไข่ดาว')
  enter()
  const origin = button('ดูรายการนี้ในบิล')
  fireEvent.click(origin)
  expect(document.activeElement).toBe(row('LINE-10'))
  fireEvent.click(button(first))
  expect(document.activeElement).toBe(row('LINE-1'))
  fireEvent.click(button('กลับไปยังหลักฐานส่วนลด'))
  expect(document.activeElement).toBe(origin)
  expect(input().value).toBe('ไข่ดาว')
  expect(inspect).not.toHaveBeenCalled()
})

it('isolates search state by open bill and discards it when the selected bill changes', () => {
  const view = render(<><Panel key="one" /><Panel cancelled /></>)
  const paid = within(screen.getByRole('search', { name: 'ค้นหารายการในบิลเงินสด' }))
  const cancelled = within(screen.getByRole('search', { name: 'ค้นหารายการในบิลยกเลิก' }))
  fireEvent.change(paid.getByRole('searchbox'), { target: { value: 'Tea' } })
  expect(cancelled.getByRole('status').textContent).toBe('ทั้งหมด 3 รายการ')
  view.rerender(<><Panel key="two" /><Panel cancelled /></>)
  expect(screen.getAllByText('ทั้งหมด 3 รายการ')).toHaveLength(2)
})

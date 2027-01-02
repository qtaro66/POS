import { StrictMode } from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { HistoryBillItems } from './HistoryBillItems.tsx'
import { HistoryBillLink, HistoryBillScope } from './HistoryBillLinks.tsx'
import type { BillSource } from './historyBillContext.ts'

const lines = ['A', 'a', 'A-1'].map(orderLineId => ({ orderLineId, displayName: 'Tea', comment: null }))
const summary = (count: number) => 'หลักฐานที่โหลดแล้วสำหรับรายการนี้ (' + count + ')'
const forward = 'ดูรายการนี้ในบิล'
const row = (id: string) => screen.getByText('Bill row ' + id).closest('li')!
const button = (name: string) => screen.getByRole('button', { name })

function Panel({ ids = ['one'], lineId = 'A', source = 'price', inspect = vi.fn(), cancelled = false }: {
  ids?: string[]
  lineId?: string
  source?: BillSource
  inspect?: () => void
  cancelled?: boolean
}) {
  return <StrictMode><HistoryBillScope lines={lines} inspectOrder={inspect}>
    <HistoryBillItems items={lines} cancelled={cancelled}>{line => <span>Bill row {line.orderLineId}</span>}</HistoryBillItems>
    {ids.map(id => <HistoryBillLink key={id} lineId={lineId} source={source} requestId={id} />)}
  </HistoryBillScope></StrictMode>
}

it.each([
  ['order', 'ออร์เดอร์เดิม'], ['price', 'การเปลี่ยนราคา'], ['discount', 'ส่วนลด'],
  ['transfer', 'การย้าย'], ['cancellation', 'การยกเลิก'],
] as const)('reaches the exact loaded %s evidence without selecting another line or running a search', (source, label) => {
  const inspect = vi.fn()
  render(<Panel ids={['one', 'two']} source={source} inspect={inspect} />)
  expect(row('a').querySelector('details')).toBeNull()
  expect(row('A-1').querySelector('details')).toBeNull()
  fireEvent.click(within(row('A')).getByText(summary(2)))
  const link = button('ไปยัง' + label + ' · คำขอ two')
  const original = screen.getAllByRole('button', { name: forward })[1]
  expect(link.getAttribute('aria-controls')).toBe(original.id)
  fireEvent.click(link)
  expect(document.activeElement).toBe(original)
  fireEvent.click(original)
  expect(document.activeElement).toBe(row('A'))
  expect(inspect).not.toHaveBeenCalled()
})

it('tracks newly loaded and retired evidence without stealing focus or clearing item search', () => {
  const view = render(<Panel cancelled ids={[]} />)
  const input = screen.getByRole('searchbox')
  input.focus()
  fireEvent.change(input, { target: { value: 'No match' } })
  expect(screen.queryByText(/หลักฐานที่โหลดแล้ว/)).toBeNull()
  view.rerender(<Panel cancelled />)
  expect(document.activeElement).toBe(input)
  fireEvent.click(screen.getByText(summary(1)))
  const first = button('ไปยังการเปลี่ยนราคา · คำขอ one')
  first.focus()
  view.rerender(<Panel cancelled ids={['one', 'two']} />)
  expect(document.activeElement).toBe(first)
  expect(screen.getByText(summary(2))).toBeTruthy()
  view.rerender(<Panel cancelled ids={['two']} />)
  expect(first.isConnected).toBe(false)
  fireEvent.click(button('ไปยังการเปลี่ยนราคา · คำขอ two'))
  expect(document.activeElement).toBe(button(forward))
  expect((input as HTMLInputElement).value).toBe('No match')
  view.rerender(<Panel cancelled ids={[]} />)
  expect(screen.queryByText(/หลักฐานที่โหลดแล้ว/)).toBeNull()
})

it('retires a reused source when its line or type changes and never links missing rows', () => {
  const view = render(<Panel />)
  view.rerender(<Panel lineId="a" source="discount" />)
  expect(row('A').querySelector('details')).toBeNull()
  fireEvent.click(within(row('a')).getByText(summary(1)))
  fireEvent.click(button('ไปยังส่วนลด · คำขอ one'))
  expect(document.activeElement).toBe(button(forward))
  view.rerender(<Panel lineId="A-12" />)
  expect(screen.queryByText(/หลักฐานที่โหลดแล้ว/)).toBeNull()
  expect(screen.getByText('ไม่พบรหัสรายการนี้ในรายการสินค้าที่บันทึกในบิล')).toBeTruthy()
})

it('keeps simultaneous paid and cancelled bills separate and resets links on bill replacement', () => {
  const view = render(<><section><Panel key="1" /></section><section><Panel cancelled /></section></>)
  const [first, second] = screen.getAllByText(summary(1))
  fireEvent.click(first)
  const original = within(first.closest('section')!).getByRole('button', { name: forward })
  fireEvent.click(within(first.closest('section')!).getByRole('button', { name: /ไปยังการเปลี่ยนราคา/ }))
  expect(document.activeElement).toBe(original)
  view.rerender(<><section><Panel key="2" ids={[]} /></section><section><Panel cancelled /></section></>)
  expect(original.isConnected).toBe(false)
  expect(screen.getByText(summary(1))).toBe(second)
})

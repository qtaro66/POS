import { fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { CashTransferItem } from '../api/cashTransferContracts.ts'
import { HistoryBillLine, HistoryBillScope } from './HistoryBillLinks.tsx'
import { HistoryTransferRow } from './HistoryTransferLinks.tsx'
import { useOrderLineLink } from './useHistoryNavigation.ts'

const transfer: CashTransferItem = {
  transferRequestId: 'TRANSFER', direction: 'Outgoing', employeeId: 'E', deviceId: 'D',
  sourceSessionId: 'S', destinationSessionId: 'T', sourceTableId: 'A', destinationTableId: 'B',
  sourceVersion: 2, destinationVersion: 2, committedAt: '2026-12-07T01:00:00Z', reason: 'Recorded',
  lines: [{
    sourceOrderLineId: 'SOURCE', destinationOrderLineId: 'DEST', displayName: 'Same name',
    availableQuantity: 3, movedQuantity: 2, remainingQuantity: 1, notifyQuantity: 0,
    fulfillmentType: 'DineIn', comment: null, options: [],
  }],
}
const bill = 'ดูรายการนี้ในบิล'
const order = 'ดูข้อมูลตอนส่งรายการนี้'
const back = 'กลับไปยังหลักฐานการย้าย'
const button = (name: string) => screen.getByRole('button', { name })

function Panel({ item = transfer, ids = ['DEST', 'SOURCE'], inspect, copies = 1 }: {
  item?: CashTransferItem
  ids?: string[]
  inspect?: (id: string, origin: HTMLButtonElement) => void
  copies?: number
}) {
  return <HistoryBillScope lines={ids.map(orderLineId => ({ orderLineId }))} inspectOrder={inspect}>
    <ol>{ids.map(id => <HistoryBillLine key={id} lineId={id}>Same name · {id}</HistoryBillLine>)}</ol>
    <ol>{Array.from({ length: copies }, (_, index) =>
      <HistoryTransferRow key={index} item={{ ...item, transferRequestId: 'MOVE-' + index }}>
        <p>print evidence {index}</p>
      </HistoryTransferRow>)}</ol>
  </HistoryBillScope>
}

it.each(['Incoming', 'Outgoing'] as const)('anchors %s to the selected side even when both IDs are visible', direction => {
  const inspect = vi.fn()
  render(<Panel item={{ ...transfer, direction }} inspect={inspect} />)
  fireEvent.click(screen.getByText('ดูรายการที่ย้าย 1 รายการ'))
  const origin = button(bill)
  fireEvent.click(origin)
  const target = direction === 'Incoming' ? 'DEST' : 'SOURCE'
  expect(document.activeElement?.textContent).toContain('Same name · ' + target)
  expect(inspect).not.toHaveBeenCalled()
  const disclosure = origin.closest('details')!
  disclosure.open = false
  fireEvent.click(button(back))
  expect(disclosure.open).toBe(true)
  expect(document.activeElement).toBe(origin)
  expect(screen.queryByText('รายการในบิลที่ตรงกับการย้าย')).toBeNull()
  if (direction === 'Incoming') expect(screen.queryByText(order)).toBeNull()
  else {
    const trigger = button(order)
    fireEvent.click(trigger)
    expect(inspect).toHaveBeenCalledExactlyOnceWith('SOURCE', trigger)
  }
})

it('preserves a transferred-out line absent from paid items without jumping to a sibling', () => {
  const inspect = vi.fn()
  render(<Panel ids={['DEST', 'SOURCE-2']} inspect={inspect} />)
  fireEvent.click(screen.getByText('ดูรายการที่ย้าย 1 รายการ'))
  expect(screen.queryByText(bill)).toBeNull()
  expect(screen.getByText('ไม่พบรหัสรายการนี้ในรายการสินค้าที่บันทึกในบิล')).toBeTruthy()
  const trigger = button(order)
  fireEvent.click(trigger)
  expect(inspect).toHaveBeenCalledExactlyOnceWith('SOURCE', trigger)
})

it('retains the exact long local ID and blocks truncated order searches', () => {
  const inspect = vi.fn(), id = 'L'.repeat(257)
  render(<Panel ids={[id.slice(0, 256), id]} inspect={inspect}
    item={{ ...transfer, lines: [{ ...transfer.lines[0], sourceOrderLineId: id }] }} />)
  fireEvent.click(screen.getByText('ดูรายการที่ย้าย 1 รายการ'))
  expect(screen.getByText('รหัสรายการนี้ใช้ค้นหาออร์เดอร์เดิมไม่ได้')).toBeTruthy()
  expect(screen.queryByText(order)).toBeNull()
  fireEvent.click(button(bill))
  expect(document.activeElement?.textContent).toContain(id)
  expect(inspect).not.toHaveBeenCalled()
})

it('returns to the selected transfer after appending another move of the same line', () => {
  const view = render(<Panel copies={2} />)
  for (const summary of screen.getAllByText('ดูรายการที่ย้าย 1 รายการ')) fireEvent.click(summary)
  const origin = screen.getAllByRole('button', { name: bill })[1]
  const print = screen.getByText('print evidence 1')
  fireEvent.click(origin)
  view.rerender(<Panel copies={3} />)
  fireEvent.click(button(back))
  expect(document.activeElement).toBe(origin)
  expect(screen.getByText('print evidence 1')).toBe(print)
  expect(screen.queryByText(order)).toBeNull()
})

it('falls back to the bill line after the source disappears without selecting a replacement', () => {
  const view = render(<Panel />)
  fireEvent.click(screen.getByText('ดูรายการที่ย้าย 1 รายการ'))
  fireEvent.click(button(bill))
  const row = document.activeElement
  view.rerender(<Panel copies={0} />)
  fireEvent.click(button(back))
  expect(document.activeElement).toBe(row)
  expect(screen.queryByText(back)).toBeNull()
})

it('isolates concurrent bills sharing IDs and discards the target on bill change', () => {
  const view = render(<><section><Panel key="A" /></section><section><Panel /></section></>)
  const summary = screen.getAllByText('ดูรายการที่ย้าย 1 รายการ')[0]
  fireEvent.click(summary)
  const first = summary.closest('section')!
  fireEvent.click(within(first).getByRole('button', { name: bill }))
  expect(within(first).getByText(back)).toBe(button(back))
  view.rerender(<><section><Panel key="B" /></section><section><Panel /></section></>)
  expect(screen.queryByText(back)).toBeNull()
})

it('restores a collapsed transfer on return from the independent order search', () => {
  function Search() {
    const { focus, inspectLine } = useOrderLineLink()
    return <><Panel inspect={inspectLine} /><button onClick={() => focus?.returnToLine?.()}>Return</button></>
  }
  render(<Search />)
  const summary = screen.getByText('ดูรายการที่ย้าย 1 รายการ')
  fireEvent.click(summary)
  const origin = button(order)
  fireEvent.click(origin)
  fireEvent.click(summary)
  fireEvent.click(button('Return'))
  expect(document.activeElement).toBe(origin)
  expect(origin.closest('details')?.open).toBe(true)
})

it.each(['Incoming', 'Outgoing'] as const)('opens the exact collapsed %s transfer from the local bill side', direction => {
  render(<Panel item={{ ...transfer, direction }} copies={2} />)
  const target = direction === 'Incoming' ? 'DEST' : 'SOURCE'
  const summary = screen.getByText('หลักฐานที่โหลดแล้วสำหรับรายการนี้ (2)')
  expect(summary.closest('li')?.textContent).toContain('Same name · ' + target)
  fireEvent.click(summary)
  fireEvent.click(button('ไปยังการย้าย · คำขอ MOVE-1'))
  const disclosures = screen.getAllByText('ดูรายการที่ย้าย 1 รายการ').map(el => el.closest('details')!)
  expect(disclosures.map(el => el.open)).toEqual([false, true])
  expect(document.activeElement).toBe(within(disclosures[1]).getByRole('button', { name: bill }))
})

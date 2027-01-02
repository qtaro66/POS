import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it } from 'vitest'
import { HistoryOrderSearch } from './HistoryOrderSearch.tsx'

it.each([false, true])('retains full rejected original order criteria and applied results (cancelled %s)', async cancelled => {
  const user = userEvent.setup()
  render(<HistoryOrderSearch cancelled={cancelled} focus={{ orderLineId: 'LINE', revision: 1 }}>
    {(query, revision) => <p>Applied {revision} {query.orderLineId}</p>}
  </HistoryOrderSearch>)
  const fields = screen.getAllByRole('textbox') as HTMLInputElement[]
  const submit = screen.getByRole('button', { name: /^ค้นหา/ })
  for (const field of fields) {
    await user.clear(field)
    await user.click(field)
    await user.paste('X'.repeat(257))
    expect(field.value).toHaveLength(257)
  }
  await user.click(submit)
  expect(screen.getAllByText(/257\/256/)).toHaveLength(3)
  expect(document.activeElement).toBe(fields[0])
  expect(screen.getByText('Applied 0 LINE')).toBeTruthy()
  await user.click(screen.getByRole('button', { name: /^คืนค่าตัวกรอง/ }))
  expect(screen.queryByRole('alert')).toBeNull()
  expect(fields.map(input => input.value)).toEqual(['', 'LINE', ''])
  const limit = 'A'.repeat(256)
  fireEvent.change(fields[1], { target: { value: cancelled ? ' ' + limit + ' ' : limit } })
  await user.click(submit)
  expect(screen.getByText('Applied 1 ' + limit)).toBeTruthy()
})

it('keeps exact cash order whitespace rules and identifies control characters', () => {
  render(<HistoryOrderSearch>{() => null}</HistoryOrderSearch>)
  const [batch, line] = screen.getAllByRole('textbox')
  fireEvent.change(batch, { target: { value: ' padded ' } })
  fireEvent.change(line, { target: { value: 'L\t1' } })
  fireEvent.click(screen.getByRole('button', { name: 'ค้นหางานผลิตเดิม' }))
  expect(document.activeElement).toBe(batch)
  expect(screen.getByText(/ลบช่องว่าง/)).toBeTruthy()
  expect(screen.getByText(/อักขระควบคุม/)).toBeTruthy()
})

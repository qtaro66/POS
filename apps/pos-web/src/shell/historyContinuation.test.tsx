import { expect, it } from 'vitest'
import { appendHistoryRows } from './historyContinuation.ts'

const row = (id: string, attempt: number) => ({ id, attempt })
const previous = { items: [row('one', 1), row('two', 2)], nextCursor: 'B' }
const last = { items: [row('three', 3)], nextCursor: null }
const append = (next: { items: ReadonlyArray<ReturnType<typeof row>>; nextCursor: string | null }, seen = new Set(['A'])) =>
  appendHistoryRows(previous, next, seen, item => item.id, item => item.attempt)

it.each([
  ['self loop', { ...last, nextCursor: 'B' }],
  ['earlier cursor', { ...last, nextCursor: 'A' }],
  ['empty terminal page', { items: [], nextCursor: null }],
  ['empty intermediate page', { items: [], nextCursor: 'C' }],
  ['repeated identity', { items: [row('one', 3)], nextCursor: null }],
  ['repeated attempt number', { items: [row('three', 1)], nextCursor: null }],
  ['duplicate inside continuation', { items: [row('three', 3), row('three', 4)], nextCursor: null }],
] as const)('rejects %s without consuming the pending cursor', (_, next) => {
  const seen = new Set(['A'])
  expect(() => append(next, seen)).toThrow()
  expect([...seen]).toEqual(['A'])
  expect(append(last, seen)).toEqual([...previous.items, ...last.items])
  expect(previous.items).toHaveLength(2)
})

it('rejects an already consumed cursor even when the next rows are new', () => {
  expect(() => append(last, new Set(['B']))).toThrow()
})

it('allows a cursor from a different traversal and a unique secondary identity', () => {
  expect(append({ ...last, nextCursor: 'A' }, new Set())).toHaveLength(3)
})

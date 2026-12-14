import { expect, it } from 'vitest'
import { appendRecordedNoticeRows } from './recordedNoticePagination.ts'
const row = (n: number) => ({ command: 'COMMAND-' + n, job: 'JOB-' + n })
const ids = (r: ReturnType<typeof row>) => [r.command, r.job]
const page = (items: ReturnType<typeof row>[], totalCount = 4, nextCursor: string | null = null) => ({ items, totalCount, nextCursor })
it('appends a fixed-high-water ledger through a middle and complete final page without mutating evidence or cursors', () => {
 const first = page([row(1)], 4, 'NEXT'), middle = page([row(2), row(3)], 4, 'LAST'), seen = new Set<string>()
 const items = appendRecordedNoticeRows(first, middle, 'NEXT', seen, ids); expect(items).toEqual([row(1), row(2), row(3)]); expect(Object.isFrozen(items)).toBe(true); expect(first.items).toHaveLength(1); expect(seen.size).toBe(0)
 seen.add('NEXT'); expect(appendRecordedNoticeRows({ ...middle, items }, page([row(4)]), 'LAST', seen, ids)).toEqual([row(1), row(2), row(3), row(4)])
})
it.each(['truncated', 'overrun', 'spuriousMore', 'changedHighWater', 'duplicateCommand', 'duplicateJob', 'duplicateInsidePage', 'empty', 'repeatCursor', 'cycle', 'foreignCursor', 'consumedCursor'] as const)('rejects %s without changing previously proved rows', fault => {
 const first = page([row(1), row(2)], 4, 'NEXT'), next = page([row(3), row(4)]), seen = new Set<string>(); let cursor = 'NEXT'
 if (fault === 'truncated') next.items.pop(); if (fault === 'overrun') next.items.push(row(5)); if (fault === 'spuriousMore') next.nextCursor = 'AFTER'
 if (fault === 'changedHighWater') next.totalCount = 5; if (fault === 'duplicateCommand') next.items[0].command = first.items[0].command; if (fault === 'duplicateJob') next.items[0].job = first.items[0].job
 if (fault === 'duplicateInsidePage') next.items[1] = next.items[0]; if (fault === 'empty') next.items = []; if (fault === 'repeatCursor') next.nextCursor = cursor
 if (fault === 'cycle') { next.items.pop(); next.nextCursor = 'OLD'; seen.add('OLD') }; if (fault === 'foreignCursor') cursor = 'OTHER'; if (fault === 'consumedCursor') seen.add(cursor)
 expect(() => appendRecordedNoticeRows(first, next, cursor, seen, ids)).toThrow(); expect(first.items).toEqual([row(1), row(2)])
})

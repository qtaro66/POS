interface Page<T> { readonly items: readonly T[]; readonly totalCount: number; readonly nextCursor: string | null }
/** Append only a complete continuation of the same already parsed, fixed-high-water ledger. */
export function appendRecordedNoticeRows<T>(current: Page<T>, next: Page<T>, cursor: string, seen: ReadonlySet<string>, identities: (item: T) => readonly string[]): readonly T[] {
  function valid(value: unknown): asserts value { if (!value) throw new Error('Invalid recorded notice continuation.') }
  const total = current.totalCount, size = current.items.length + next.items.length
  valid(Number.isSafeInteger(total) && total > 0 && total <= 2147483647 && next.totalCount === total && current.items.length > 0 && next.items.length > 0 && size <= total)
  valid(typeof cursor === 'string' && /^[A-Za-z0-9_-]{1,4096}$/.test(cursor) && current.nextCursor === cursor && !seen.has(cursor))
  valid(next.nextCursor === null ? size === total : typeof next.nextCursor === 'string' && /^[A-Za-z0-9_-]{1,4096}$/.test(next.nextCursor) && next.nextCursor !== cursor && !seen.has(next.nextCursor) && size < total)
  const rows = [...current.items, ...next.items], columns: Set<string>[] = []
  for (const row of rows) {
    const keys = identities(row); valid(keys.length > 0 && (columns.length === 0 || keys.length === columns.length))
    keys.forEach((key, i) => { valid(typeof key === 'string' && key.trim().length > 0); const ids = columns[i] ??= new Set<string>(); valid(!ids.has(key)); ids.add(key) })
  }
  return Object.freeze(rows)
}

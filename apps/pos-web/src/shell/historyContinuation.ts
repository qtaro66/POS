type HistoryRows<T> = { items: readonly T[]; nextCursor: string | null }
type Identity<T> = (row: T) => string | number

// The caller records the consumed cursor only after the entire continuation is accepted.
export function appendHistoryRows<T>(
  page: HistoryRows<T>, next: HistoryRows<T>, consumed: ReadonlySet<string>,
  identity: Identity<T>, secondary?: Identity<T>,
): T[] {
  const cursor = page.nextCursor
  if (!cursor || consumed.has(cursor) || next.items.length === 0 ||
    (next.nextCursor !== null && (next.nextCursor === cursor || consumed.has(next.nextCursor)))) {
    throw new Error('Invalid history continuation.')
  }
  const rows = [...page.items, ...next.items]
  for (const key of [identity, secondary]) {
    if (key && new Set(rows.map(key)).size !== rows.length) throw new Error('Repeated history row.')
  }
  return rows
}

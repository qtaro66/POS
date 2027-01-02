import { useLayoutEffect, useRef, type RefObject } from 'react'

type Props = {
  list: RefObject<HTMLOListElement | HTMLUListElement | null>
  unit?: 'บิล' | 'ออร์เดอร์'
  count: number
  hasMore: boolean
  loading: boolean
  blocked?: boolean
  error?: string
  label: string
  onMore: () => Promise<void>
}

export function HistoryPaging({ list, unit = 'บิล', count, hasMore, loading, blocked, error, label, onMore }: Props) {
  const status = useRef<HTMLParagraphElement>(null)
  const more = useRef<HTMLButtonElement>(null)
  const alert = useRef<HTMLParagraphElement>(null)
  const start = useRef<number | null>(null)

  useLayoutEffect(() => {
    if (loading || start.current === null) return
    const index = start.current
    start.current = null
    // A cashier may have moved to a filter, another row or the detail while waiting.
    if (document.activeElement !== status.current) return
    if (count > index) {
      list.current?.children[index]?.querySelector('button')?.focus()
    } else if (blocked) {
      alert.current?.focus()
    } else {
      more.current?.focus()
    }
  }, [count, loading, blocked, list])

  if (!count) return null
  return <div className="history-paging">
    <p ref={status} tabIndex={-1} aria-live="polite" aria-atomic="true">
      โหลดแล้ว {count} {unit} · {loading ? 'กำลังโหลดเพิ่ม' : blocked ? 'ต้องอ่านประวัติใหม่' : hasMore ? 'ยังมีหน้าถัดไป' : 'สิ้นสุดรายการ'}
    </p>
    {error && <p ref={alert} role="alert" tabIndex={-1}>{error}</p>}
    {hasMore && <button ref={more} type="button" disabled={loading || blocked} onClick={event => {
      // Keep a stable focus target while the button is disabled or disappears.
      if (document.activeElement === event.currentTarget) {
        start.current = count
        status.current?.focus({ preventScroll: true })
      }
      void onMore()
    }}>{label}</button>}
  </div>
}

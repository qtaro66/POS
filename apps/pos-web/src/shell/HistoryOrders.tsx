import { useRef, type ReactNode } from 'react'
import { HistoryBillNavigation } from './HistoryBillNavigation.tsx'
import { HistoryPaging } from './HistoryPaging.tsx'
import { useHistoryNavigation } from './useHistoryNavigation.ts'

type Order = {
  snapshotId: string
  productionStationId: string
  orderBatchId: string
  lineCount: number
}

type Props<T extends Order> = {
  cancelled?: boolean
  items: readonly T[]
  selected: T | null
  onSelect: (item: T) => void
  onClose: () => void
  hasMore: boolean
  loading: boolean
  error?: string
  onMore: () => Promise<void>
  children: (item: T, focusHeading: () => void) => ReactNode
}

// Each original-order list owns its navigation independently of the enclosing bill.
export function HistoryOrders<T extends Order>({
  cancelled, items, selected, onSelect, onClose, hasMore, loading, error, onMore, children,
}: Props<T>) {
  const list = useRef<HTMLUListElement>(null)
  const { origin, heading, open, focusHeading, moveToBill: moveToOrder, returnToRow } = useHistoryNavigation()
  const moreLabel = cancelled ? 'อ่านออร์เดอร์เพิ่มเติม' : loading ? 'กำลังอ่านงานผลิตเดิมเพิ่มเติม' : 'อ่านงานผลิตเดิมเพิ่มเติม'
  return <>
    <ul ref={list} className={cancelled ? 'cancelled-bill-orders-list' : 'cash-history-orders-list'}>
      {items.map(item => <li key={item.snapshotId}>
        <button ref={item === selected ? origin : undefined} type="button" aria-pressed={item === selected}
          onClick={event => { open(event.currentTarget); onSelect(item) }}>
          {cancelled ? 'ดูออร์เดอร์เดิม' : 'ดูงานผลิตเดิม'} {item.productionStationId} · {item.orderBatchId}
          {!cancelled && ' · ' + item.lineCount + ' รายการ'}
        </button>
      </li>)}
    </ul>
    <HistoryPaging list={list} unit="ออร์เดอร์" count={items.length} hasMore={hasMore}
      loading={loading} blocked={cancelled && !!error} error={error} label={moreLabel} onMore={onMore} />
    {selected && items.includes(selected) && <section key={selected.snapshotId} className="history-order-detail"
      aria-label={cancelled ? 'รายละเอียดออร์เดอร์บิลยกเลิก' : 'รายละเอียดงานผลิตเดิม'}>
      <header>
        <h5 ref={heading} tabIndex={-1}>{cancelled ? 'ข้อมูลออร์เดอร์ตอนส่ง' : 'ข้อมูลรายการตอนส่ง'}</h5>
        <button type="button" onClick={() => { onClose(); returnToRow() }}>ปิดรายละเอียดออร์เดอร์</button>
      </header>
      <HistoryBillNavigation unit="ออร์เดอร์" items={items} selected={selected}
        onSelect={item => { moveToOrder(); onSelect(item) }} />
      {children(selected, focusHeading)}
    </section>}
  </>
}

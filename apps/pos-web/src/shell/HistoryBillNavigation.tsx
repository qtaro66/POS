// Use the Branch order already displayed. Only the list can request another page.
export function HistoryBillNavigation<T extends object>({ items, selected, onSelect, unit = 'บิล' }: {
  unit?: 'บิล' | 'ออร์เดอร์'
  items: readonly T[]
  selected: T
  onSelect: (item: T) => void
}) {
  if (items.length < 2) return null
  const index = items.indexOf(selected)
  if (index < 0) return null
  const previous = items[index - 1], next = items[index + 1]
  return <div className="history-bill-navigation" role="group" aria-label={'เลือก' + unit + 'จากรายการที่โหลดแล้ว'}>
    <button type="button" disabled={!previous} onClick={() => onSelect(previous)}>{unit}ก่อนหน้า</button>
    <span>{unit}ที่ {index + 1} จาก {items.length} ที่โหลดแล้ว</span>
    <button type="button" disabled={!next} onClick={() => onSelect(next)}>{unit}ถัดไป</button>
  </div>
}

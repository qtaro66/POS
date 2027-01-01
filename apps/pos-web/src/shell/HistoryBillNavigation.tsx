// Use the Branch order already displayed. Only the list can request another page.
export function HistoryBillNavigation<T extends object>({ items, selected, onSelect }: {
  items: readonly T[]
  selected: T
  onSelect: (item: T) => void
}) {
  if (items.length < 2) return null
  const index = items.indexOf(selected)
  if (index < 0) return null
  const previous = items[index - 1], next = items[index + 1]
  return <div className="history-bill-navigation" role="group" aria-label="เลือกบิลจากรายการที่โหลดแล้ว">
    <button type="button" disabled={!previous} onClick={() => onSelect(previous)}>บิลก่อนหน้า</button>
    <span>บิลที่ {index + 1} จาก {items.length} ที่โหลดแล้ว</span>
    <button type="button" disabled={!next} onClick={() => onSelect(next)}>บิลถัดไป</button>
  </div>
}

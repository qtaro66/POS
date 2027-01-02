import { HistoryBillLink } from './HistoryBillLinks.tsx'
import { useId, useRef, useState } from 'react'
import type { CashHistoryProductionLine } from '../api/cashHistoryProductionContracts.ts'

type Props = {
  lines: readonly CashHistoryProductionLine[]
  appliedLineId?: string
}

// The order reader has already verified the snapshot and its ordered line IDs.
// Restrict only this view. Print evidence still receives the entire snapshot.
export function HistoryOrderLines({ lines, appliedLineId }: Props) {
  const listId = useId()
  const match = useRef<HTMLLIElement>(null)
  const shortcut = useRef<HTMLButtonElement>(null)
  const [onlyMatch, setOnlyMatch] = useState(false)
  const position = lines.findIndex(line => line.orderLineId === appliedLineId)
  const filtered = position >= 0 && onlyMatch

  function jump(target: HTMLElement | null) {
    target?.focus({ preventScroll: true })
    target?.scrollIntoView?.({ block: 'center', inline: 'nearest' })
  }

  return <>
    {position >= 0 && <div className="history-line-controls" role="group" aria-label="รายการที่ค้นหาในออร์เดอร์">
      <span>ตรงกับรายการที่ {position + 1} จาก {lines.length} ในออร์เดอร์</span>
      <button type="button" ref={shortcut} aria-controls={listId + '-match'}
        onClick={() => jump(match.current)}>ไปยังรายการที่ค้นหา</button>
      {lines.length > 1 && <button type="button" aria-controls={listId} aria-pressed={filtered}
        onClick={() => setOnlyMatch(value => !value)}>แสดงเฉพาะรายการที่ค้นหา</button>}
    </div>}
    {filtered && <p role="status">ซ่อนรายการอื่นในออร์เดอร์นี้แล้ว ขอบเขตข้อมูลการพิมพ์ยังคงเดิม</p>}
    <ol id={listId} className="history-order-lines" aria-label="รายการสินค้าในออร์เดอร์เดิม">
      {lines.map((line, index) => {
        const matched = index === position
        if (filtered && !matched) return null
        return <li key={line.orderLineId} value={index + 1}
          ref={matched ? match : undefined} id={matched ? listId + '-match' : undefined}
          className={matched ? 'history-line-match' : undefined} tabIndex={matched ? -1 : undefined}>
          {matched && <strong>ตรงกับรหัสรายการที่ค้นหา</strong>}
          <h6 className="cash-history-recorded-text">{line.displayName}</h6>
          <p>รหัสรายการ {line.orderLineId} · ลำดับเดิม {line.lineSequence}</p>
          <p>จำนวนตอนส่ง {line.quantity} · {line.fulfillmentType === 'DineIn' ? 'ทานที่ร้าน' : 'กลับบ้าน'}</p>
          {line.options.length > 0 && <ul>{line.options.map((option, i) =>
            <li key={i} className="cash-history-recorded-text">{option.displayName} ×{option.quantityPerItem} ต่อหน่วย</li>)}</ul>}
          {line.comment !== null && <p className="cash-history-recorded-text">หมายเหตุเดิม: {line.comment}</p>}
          <div className="history-line-controls"><HistoryBillLink lineId={line.orderLineId} source="order" /></div>
          {matched && <button type="button" onClick={() => jump(shortcut.current)}>กลับไปยังตัวเลือกรายการ</button>}
        </li>
      })}
    </ol>
  </>
}

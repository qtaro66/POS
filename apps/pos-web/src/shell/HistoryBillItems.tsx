import { useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { HistoryBillLine } from './HistoryBillLinks.tsx'

type RecordedItem = {
  orderLineId: string
  displayName: string
  comment: string | null
  orderBatchId?: string
  options?: readonly { displayName: string }[]
}
type Field = 'text' | 'line' | 'batch'

const normalizeText = (value: string) => value.trim().replace(/\s+/gu, ' ').toLowerCase()

function matches(item: RecordedItem, field: Field, term: string) {
  if (field === 'line') return item.orderLineId === term
  if (field === 'batch') return item.orderBatchId === term
  const includes = (text: string) => normalizeText(text).includes(term)
  return includes(item.displayName) || (item.comment && includes(item.comment)) ||
    item.options?.some(option => includes(option.displayName))
}

// Keep the complete list mounted so a link from other evidence can still
// reach any recorded row, including a row outside the current matches.
export function HistoryBillItems<T extends RecordedItem>({ items, cancelled, children }: {
  items: readonly T[]
  cancelled?: boolean
  children: (item: T) => ReactNode
}) {
  const [field, setField] = useState<Field>('text')
  const [query, setQuery] = useState('')
  const [jump, setJump] = useState<{ lineId: string }>()
  const input = useRef<HTMLInputElement>(null)
  const status = useId()
  const term = field === 'text' ? normalizeText(query) : query.trim()
  const hits = useMemo(() => term ? items.filter(item => matches(item, field, term)) : [], [items, field, term])
  const positions = new Map(hits.map((item, index) => [item.orderLineId, index]))
  const List = cancelled ? 'ul' : 'ol'
  const label = cancelled ? 'ค้นหารายการในบิลยกเลิก' : 'ค้นหารายการในบิลเงินสด'

  function move(index: number) {
    const item = hits[index]
    if (item) setJump({ lineId: item.orderLineId })
  }

  function change(value: string) {
    setQuery(value)
    setJump(undefined)
  }

  function clear() {
    change('')
    input.current?.focus()
  }

  return <>
    <div role="search" aria-label={label} className="cash-history-filters history-item-finder">
      <label>ค้นจาก<select value={field} onChange={event => {
        setField(event.target.value as Field)
        setJump(undefined)
      }}>
        <option value="text">{cancelled ? 'ชื่อหรือหมายเหตุ' : 'ชื่อ ตัวเลือก หรือหมายเหตุ'}</option>
        <option value="line">รหัสรายการเต็ม</option>
        {!cancelled && <option value="batch">รหัสชุดออเดอร์เต็ม</option>}
      </select></label>
      <label>{label}<input type="search" ref={input} autoComplete="off" value={query} aria-describedby={status}
        onChange={event => change(event.target.value)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Enter') {
            event.preventDefault()
            move(0)
          } else if (event.key === 'Escape' && query) {
            event.preventDefault()
            event.stopPropagation()
            clear()
          }
        }} /></label>
      <button type="button" disabled={!hits.length} onClick={() => move(0)}>ไปยังผลแรกในบิล</button>
      <button type="button" disabled={!query} onClick={clear}>ล้างคำค้นในบิล</button>
      <span id={status} role="status">{!term ? `ทั้งหมด ${items.length} รายการ` : hits.length
        ? `พบ ${hits.length} จาก ${items.length} รายการในบิล` : 'ไม่พบรายการที่ตรงกันในบิลนี้'}</span>
    </div>
    <List>{items.map(item => {
      const index = positions.get(item.orderLineId)
      const selected = index !== undefined && jump?.lineId === item.orderLineId
      return <HistoryBillLine key={item.orderLineId} lineId={item.orderLineId} findTarget={selected ? jump : undefined}>
        {index !== undefined && <div className="history-line-controls history-item-hit">
          <strong>ผลในบิลที่ {index + 1} จาก {hits.length}</strong>
          {selected && <>
            {hits.length > 1 && <>
              <button type="button" disabled={index === 0} onClick={() => move(index - 1)}>ผลก่อนหน้าในบิล</button>
              <button type="button" disabled={index + 1 === hits.length} onClick={() => move(index + 1)}>ผลถัดไปในบิล</button>
            </>}
            <button type="button" onClick={() => input.current?.focus()}>กลับไปช่องค้นหาในบิล</button>
          </>}
        </div>}
        {children(item)}
      </HistoryBillLine>
    })}</List>
  </>
}

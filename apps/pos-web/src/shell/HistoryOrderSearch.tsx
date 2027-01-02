import { HistoryFilterInput } from './HistoryFilterInput.tsx'
import { useHistoryFilterErrors } from './useHistoryFilterErrors.ts'
import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import { validateCashHistoryProductionQuery, type CashHistoryProductionQuery } from '../api/cashHistoryProductionContracts.ts'
import type { OrderLineFocus } from './useHistoryNavigation.ts'

type Props = {
  cancelled?: boolean
  focus?: OrderLineFocus
  children: (query: CashHistoryProductionQuery, revision: number) => ReactNode
}

const fields = ['orderBatchId', 'orderLineId', 'productionStationId'] as const
const labels = {
  cash: ['ชุดออเดอร์ตอนส่ง', 'รหัสรายการตอนส่ง', 'สถานีผลิตเดิม'],
  cancelled: ['ชุดออร์เดอร์เดิมของบิลยกเลิก', 'รหัสรายการเดิมของบิลยกเลิก', 'สถานีผลิตเดิมของบิลยกเลิก'],
}

// The parent keys the search by the bill and explicit line selection. Editing or
// restoring filters must not replace the query object used by outstanding reads.
export function HistoryOrderSearch({ cancelled, focus, children }: Props) {
  const defaults = cancelled ? {} : { limit: 20 }
  const [query, setQuery] = useState<CashHistoryProductionQuery>(() =>
    focus ? { ...defaults, orderLineId: focus.orderLineId } : defaults)
  const [draft, setDraft] = useState(query)
  const [revision, setRevision] = useState(0)
  const { form, invalid, reject, clearErrors } = useHistoryFilterErrors()
  const first = useRef<HTMLInputElement>(null)
  const dirty = fields.some(key => (draft[key] ?? '') !== (query[key] ?? ''))
  const name = cancelled ? 'ออร์เดอร์บิลยกเลิก' : 'งานผลิต'

  function search(next: CashHistoryProductionQuery) {
    clearErrors()
    setDraft(next)
    setQuery(next)
    setRevision(n => n + 1)
  }

  function apply(event: FormEvent) {
    event.preventDefault()
    const next: CashHistoryProductionQuery = { ...defaults }
    for (const field of fields) {
      // Preserve the existing cancellation form's trimming and exact cash identifiers.
      const value = cancelled ? draft[field]?.trim() : draft[field]
      if (value) next[field] = value
    }
    try { validateCashHistoryProductionQuery(next) }
    catch { reject(); return }
    search(next)
  }

  return <>
    <form ref={form} className="cash-history-filters" onSubmit={apply}>
      {fields.map((field, index) => <HistoryFilterInput key={field}
        label={labels[cancelled ? 'cancelled' : 'cash'][index]} kind={cancelled ? 'identifier' : 'exactOrder'}
        ref={index === 0 ? first : undefined} value={draft[field] ?? ''} invalid={invalid}
        onChange={value => { clearErrors(); setDraft({ ...draft, [field]: value }) }} />)}
      <button type="submit">{cancelled ? 'ค้นหาออร์เดอร์บิลยกเลิก' : 'ค้นหางานผลิตเดิม'}</button>
      <button type="button" onClick={() => search(defaults)}>ล้างตัวกรอง{name}</button>
      <button type="button" onClick={() => setRevision(n => n + 1)}>{cancelled ? 'อ่านออร์เดอร์เดิมใหม่' : 'อ่านงานผลิตเดิมใหม่'}</button>
      {dirty && <button type="button" onClick={() => {
        clearErrors()
        setDraft(query)
        first.current?.focus()
      }}>คืนค่าตัวกรอง{name}ที่ใช้ค้นหา</button>}
      {focus?.returnToLine && query.orderLineId === focus.orderLineId &&
        <button type="button" onClick={() => { if (!focus.returnToLine?.()) first.current?.focus() }}>กลับไปยังรายการต้นทาง</button>}
    </form>
    {invalid ? <p role="alert">ตรวจรหัสชุดออร์เดอร์ รายการ และสถานีผลิต ผลลัพธ์ยังเป็นเงื่อนไขเดิม</p>
      : dirty && <p role="status">ตัวกรอง{cancelled ? 'ออร์เดอร์' : 'งานผลิต'}ยังไม่ถูกใช้ ผลลัพธ์ยังเป็นเงื่อนไขเดิม</p>}
    <p>เงื่อนไข{cancelled ? 'ออร์เดอร์' : 'งานผลิต'}ที่ใช้: ชุด {query.orderBatchId ?? 'ทั้งหมด'} · รายการ {query.orderLineId ?? 'ทั้งหมด'} · สถานี {query.productionStationId ?? 'ทั้งหมด'}</p>
    {children(query, revision)}
  </>
}

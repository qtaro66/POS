import { useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { billSources, HistoryBillContext, type BillSource, type BillTarget } from './historyBillContext.ts'
import { restoreHistoryOrigin, type InspectOrderLine } from './useHistoryNavigation.ts'

// One scope per open detail. An unavailable snapshot is distinct from a
// recorded empty bill. Neither permits a lookup in a different bill.
export function HistoryBillScope({ lines, inspectOrder, children }: {
  lines?: readonly { orderLineId: string }[]
  inspectOrder?: InspectOrderLine
  children: ReactNode
}) {
  const captured = useMemo(() => lines && new Set(lines.map(line => line.orderLineId)), [lines])
  const [target, select] = useState<BillTarget>()
  return <HistoryBillContext.Provider value={{ captured, target, select, inspectOrder }}>
    {children}
  </HistoryBillContext.Provider>
}

export function HistoryBillLink({ lineId, source }: { lineId: string; source: BillSource }) {
  const links = useContext(HistoryBillContext)
  if (!links?.captured) return null
  if (!links.captured.has(lineId)) return <p>ไม่พบรหัสรายการนี้ในรายการสินค้าที่บันทึกในบิล</p>
  return <button type="button" onClick={event => links.select({ lineId, source, origin: event.currentTarget })}>
    ดูรายการนี้ในบิล
  </button>
}

export function HistoryBillLine({ lineId, findTarget, children }: {
  lineId: string
  findTarget?: { lineId: string }
  children: ReactNode
}) {
  const links = useContext(HistoryBillContext)
  const target = links?.target?.lineId === lineId ? links.target : undefined
  const row = useRef<HTMLLIElement>(null)
  useLayoutEffect(() => { if (target) row.current?.focus() }, [target])
  useLayoutEffect(() => { if (findTarget) row.current?.focus() }, [findTarget])

  return <li ref={row} tabIndex={-1} className={target || findTarget ? 'history-line-match' : undefined}>
    {target && <>
      <strong>รายการในบิลที่ตรงกับ{billSources[target.source][0]}</strong>
      <button type="button" onClick={() => {
        if (!restoreHistoryOrigin(target.origin)) row.current?.focus()
        links?.select()
      }}>กลับไปยัง{billSources[target.source][1]}</button>
    </>}
    {children}
  </li>
}

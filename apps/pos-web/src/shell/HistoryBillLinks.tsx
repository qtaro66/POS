import { useCallback, useContext, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { billSources, createLineEvidence, HistoryBillContext, type LineEvidence, type BillSource, type BillTarget } from './historyBillContext.ts'
import { restoreHistoryOrigin, type InspectOrderLine } from './useHistoryNavigation.ts'

// One scope per open detail. An unavailable snapshot is distinct from a
// recorded empty bill. Neither permits a lookup in a different bill.
export function HistoryBillScope({ lines, inspectOrder, children }: {
  lines?: readonly { orderLineId: string }[]
  inspectOrder?: InspectOrderLine
  children: ReactNode
}) {
  const captured = useMemo(() => lines && new Map(lines.map(line => [line.orderLineId, createLineEvidence()])), [lines])
  const [target, select] = useState<BillTarget>()
  return <HistoryBillContext.Provider value={{ captured, target, select, inspectOrder }}>
    {children}
  </HistoryBillContext.Provider>
}

export function HistoryBillLink({ lineId, source, requestId }: { lineId: string; source: BillSource; requestId?: string }) {
  const links = useContext(HistoryBillContext)
  const id = useId()
  const evidence = links?.captured?.get(lineId)
  const register = useCallback((button: HTMLButtonElement | null) => {
    if (button && evidence) return evidence.register({ id, button, source, requestId })
  }, [id, evidence, source, requestId])
  if (!links?.captured) return null
  if (!evidence) return <p>ไม่พบรหัสรายการนี้ในรายการสินค้าที่บันทึกในบิล</p>
  return <button id={id} ref={register} type="button" onClick={event => links.select({ lineId, source, origin: event.currentTarget })}>
    ดูรายการนี้ในบิล
  </button>
}

function EvidenceLinks({ evidence }: { evidence: LineEvidence }) {
  const entries = useSyncExternalStore(evidence.subscribe, evidence.read)
  if (!entries.length) return null
  return <details className="history-line-evidence">
    <summary>หลักฐานที่โหลดแล้วสำหรับรายการนี้ ({entries.length})</summary>
    <div className="history-line-controls">
      {entries.map(({ id, button, source, requestId }) =>
        <button key={id} type="button" aria-controls={id} onClick={() => restoreHistoryOrigin(button)}>
          ไปยัง{billSources[source][0]}{requestId && ' · คำขอ ' + requestId}
        </button>)}
    </div>
  </details>
}

export function HistoryBillLine({ lineId, findTarget, children }: {
  lineId: string
  findTarget?: { lineId: string }
  children: ReactNode
}) {
  const links = useContext(HistoryBillContext)
  const evidence = links?.captured?.get(lineId)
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
    {evidence && <EvidenceLinks evidence={evidence} />}
  </li>
}

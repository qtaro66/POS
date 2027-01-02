import { createContext, useContext, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'
import { isCashHistoryId } from '../api/cashHistoryContracts.ts'
import type { CashTransferItem } from '../api/cashTransferContracts.ts'
import type { CancelledTransferItem } from '../api/cancelledBillTransferContracts.ts'
import { useOrderLineLink, type InspectOrderLine } from './useHistoryNavigation.ts'

type Links = {
  captured: ReadonlySet<string>
  bill: ReturnType<typeof useOrderLineLink>
  inspectOrder?: InspectOrderLine
}

const TransferLinks = createContext<Links | null>(null)

// One provider per open detail. Local jumps never replace the original-order search.
export function HistoryTransferScope({ lines, inspectOrder, children }: {
  lines?: readonly { orderLineId: string }[]
  inspectOrder?: InspectOrderLine
  children: ReactNode
}) {
  const captured = useMemo(() => new Set(lines?.map(line => line.orderLineId)), [lines])
  const bill = useOrderLineLink()
  return <TransferLinks.Provider value={{ captured, bill, inspectOrder }}>{children}</TransferLinks.Provider>
}

export function HistoryBillLine({ lineId, children }: { lineId: string; children: ReactNode }) {
  const bill = useContext(TransferLinks)?.bill
  const target = bill?.focus?.orderLineId === lineId ? bill.focus : undefined
  const row = useRef<HTMLLIElement>(null)
  useLayoutEffect(() => { if (target) row.current?.focus() }, [target])

  return <li ref={row} tabIndex={-1} className={target ? 'history-line-match' : undefined}>
    {target && <>
      <strong>รายการในบิลที่ตรงกับการย้าย</strong>
      <button type="button" onClick={() => {
        if (!target.returnToLine?.()) row.current?.focus()
        bill?.clearLine()
      }}>กลับไปยังหลักฐานการย้าย</button>
    </>}
    {children}
  </li>
}

export function HistoryTransferRow({ item, children }: {
  item: CashTransferItem | CancelledTransferItem
  children?: ReactNode
}) {
  const links = useContext(TransferLinks)
  const outgoing = item.direction === 'Outgoing'
  // Production snapshots stay with the submitting session. Never search the
  // receiving bill by the other session's ID or treat a destination as a submission.
  const inspect = outgoing ? links?.inspectOrder : undefined

  return <li>
    <p>{outgoing ? 'ย้ายออก' : 'ย้ายเข้า'} · โต๊ะเดิม {item.sourceTableId} → {item.destinationTableId} · {item.committedAt}</p>
    <p>รอบต้นทาง {item.sourceSessionId} · รอบปลายทาง {item.destinationSessionId}</p>
    <p>ผู้ทำรายการ {item.employeeId} · เครื่อง {item.deviceId} · คำขอย้าย {item.transferRequestId}</p>
    <p className="cash-history-recorded-text">เหตุผลเดิม: {item.reason}</p>
    <details>
      <summary>ดูรายการที่ย้าย {item.lines.length} รายการ</summary>
      <ul>{item.lines.map(line => {
        const localId = outgoing ? line.sourceOrderLineId : line.destinationOrderLineId
        return <li key={line.sourceOrderLineId}>
          <strong className="cash-history-recorded-text">{line.displayName}</strong>
          <p>จำนวนก่อนย้าย {line.availableQuantity} · ย้าย {line.movedQuantity} · เหลือต้นทาง {line.remainingQuantity} · แจ้งครัว {line.notifyQuantity}</p>
          <p>รหัสต้นทาง {line.sourceOrderLineId} → {line.destinationOrderLineId} · {line.fulfillmentType === 'DineIn' ? 'ทานที่ร้าน' : 'กลับบ้าน'}</p>
          {line.comment !== null && <p className="cash-history-recorded-text">หมายเหตุเดิม: {line.comment}</p>}
          {line.options.map((option, index) => <p key={index} className="cash-history-recorded-text">{option.displayName} ×{option.quantityPerItem} ต่อหน่วย</p>)}
          {links && <div className="history-line-controls">
            {links.captured.has(localId)
              ? <button type="button" onClick={event => links.bill.inspectLine(localId, event.currentTarget)}>ดูรายการนี้ในบิล</button>
              : <p>ไม่พบรหัสรายการนี้ในรายการสินค้าที่บันทึกในบิล</p>}
            {inspect && (isCashHistoryId(localId)
              ? <button type="button" onClick={event => inspect(localId, event.currentTarget)}>ดูข้อมูลตอนส่งรายการนี้</button>
              : <p>รหัสรายการนี้ใช้ค้นหาออร์เดอร์เดิมไม่ได้</p>)}
          </div>}
        </li>
      })}</ul>
    </details>
    {children}
  </li>
}

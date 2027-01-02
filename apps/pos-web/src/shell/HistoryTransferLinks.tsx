import { useContext, type ReactNode } from 'react'
import { isCashHistoryId } from '../api/cashHistoryContracts.ts'
import type { CashTransferItem } from '../api/cashTransferContracts.ts'
import type { CancelledTransferItem } from '../api/cancelledBillTransferContracts.ts'
import { HistoryBillContext } from './historyBillContext.ts'
import { HistoryBillLink } from './HistoryBillLinks.tsx'

export function HistoryTransferRow({ item, children }: {
  item: CashTransferItem | CancelledTransferItem
  children?: ReactNode
}) {
  const links = useContext(HistoryBillContext)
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
            <HistoryBillLink requestId={item.transferRequestId} lineId={localId} source="transfer" />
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

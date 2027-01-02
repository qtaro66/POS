import { HistoryBillLink } from './HistoryBillLinks.tsx'
import type { CashPriceHistoryItem } from '../api/cashPriceHistoryContracts.ts'
import type { CancelledAdjustmentItem } from '../api/cancelledBillAdjustmentContracts.ts'
import { isCashHistoryId } from '../api/cashHistoryContracts.ts'
import type { DiscountState } from '../api/discountContracts.ts'
import type { InspectOrderLine } from './useHistoryNavigation.ts'

const amount = (v: number) => v.toLocaleString('th-TH', { maximumFractionDigits: 20 })

function State({ label, value }: { label: string; value: DiscountState }) {
  const kind = value.kind === 'Percentage' ? 'เปอร์เซ็นต์ ' : 'จำนวนเงิน '
  return <p>{label}: {value.kind === null ? 'ไม่มีส่วนลด' : kind + amount(value.requestedValue!)} · ฐานที่บันทึก {amount(value.eligibleBase)} · ขอ {amount(value.requestedAmount)} · ใช้จริง {amount(value.appliedAmount)}</p>
}

export function HistoryAdjustmentRow({ item, onInspectOrderLine }: {
  item: CashPriceHistoryItem | CancelledAdjustmentItem
  onInspectOrderLine?: InspectOrderLine
}) {
  const { discount, price } = item
  const draft = 'draftPrice' in item ? item.draftPrice : null
  // A pre-submit draft ID is not a submitted line, even if the product matches.
  const lineId = price?.orderLineId ?? discount?.orderLineId
  return <li>
    <p>ผู้ทำรายการ {item.requesterEmployeeId} · ผู้อนุมัติ {item.approverEmployeeId} · เครื่อง {item.deviceId}</p>
    <p>คำขอ {item.actionRequestId} · {item.committedAt}</p>
    {discount && <>
      <p>{discount.orderLineId === null ? 'ส่วนลดทั้งบิล' : 'ส่วนลดรายการ ' + discount.orderLineId}</p>
      <State label="ก่อนเปลี่ยน" value={discount.before} />
      <State label="หลังเปลี่ยน" value={discount.after} />
    </>}
    {price && <>
      <p>รหัสรายการ {price.orderLineId}</p>
      <p>ราคาสินค้าจาก Master ที่บันทึก {amount(price.masterUnitPrice)} · ราคาเดิม {amount(price.previousUnitPrice)} · ราคาหลังเปลี่ยน {amount(price.effectiveUnitPrice)}</p>
      {price.reason !== null && <p className="cash-history-recorded-text">เหตุผลเดิม: {price.reason}</p>}
      <details>
        <summary>ส่วนลดที่บันทึกตอนเปลี่ยนราคา</summary>
        <State label="ส่วนลดรายการก่อน" value={price.beforeLineDiscount} />
        <State label="ส่วนลดรายการหลัง" value={price.afterLineDiscount} />
        <State label="ส่วนลดบิลก่อน" value={price.beforeBillDiscount} />
        <State label="ส่วนลดบิลหลัง" value={price.afterBillDiscount} />
      </details>
    </>}
    {draft && <>
      <p>รายการตะกร้าเดิม {draft.draftLineId} · รหัสสินค้า {draft.sellableItemId}</p>
      <p>Master ที่อนุมัติก่อนส่ง {amount(draft.masterUnitPrice)} · ราคาเดิม {amount(draft.previousUnitPrice)} · ราคาที่อนุมัติ {amount(draft.effectiveUnitPrice)}</p>
      {draft.previousActionRequestId && <p>แทนคำขอเดิม {draft.previousActionRequestId}</p>}
      {draft.reason !== null && <p className="cash-history-recorded-text">เหตุผลเดิม: {draft.reason}</p>}
    </>}
    {lineId != null && <div className="history-line-controls">
      <HistoryBillLink requestId={item.actionRequestId} lineId={lineId} source={price ? 'price' : 'discount'} />
      {onInspectOrderLine && (isCashHistoryId(lineId)
        ? <button type="button" onClick={event => onInspectOrderLine(lineId, event.currentTarget)}>ดูข้อมูลตอนส่งรายการนี้</button>
        : <p>รหัสรายการนี้ใช้ค้นหาออร์เดอร์เดิมไม่ได้</p>)}
    </div>}
  </li>
}

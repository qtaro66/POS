import { useCallback } from 'react'
import { useHomeObservation } from './useHomeObservation.ts'
import { formatHomeCash, parseHomeCashSummary } from '../api/homeCashSummaryContracts.ts'
import type { OrderingReadClient } from '../ordering/readController.ts'
type Read = NonNullable<OrderingReadClient['homeCashSummary']>
const branchTime=new Intl.DateTimeFormat('th-TH',{timeZone:'Asia/Bangkok',dateStyle:'medium',timeStyle:'medium'})
export function HomeCashSummary({read,branchId,observation}:{read:Read;branchId:string;observation:unknown}) {
  const project = useCallback((source: unknown) => parseHomeCashSummary(source, branchId), [branchId])
  const { value, loading, refresh } = useHomeObservation(read, observation, project)
  return <section aria-busy={loading} aria-label="สรุปรับชำระเงินสดของสาขา"><h3>สรุปรับชำระเงินสด</h3><p>จากเงินสดที่ Branch บันทึกรับชำระสำเร็จ</p><button type="button" className="refresh-button" disabled={loading} onClick={refresh}>อ่านยอดเงินสดใหม่</button><p role="status">{loading?'กำลังอ่านยอดเงินสด':!value?'อ่านยอดเงินสดไม่ได้ ยอดยังไม่ทราบ':<>วันธุรกิจ {value.businessDate} · Asia/Bangkok · อ่านเมื่อ <time dateTime={value.asOf}>{branchTime.format(new Date(value.asOf))}</time></>}</p><dl className="system-readings"><div><dt>บิลเงินสดที่ชำระแล้ว</dt><dd>{value?value.receiptCount.toLocaleString('th-TH'):'ยังไม่ทราบ'}</dd></div><div><dt>ยอดเงินสดที่ชำระแล้ว</dt><dd>{value?formatHomeCash(value.appliedAmount)+' บาท':'ยังไม่ทราบ'}</dd></div></dl></section>
}

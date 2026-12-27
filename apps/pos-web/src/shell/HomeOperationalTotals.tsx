import { useCallback } from 'react'
import { useHomeObservation } from './useHomeObservation.ts'
import type { OrderingReadClient } from '../ordering/readController.ts'
import { parseHomeOperationalTotals } from '../api/homeOperationalTotalsContracts.ts'
import { formatHomeCash } from '../api/homeCashSummaryContracts.ts'
const clock=new Intl.DateTimeFormat('th-TH',{timeZone:'Asia/Bangkok',dateStyle:'medium',timeStyle:'medium'})
type Read=NonNullable<OrderingReadClient['homeOperationalTotals']>
export function HomeOperationalTotals({read,branchId,observation}:{read:Read;branchId:string;observation:unknown}) {
  const project = useCallback((source: unknown) => parseHomeOperationalTotals(source, branchId), [branchId])
  const { value: v, loading, refresh } = useHomeObservation(read, observation, project)
  return <section aria-busy={loading} aria-label="ยอดรอชำระและจำนวนยกเลิก"><h3>ยอดรอชำระและจำนวนยกเลิก</h3>
 <button className="refresh-button" disabled={loading} onClick={refresh}>อ่านยอดรอชำระและจำนวนยกเลิกใหม่</button>
 <p role="status">{loading?'กำลังอ่านยอดรอชำระและจำนวนยกเลิก':!v?'อ่านยอดรอชำระและจำนวนยกเลิกไม่ได้ ยอดยังไม่ทราบ':<>วันธุรกิจ {v.businessDate} · Asia/Bangkok · อ่านเมื่อ <time dateTime={v.asOf}>{clock.format(new Date(v.asOf))}</time></>}</p>
 <p>ยอดคงค้างทุกโต๊ะที่ยังเปิด แยกตามวันเปิดรอบโต๊ะเดิม · จำนวนยกเลิกนับเฉพาะหน่วยที่ยืนยันจริงวันนี้ ไม่รวมคำขอค้าง</p>
 <dl className="system-readings">{(['openedToday','openedBeforeToday'] as const).map(key=><div key={key}><dt>{key==='openedToday'?'โต๊ะที่เปิดวันนี้':'โต๊ะที่เปิดก่อนวันนี้'}</dt><dd>{v?`${v[key].tableCount.toLocaleString('th-TH')} โต๊ะ · ${formatHomeCash(v[key].amount)} บาท`:'ยังไม่ทราบ'}</dd></div>)}
 <div><dt>ยอดรอชำระทั้งหมด</dt><dd>{v?formatHomeCash(v.outstandingAmount)+' บาท':'ยังไม่ทราบ'}</dd></div><div><dt>หน่วยที่ยืนยันยกเลิกวันนี้</dt><dd>{v?v.confirmedCancelledQuantity.toLocaleString('th-TH'):'ยังไม่ทราบ'}</dd></div></dl></section>
}

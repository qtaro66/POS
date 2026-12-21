import { useEffect, useState } from 'react'
import type { OrderingReadClient } from '../ordering/readController.ts'
import { parseHomeOperationalTotals, type HomeOperationalTotals as Totals } from '../api/homeOperationalTotalsContracts.ts'
import { formatHomeCash } from '../api/homeCashSummaryContracts.ts'
const clock=new Intl.DateTimeFormat('th-TH',{timeZone:'Asia/Bangkok',dateStyle:'medium',timeStyle:'medium'})
type Read=NonNullable<OrderingReadClient['homeOperationalTotals']>
export function HomeOperationalTotals({read,branchId,observation}:{read:Read;branchId:string;observation:unknown}) {
 const[revision,setRevision]=useState(0),[state,setState]=useState<{read:Read;branchId:string;observation:unknown;revision:number;value:Totals|null}>()
 useEffect(()=>{const abort=new AbortController();void read(abort.signal).then(result=>{
  if(!abort.signal.aborted)setState({read,branchId,observation,revision,value:result.kind==='ok'?parseHomeOperationalTotals(result.value,branchId):null})
 }).catch(()=>{if(!abort.signal.aborted)setState({read,branchId,observation,revision,value:null})});return()=>abort.abort()},[read,branchId,observation,revision])
 const current=state?.read===read&&state.branchId===branchId&&state.observation===observation&&state.revision===revision?state:undefined,v=current?.value
 return <section aria-label="ยอดรอชำระและจำนวนยกเลิก"><h3>ยอดรอชำระและจำนวนยกเลิก</h3>
 <button className="refresh-button" disabled={!current} onClick={()=>setRevision(n=>n+1)}>อ่านยอดรอชำระและจำนวนยกเลิกใหม่</button>
 <p role="status">{!current?'กำลังอ่านยอดรอชำระและจำนวนยกเลิก':!v?'อ่านยอดรอชำระและจำนวนยกเลิกไม่ได้ ยอดยังไม่ทราบ':<>วันธุรกิจ {v.businessDate} · Asia/Bangkok · อ่านเมื่อ <time dateTime={v.asOf}>{clock.format(new Date(v.asOf))}</time></>}</p>
 <p>ยอดคงค้างทุกโต๊ะที่ยังเปิด แยกตามวันเปิดรอบโต๊ะเดิม · จำนวนยกเลิกนับเฉพาะหน่วยที่ยืนยันจริงวันนี้ ไม่รวมคำขอค้าง</p>
 <dl className="system-readings">{(['openedToday','openedBeforeToday'] as const).map(key=><div key={key}><dt>{key==='openedToday'?'โต๊ะที่เปิดวันนี้':'โต๊ะที่เปิดก่อนวันนี้'}</dt><dd>{v?`${v[key].tableCount.toLocaleString('th-TH')} โต๊ะ · ${formatHomeCash(v[key].amount)} บาท`:'ยังไม่ทราบ'}</dd></div>)}
 <div><dt>ยอดรอชำระทั้งหมด</dt><dd>{v?formatHomeCash(v.outstandingAmount)+' บาท':'ยังไม่ทราบ'}</dd></div><div><dt>หน่วยที่ยืนยันยกเลิกวันนี้</dt><dd>{v?v.confirmedCancelledQuantity.toLocaleString('th-TH'):'ยังไม่ทราบ'}</dd></div></dl></section>
}

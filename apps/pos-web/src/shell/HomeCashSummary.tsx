import { useEffect, useState } from 'react'
import { formatHomeCash, parseHomeCashSummary, type HomeCashSummary as Summary } from '../api/homeCashSummaryContracts.ts'
import type { OrderingReadClient } from '../ordering/readController.ts'
type Read = NonNullable<OrderingReadClient['homeCashSummary']>
const branchTime=new Intl.DateTimeFormat('th-TH',{timeZone:'Asia/Bangkok',dateStyle:'medium',timeStyle:'medium'})
export function HomeCashSummary({read,branchId,observation}:{read:Read;branchId:string;observation:unknown}) {
  const [revision,setRevision]=useState(0),[state,setState]=useState<{owner:Read;branch:string;observation:unknown;revision:number;value:Summary|null}>()
  useEffect(()=>{
    const abort=new AbortController()
    void read(abort.signal).then(result=>{if(!abort.signal.aborted)setState({owner:read,branch:branchId,observation,revision,value:result.kind==='ok'?parseHomeCashSummary(result.value,branchId):null})}).catch(()=>{if(!abort.signal.aborted)setState({owner:read,branch:branchId,observation,revision,value:null})})
    return ()=>abort.abort()
  },[read,branchId,observation,revision])
  const current=state?.owner===read&&state.branch===branchId&&state.observation===observation&&state.revision===revision?state:undefined,value=current?.value
  return <section aria-label="สรุปรับชำระเงินสดของสาขา"><h3>สรุปรับชำระเงินสด</h3><p>จากเงินสดที่ Branch บันทึกรับชำระสำเร็จ</p><button type="button" className="refresh-button" disabled={!current} onClick={()=>setRevision(n=>n+1)}>อ่านยอดเงินสดใหม่</button><p role="status">{!current?'กำลังอ่านยอดเงินสด':!value?'อ่านยอดเงินสดไม่ได้ ยอดยังไม่ทราบ':<>วันธุรกิจ {value.businessDate} · Asia/Bangkok · อ่านเมื่อ <time dateTime={value.asOf}>{branchTime.format(new Date(value.asOf))}</time></>}</p><dl className="system-readings"><div><dt>บิลเงินสดที่ชำระแล้ว</dt><dd>{value?value.receiptCount.toLocaleString('th-TH'):'ยังไม่ทราบ'}</dd></div><div><dt>ยอดเงินสดที่ชำระแล้ว</dt><dd>{value?formatHomeCash(value.appliedAmount)+' บาท':'ยังไม่ทราบ'}</dd></div></dl></section>
}

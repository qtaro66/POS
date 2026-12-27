import { useCallback } from 'react'
import { useHomeObservation } from './useHomeObservation.ts'
import type { OrderingReadClient } from '../ordering/readController.ts'
import { projectHomeStore, type HomeStoreSnapshot } from './homeStoreOverview.ts'
type Read=NonNullable<OrderingReadClient['storeLifecycleWorkspace']>
const time=new Intl.DateTimeFormat('th-TH',{timeZone:'Asia/Bangkok',dateStyle:'medium',timeStyle:'medium'})
const labels={NotOpened:'ยังไม่มีการเปิดร้าน',Closed:'ร้านปิด',OpenWithoutShift:'ร้านเปิด · ยังไม่มีกะที่เปิดอยู่',ShiftOpen:'ร้านเปิด · กะเปิดอยู่'}
function Opening({value}:{value:HomeStoreSnapshot['storeOpened']}){return value?<>{value.employeeId} · <time dateTime={value.occurredAt}>{time.format(new Date(value.occurredAt))}</time></>:<>ไม่มีข้อมูลผู้เปิดในวันธุรกิจที่อ่าน</>}
export function HomeStoreOverview({read,branchId,observation,openStore}:{read:Read;branchId:string;observation:unknown;openStore?:()=>void}){
  const project = useCallback((source: unknown) => projectHomeStore(source, branchId), [branchId])
  const { value: v, loading, refresh } = useHomeObservation(read, observation, project)
  return <section aria-busy={loading} aria-label="ภาพรวมร้านและกะ"><h3>ร้านและกะปัจจุบัน</h3><button type="button" className="refresh-button" disabled={loading} onClick={refresh}>อ่านสถานะร้านและกะใหม่</button><p role="status">{loading?'กำลังอ่านสถานะร้านและกะ':!v?'อ่านสถานะร้านและกะไม่ได้':labels[v.status]}</p>{v&&<><p>วันธุรกิจ {v.businessDate} · Asia/Bangkok · อ่านเมื่อ <time dateTime={v.asOf}>{time.format(new Date(v.asOf))}</time></p><dl className="system-readings"><div><dt>ร้านที่บันทึกล่าสุด</dt><dd>{v.storeSessionId??'ยังไม่มี'}</dd></div><div><dt>กะที่เปิดอยู่</dt><dd>{v.activeShiftId??'ยังไม่มี'}</dd></div><div><dt>ผู้เปิดร้าน / เวลาเปิด</dt><dd><Opening value={v.storeOpened}/></dd></div><div><dt>ผู้เปิดกะ / เวลาเปิด</dt><dd><Opening value={v.shiftOpened}/></dd></div><div><dt>ระยะเวลากะ ณ เวลาอ่าน</dt><dd>{v.durationMinutes===null?'ยังไม่ทราบ':Math.floor(v.durationMinutes/60)+' ชม. '+v.durationMinutes%60+' นาที'}</dd></div><div><dt>จำนวนกะในวันธุรกิจที่อ่าน</dt><dd>{v.shiftCount}</dd></div></dl>{v.storeBusinessDate&&v.storeBusinessDate!==v.businessDate&&<p>ร้านล่าสุดอยู่ในวัน {v.storeBusinessDate} ซึ่งต่างจากวันธุรกิจที่อ่าน</p>}</>}{openStore&&<button type="button" className="refresh-button" onClick={openStore}>เปิดหน้าร้านและกะ</button>}</section>
}

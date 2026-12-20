import { CancellationProductionForm } from './CancellationProductionForm.tsx'
import { useEffect, useRef, useState } from 'react'
import type { OrderingReadClient } from '../ordering/readController.ts'
import type { CancellationQueueEntry, QueryResult } from '../api/orderingClient.ts'
import { captureCancellationQueue } from '../api/cancellationQueueContracts.ts'

const labels={CancellationRequested:'รอตรวจสอบ',ProductionStatusChecking:'กำลังตรวจสอบการผลิต',StatusRecorded:'บันทึกผลตรวจแล้ว'}
type Props={read:NonNullable<OrderingReadClient['cancellationQueue']>;queueInspection?:OrderingReadClient['queueCancellationInspection'];recordProduction?:OrderingReadClient['recordCancellationProduction'];rejectCancellation?:OrderingReadClient['rejectCancellation'];confirmCancellation?:OrderingReadClient['confirmCancellation'];onLock?:()=>void;openSession?:(sessionId:string)=>void;onChanged?:()=>void}
const unavailable=()=>({kind:'unavailable' as const,reason:'protocol' as const})

export function HomeCancellationQueue(props:Props){
  const ports=[props.read,props.queueInspection,props.recordProduction,props.rejectCancellation,props.confirmCancellation]
  const[owner,setOwner]=useState({ports,revision:0})
  if(ports.some((port,index)=>port!==owner.ports[index]))setOwner({ports,revision:owner.revision+1})
  return <OwnedQueue key={owner.revision} {...props}/>
}

function OwnedQueue({read,queueInspection,recordProduction,rejectCancellation,confirmCancellation,onLock,openSession,onChanged}:Props){
  const[queue,setQueue]=useState<readonly CancellationQueueEntry[]|null>(),[busy,setBusy]=useState(false),[message,setMessage]=useState<string>(),[revision,setRevision]=useState(0)
  const[rejection,setRejection]=useState<CancellationQueueEntry>(),dialog=useRef<HTMLDialogElement>(null)
  const alive=useRef(true),inFlight=useRef(false),snapshot=useRef<readonly CancellationQueueEntry[]|null|undefined>(undefined)
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;snapshot.current=undefined}},[])
  useEffect(()=>{const abort=new AbortController();void read(abort.signal).then(result=>{
    if(abort.signal.aborted)return
    const value=result.kind==='ok'?captureCancellationQueue(result.value):null
    snapshot.current=value;setQueue(value)
  }).catch(()=>{if(!abort.signal.aborted){snapshot.current=null;setQueue(null)}});return()=>abort.abort()},[read,revision])
  useEffect(()=>{const modal=dialog.current;if(rejection&&modal&&!modal.open)modal.showModal();return()=>{if(modal?.open)modal.close()}},[rejection])
  function reload(){snapshot.current=undefined;setQueue(undefined);setRejection(undefined);setRevision(n=>n+1)}
  async function run<T>(entry:CancellationQueueEntry,task:()=>Promise<QueryResult<T>>,success:string):Promise<QueryResult<T>>{
    if(!alive.current||inFlight.current||!snapshot.current?.includes(entry))return unavailable()
    inFlight.current=true;setBusy(true);setMessage(undefined)
    try{const result=await task();if(alive.current){setMessage(result.kind==='ok'?success:'ยังยืนยันผลไม่ได้ กรุณาอ่านคิวใหม่');reload()}return result}
    catch{if(alive.current){setMessage('ยังยืนยันผลไม่ได้ กรุณาอ่านคิวใหม่');reload()}return unavailable()}
    finally{try{onChanged?.()}catch{/* Read invalidation cannot change the command outcome. */}inFlight.current=false;if(alive.current)setBusy(false)}
  }
  return <section aria-labelledby="cancellation-queue-title"><h3 id="cancellation-queue-title">คำขอยกเลิกรายการ</h3>
    <button type="button" className="refresh-button" disabled={busy} onClick={reload}>อ่านคิวใหม่</button>
    <p role="status">{queue===undefined?'กำลังอ่านคิว':queue===null?'อ่านคิวไม่ได้':queue.length?'มีคำขอรอดำเนินการ':'ไม่มีคำขอค้าง'}</p>
    {message&&<p role="status">{message}</p>}
    {busy&&<p role="status">กำลังดำเนินการคำขอ</p>}
    {!!queue?.length&&<ul>{queue.map(entry=><li key={entry.cancellationRequestId}>
      {openSession&&<button type="button" className="refresh-button" disabled={busy} onClick={()=>{if(alive.current&&!inFlight.current&&snapshot.current?.includes(entry))openSession(entry.tableSessionId)}}>เปิดโต๊ะของคำขอ</button>}
      {typeof entry.reason==='string'&&<p>เหตุผล: {entry.reason}</p>}
      <strong>{entry.tableSessionId}</strong> · {labels[entry.status]}
      {queueInspection&&entry.status==='CancellationRequested'&&entry.lines.length>0&&<button type="button" className="refresh-button" disabled={busy} onClick={()=>{void run(entry,()=>queueInspection(entry.cancellationRequestId),'เพิ่มใบตรวจสอบเข้าคิวพิมพ์แล้ว')}}>พิมพ์ใบตรวจสอบ</button>}
      {recordProduction&&entry.status==='ProductionStatusChecking'&&entry.lines.length>0&&<CancellationProductionForm entry={entry} disabled={busy} record={(id,lines)=>id===entry.cancellationRequestId?run(entry,()=>recordProduction(id,lines),'บันทึกผลตรวจแล้ว'):Promise.resolve(unavailable())} onSaved={()=>{}}/>}
      {confirmCancellation&&entry.canConfirm&&entry.status==='StatusRecorded'&&entry.lines.length>0&&entry.lines.every(line=>line.checked)&&<CancellationProductionForm key="confirm" entry={entry} disabled={busy} confirming record={(id,lines)=>id===entry.cancellationRequestId?run(entry,()=>confirmCancellation(id,lines),'ยืนยันการยกเลิกแล้ว'):Promise.resolve(unavailable())} onSaved={()=>{}}/>}
      {rejectCancellation&&entry.status==='StatusRecorded'&&<button type="button" className="refresh-button" disabled={busy} onClick={()=>{if(snapshot.current?.includes(entry))setRejection(entry)}}>ปฏิเสธคำขอยกเลิก</button>}
      <ul>{entry.lines.map(line=><li key={line.orderLineId}>{line.displayName} × {line.requestedQuantity}</li>)}</ul>
    </li>)}</ul>}
    {rejection&&<dialog ref={dialog} aria-labelledby="reject-cancellation-title" onCancel={event=>{if(inFlight.current)event.preventDefault();else setRejection(undefined)}}>
      <h4 id="reject-cancellation-title">ยืนยันปฏิเสธคำขอยกเลิก</h4><p>ปฏิเสธคำขอยกเลิกและคงรายการอาหารไว้หรือไม่?</p>
      <p>รอบโต๊ะ {rejection.tableSessionId} · คำขอ {rejection.cancellationRequestId}</p>
      {onLock&&<button type="button" className="refresh-button" aria-label="ล็อกหน้าจอจากหน้าต่างปฏิเสธคำขอ" onClick={onLock}>ล็อกหน้าจอ</button>}
      <button type="button" className="refresh-button" disabled={busy} onClick={()=>setRejection(undefined)}>กลับ</button>
      <button type="button" className="refresh-button" disabled={busy} onClick={()=>{if(rejectCancellation&&rejection.status==='StatusRecorded')void run(rejection,()=>rejectCancellation(rejection.cancellationRequestId),'ปฏิเสธคำขอแล้ว')}}>ยืนยันปฏิเสธคำขอ</button>
    </dialog>}
  </section>
}

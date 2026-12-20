async function execute({page,setup,login,api,button,check,rows,fingerprint,result}) {
 const path='/api/v1/ordering/cancellation-queue',id='HOME-CANCELLATION-REQUEST',session='HOME-CANCELLATION-SESSION',writes=[]
 page.on('request',r=>{if(new URL(r.url()).pathname.startsWith('/api/v1/ordering/')&&r.method()!=='GET')writes.push(r)})
 result.Phase='login';await login(setup,true)
 const source=await api('GET',path);check(source?.status===200&&source.body.canConfirm===true,'existing-enabled-branch-queue')
 const entry=source.body.requests.find(r=>r.cancellationRequestId===id),empty=result.Case==='Empty'
 check(empty?!entry:entry?.tableSessionId===session,'real-domain-request-or-confirmed-empty')
 const protectedNames=['cash_sales','simulated_cash_receipt_jobs','store_lifecycle_commands','store_lifecycle_sessions','store_lifecycle_cash_snapshots','master_data_packages','master_data_table_registries','master_data_tables']
 const protectedState=()=>JSON.stringify(protectedNames.map(n=>[n,rows(n)])),cancelNames=['cancellation_requests','cancellation_request_lines','cancellation_request_reasons','cancellation_production_checks','cancellation_confirmations','cancellation_inspection_snapshots'],cancelState=()=>JSON.stringify(cancelNames.map(n=>[n,rows(n)]))
 const before=fingerprint(),protectedBefore=protectedState(),cancelBefore=cancelState(),attempts=rows('print_attempts').length,jobs=rows('print_jobs').length,confirmations=rows('cancellation_confirmations').length,writeCount=writes.length
 const panel=()=>page.getByRole('region',{name:'คำขอยกเลิกรายการ',exact:true}),dialog=()=>page.getByRole('dialog',{name:'ยืนยันปฏิเสธคำขอยกเลิก',exact:true})
 const matcher=url=>url.pathname===path;let release=()=>{},seen,delivered
 if(['Malformed','SourceFailure','LateRead'].includes(result.Case)){
  let first=true,saw,done;seen=new Promise(r=>{saw=r});delivered=new Promise(r=>{done=r});const hold=new Promise(r=>{release=r})
  await page.route(matcher,async route=>{if(result.Case==='LateRead'&&!first)return route.continue();first=false
   if(result.Case==='SourceFailure')return route.fulfill({status:503,headers:{'cache-control':'no-store','content-type':'application/json'},body:'{}'})
   const response=await route.fetch(),body=await response.json()
   if(result.Case==='Malformed')body.requests[0].lines[0].checked.orderLineId='FOREIGN'
   if(result.Case==='LateRead'){body.requests[0].lines[0].displayName='STALE';saw();await hold;try{await route.fulfill({response,body:JSON.stringify(body)})}catch{/* The previous Home read is cancelled. */}finally{done()}return}
   return route.fulfill({response,body:JSON.stringify(body)})
  })
 }
 result.Phase='home';await button('หน้าหลัก').click()
 if(['Malformed','SourceFailure'].includes(result.Case)){await panel().getByText('อ่านคิวไม่ได้',{exact:true}).waitFor();check(await panel().getByText('ไม่มีคำขอค้าง',{exact:true}).count()===0,'unknown-not-empty');check(await panel().getByRole('button',{name:'ปฏิเสธคำขอยกเลิก',exact:true}).count()===0,'malformed-source-not-actionable');await page.unroute(matcher);await panel().getByRole('button',{name:'อ่านคิวใหม่',exact:true}).click()}
 if(result.Case==='LateRead'){await seen;await button('โต๊ะ').click();await button('หน้าหลัก').click();await panel().getByText('มีคำขอรอดำเนินการ',{exact:true}).waitFor();release();await delivered;check(!(await panel().textContent()).includes('STALE'),'late-old-home-read-not-restored')}
 await panel().getByText(empty?'ไม่มีคำขอค้าง':'มีคำขอรอดำเนินการ',{exact:true}).waitFor()
 if(entry)check((await panel().textContent()).includes('Original Home cancellation reason')&&(await panel().textContent()).includes(session),'original-reason-and-session-not-viewer-inferred')
 if(result.Case==='Inspection'){result.Phase='inspection';await panel().getByRole('button',{name:'พิมพ์ใบตรวจสอบ',exact:true}).click();await panel().getByRole('button',{name:'บันทึกผลตรวจ',exact:true}).waitFor();check(rows('print_jobs').length===jobs+1,'one-inspection-job-queued')}
 if(['Record','Confirm'].includes(result.Case)){result.Phase='production';await panel().getByLabel('ยังไม่เริ่ม',{exact:true}).fill('2');await panel().getByRole('button',{name:result.Case==='Record'?'บันทึกผลตรวจ':'ยืนยันการยกเลิก',exact:true}).click();await panel().getByText(result.Case==='Record'?'บันทึกผลตรวจแล้ว':'ยืนยันการยกเลิกแล้ว',{exact:true}).waitFor();if(result.Case==='Record')await panel().getByRole('button',{name:'ยืนยันการยกเลิก',exact:true}).waitFor();else await panel().getByText('ไม่มีคำขอค้าง',{exact:true}).waitFor()}
 let rejectRelease=()=>{},rejectDone
 if(['Reject','Cancel','Lock','BusyReject'].includes(result.Case)){
  result.Phase='reject-confirmation';await panel().getByRole('button',{name:'ปฏิเสธคำขอยกเลิก',exact:true}).click();await dialog().waitFor();check(writes.length===writeCount,'dialog-does-not-reject-before-confirmation')
  if(result.Case==='Cancel'){await dialog().getByRole('button',{name:'กลับ',exact:true}).click();check(await dialog().count()===0,'cancel-closes-without-command')}
  else if(['Reject','BusyReject'].includes(result.Case)){
   if(result.Case==='BusyReject'){let saw,done;const start=new Promise(r=>{saw=r});rejectDone=new Promise(r=>{done=r});const hold=new Promise(r=>{rejectRelease=r});await page.route('**'+path+'/'+id+'/reject',async route=>{const response=await route.fetch();saw(response.status());await hold;try{await route.fulfill({response})}catch{/* Lock cancels the original response after commit. */}finally{done()}});await dialog().getByRole('button',{name:'ยืนยันปฏิเสธคำขอ',exact:true}).click();check(await start===200,'real-rejection-committed-before-lock')}
   else {await dialog().getByRole('button',{name:'ยืนยันปฏิเสธคำขอ',exact:true}).click();await panel().getByText('ไม่มีคำขอค้าง',{exact:true}).waitFor()}
  }
 }
 if(['Lock','BusyReject','OwnerSwitch'].includes(result.Case)){
  result.Phase='lock';if(result.Case==='OwnerSwitch')await panel().getByLabel('ยังไม่เริ่ม',{exact:true}).fill('1')
  if(result.Case==='OwnerSwitch')await button('ล็อกหน้าจอ').click();else {const lock=dialog().getByRole('button',{name:'ล็อกหน้าจอจากหน้าต่างปฏิเสธคำขอ',exact:true});check(await lock.isEnabled(),'lock-available-during-confirmation-and-busy-rejection');await lock.click()}
  await button('เข้าสู่ระบบ').waitFor();check(await panel().count()===0&&await dialog().count()===0,'lock-removes-queue-and-confirmation');rejectRelease();if(rejectDone)await rejectDone
  await login({...setup,pin:'000001'},false);await button('หน้าหลัก').click();await panel().getByText(result.Case==='BusyReject'?'ไม่มีคำขอค้าง':'มีคำขอรอดำเนินการ',{exact:true}).waitFor();check(await dialog().count()===0,'new-operator-has-no-old-confirmation')
  if(result.Case==='OwnerSwitch')check(await panel().getByLabel('ยังไม่เริ่ม',{exact:true}).inputValue()==='0','old-production-draft-not-migrated')
 }
 if(result.Case==='Refresh'){await panel().getByRole('button',{name:'อ่านคิวใหม่',exact:true}).click();await panel().getByText('มีคำขอรอดำเนินการ',{exact:true}).waitFor();check(await panel().getByRole('button',{name:'ปฏิเสธคำขอยกเลิก',exact:true}).count()===1,'fresh-authoritative-actions-only')}
 const expected={Inspection:'ProductionStatusChecking',Record:'StatusRecorded',Confirm:'Confirmed',Reject:'Rejected',BusyReject:'Rejected'}[result.Case]
 if(expected){const request=rows('cancellation_requests').find(r=>r.cancellation_request_id===id);check(request?.status===expected,'exact-existing-branch-transition');const line=rows('order_lines').find(r=>r.table_session_id===session);check(line?.active_quantity===(result.Case==='Confirm'?0:2),'only-confirmation-changes-requested-line-quantity')}
 if(result.Case==='Record')check(rows('cancellation_production_checks').some(r=>r.cancellation_request_id===id&&r.not_started===2&&r.recorded_by==='TEST-EMPLOYEE'),'original-production-counts-and-authenticated-recorder')
 if(result.Case==='Confirm')check(rows('cancellation_confirmations').length===confirmations+1&&rows('cancellation_confirmations').some(r=>r.cancellation_request_id===id&&r.employee_id==='TEST-EMPLOYEE'),'one-original-confirmation-event')
 if(!expected)check(fingerprint()===before&&cancelState()===cancelBefore,'read-cancel-lock-and-draft-preserve-all-business-state')
 const after=writes.slice(writeCount),commands=after.filter(r=>new URL(r.url()).pathname.startsWith(path+'/')),revokes=after.filter(r=>new URL(r.url()).pathname==='/api/v1/ordering/session/end')
 check(commands.length===(expected?1:0)&&revokes.length===(['Lock','BusyReject','OwnerSwitch'].includes(result.Case)?1:0)&&after.length===commands.length+revokes.length,'only-one-explicit-action-and-existing-session-revocation')
 for(const r of commands){const suffix=new URL(r.url()).pathname.split('/').at(-1);check(r.method()==='POST'&&(suffix==='confirm'||suffix==='production-status'?r.postDataJSON().schemaVersion===1&&Object.keys(r.postDataJSON()).sort().join(',')==='lines,schemaVersion'&&r.postDataJSON().lines.length===1&&r.postDataJSON().lines.every(line=>Object.keys(line).sort().join(',')==='completed,inProgress,notApplicable,notStarted,orderLineId'&&line.orderLineId===entry.lines[0].orderLineId&&line.notStarted===2&&line.inProgress===0&&line.completed===0&&line.notApplicable===0):r.postData()===null),'unchanged-command-body-without-pin-or-caller-identity')}
 check(protectedState()===protectedBefore&&rows('print_attempts').length===attempts,'paid-cash-store-registry-and-physical-dispatch-unchanged')
 result.State='Passed';result.Phase='completed';result.HomeCancellationIsolationInvariantsPreserved=true;result.HardwareFree=true
}
module.exports={execute}

async function execute({page,setup,login,api,button,check,rows,fingerprint,result}) {
 const root='/api/v1/ordering/',session='HOME-CANCELLATION-SESSION',request='HOME-CANCELLATION-REQUEST',list=root+'table-sessions',detail=list+'/'+session,queue=root+'cancellation-queue',writes=[],reads=[]
 page.on('request',r=>{const p=new URL(r.url()).pathname;if(p.startsWith(root)){if(r.method()==='GET')reads.push(p);else writes.push(r)}})
 result.Phase='login';await login(setup,true);await page.getByRole('button',{name:/^A01/}).waitFor()
 if(['SelectedDetail','Reject','Confirm','UnknownReject'].includes(result.Case)){await page.getByRole('button',{name:/^A01/}).click();await page.getByText('โต๊ะนี้มีรายการยกเลิกที่ยังอยู่ระหว่างดำเนินการ',{exact:true}).waitFor()}
 const source=await api('GET',queue);check(source?.status===200&&source.body.requests.some(r=>r.cancellationRequestId===request&&r.tableSessionId===session),'original-domain-request')
 const protectedNames=['cash_sales','simulated_cash_receipt_jobs','store_lifecycle_commands','store_lifecycle_sessions','store_lifecycle_cash_snapshots','master_data_packages','master_data_table_registries','master_data_tables','print_attempts']
 const protectedState=()=>JSON.stringify(protectedNames.map(n=>[n,rows(n)])),cancelNames=['cancellation_requests','cancellation_request_lines','cancellation_request_reasons','cancellation_production_checks','cancellation_confirmations','cancellation_inspection_snapshots'],cancelState=()=>JSON.stringify(cancelNames.map(n=>[n,rows(n)]))
 const before=fingerprint(),protectedBefore=protectedState(),cancelBefore=cancelState(),writeCount=writes.length,confirmations=rows('cancellation_confirmations').length
 const panel=()=>page.getByRole('region',{name:'คำขอยกเลิกรายการ',exact:true}),target=()=>panel().getByRole('button',{name:'เปิดโต๊ะของคำขอ',exact:true}),table=()=>page.getByText('โต๊ะ: A01',{exact:true})
 if(result.Case==='Privacy')await page.route(url=>url.pathname===queue,async route=>{const response=await route.fetch(),body=await response.json();Object.assign(body.requests[0],{tableId:'WRONG-TABLE',private:'PRIVATE-EXTRA'});await route.fulfill({response,body:JSON.stringify(body)})})
 result.Phase='home';await button('หน้าหลัก').click();await target().waitFor()
 if(result.Case==='StatusFilter'){result.Phase='filter';await button('โต๊ะ').click();await page.getByLabel('สถานะในผังโต๊ะ').selectOption('PaymentPending');await button('หน้าหลัก').click();await target().waitFor()}
 const readCount=reads.length
 if(['Reject','Confirm','UnknownReject'].includes(result.Case)){
  result.Phase='settled-action'
  if(result.Case==='Confirm'){await panel().getByLabel('ยังไม่เริ่ม',{exact:true}).fill('2');await panel().getByRole('button',{name:'ยืนยันการยกเลิก',exact:true}).click()}
  else {
   if(result.Case==='UnknownReject')await page.route(url=>url.pathname===queue+'/'+request+'/reject',async route=>{const response=await route.fetch();check(response.status()===200,'unknown-response-after-real-commit');await route.fulfill({status:503,contentType:'application/json',body:'{}'})})
   await panel().getByRole('button',{name:'ปฏิเสธคำขอยกเลิก',exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:'ยืนยันปฏิเสธคำขอ',exact:true}).click()
  }
  await panel().getByText('ไม่มีคำขอค้าง',{exact:true}).waitFor();await button('โต๊ะ').click();await table().waitFor()
  await page.getByText('โต๊ะนี้มีรายการยกเลิกที่ยังอยู่ระหว่างดำเนินการ',{exact:true}).waitFor({state:'hidden'})
  check(reads.slice(readCount).includes(list)&&reads.slice(readCount).includes(detail),'settled-action-refreshes-list-and-selected-detail')
  check(rows('cancellation_requests').find(r=>r.cancellation_request_id===request)?.status===(result.Case==='Confirm'?'Confirmed':'Rejected'),'expected-original-transition')
  check(rows('order_lines').find(r=>r.table_session_id===session)?.active_quantity===(result.Case==='Confirm'?0:2),'original-line-quantity')
  if(result.Case==='Confirm')check(rows('cancellation_confirmations').length===confirmations+1&&rows('cancellation_confirmations').some(r=>r.cancellation_request_id===request&&r.employee_id==='TEST-EMPLOYEE'),'one-immutable-confirmation-event')
 }else{
  let release=()=>{},seen,delivered,first=true
  const held=['LateList','LateDetail','OwnerChange'].includes(result.Case),listMode=['Missing','Reused','ListFailure','LateList','OwnerChange'].includes(result.Case),routePath=listMode?list:detail
  if(held||['Missing','Reused','ListFailure','DetailFailure'].includes(result.Case)){
   let saw,done;seen=new Promise(r=>{saw=r});delivered=new Promise(r=>{done=r});const wait=new Promise(r=>{release=r})
   await page.route(url=>url.pathname===routePath,async route=>{
    if(!first)return route.continue();first=false
    if(['ListFailure','DetailFailure'].includes(result.Case))return route.fulfill({status:503,contentType:'application/json',body:'{}'})
    const response=await route.fetch(),body=await response.json()
    if(['Missing','LateList'].includes(result.Case))body.sessions=body.sessions.filter(r=>r.tableSessionId!==session)
    if(result.Case==='Reused')body.sessions=body.sessions.map(r=>r.tableSessionId===session?{...r,tableSessionId:'REUSED-SESSION'}:r)
    if(result.Case==='LateDetail')body.batches[0].lines[0].displayName='STALE-DETAIL'
    if(held){saw();await wait}try{await route.fulfill({response,body:JSON.stringify(body)})}catch{/* Superseded reads are cancelled. */}finally{done()}
   })
  }
  result.Phase='open-target';await target().click();check(await page.getByRole('main',{name:'โต๊ะ',exact:true}).count()===1,'existing-tables-navigation')
  if(held){await seen;check(await page.getByTestId('net-total').count()===0,'old-bill-hidden-during-read')
   if(result.Case==='OwnerChange'){await button('ล็อกหน้าจอ').click();await button('เข้าสู่ระบบ').waitFor();await login({...setup,pin:'000001'},false);await page.getByRole('button',{name:/^A01/}).waitFor();release();await delivered;check(await table().count()===0,'new-operator-does-not-inherit-old-target')}
   else {await button('หน้าหลัก').click();await target().click();await table().waitFor();release();await delivered;check(!(await page.getByRole('main').textContent()).includes('STALE-DETAIL'),'late-evidence-not-restored')}
  }
  if(['Missing','Reused'].includes(result.Case)){await page.getByText('ไม่พบโต๊ะที่กำลังใช้งาน กรุณารีเฟรชรายการโต๊ะ',{exact:true}).waitFor();check(!reads.slice(readCount).some(p=>p===detail||p.endsWith('/REUSED-SESSION')),'no-detail-or-reused-session-fallback')}
  else if(['ListFailure','DetailFailure'].includes(result.Case)){await page.getByRole('alert').filter({hasText:result.Case==='ListFailure'?'อ่านข้อมูลโต๊ะไม่ได้':'อ่านรายการไม่ได้'}).waitFor();check(await page.getByTestId('net-total').count()===0,'unknown-hides-financial-data')}
  else if(result.Case!=='OwnerChange'){await table().waitFor();check(reads.slice(readCount).includes(list)&&reads.slice(readCount).includes(detail),'fresh-list-and-original-detail');if(result.Case==='StatusFilter')check(await page.getByLabel('สถานะในผังโต๊ะ').inputValue()==='','status-filter-cleared');if(result.Case==='Privacy')check(!(await page.getByRole('main').textContent()).match(/WRONG-TABLE|PRIVATE-EXTRA/),'private-fields-not-used-as-target')}
  check(fingerprint()===before&&cancelState()===cancelBefore,'navigation-preserves-business-and-cancellation-state')
 }
 const after=writes.slice(writeCount),action=['Reject','Confirm','UnknownReject'].includes(result.Case),revoked=result.Case==='OwnerChange'
 check(after.length===(action?1:revoked?1:0),'no-implicit-command-or-retry');for(const r of after)check(r.method()==='POST'&&new URL(r.url()).pathname===(action?queue+'/'+request+'/'+(result.Case==='Confirm'?'confirm':'reject'):root+'session/end'),'exact-original-command-or-lock-revocation')
 check(protectedState()===protectedBefore,'paid-cash-store-registry-and-print-attempts-unchanged')
 result.State='Passed';result.Phase='completed';result.HomeCancellationTargetInvariantsPreserved=true;result.HardwareFree=true
}
module.exports={execute}

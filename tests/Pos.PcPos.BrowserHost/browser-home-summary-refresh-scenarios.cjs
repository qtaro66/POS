async function execute({page,setup,login,api,button,check,rows,fingerprint,result}) {
 const root='/api/v1/ordering/',paths={tables:root+'table-sessions',print:root+'print-attention',cloud:root+'cloud-outbox-status',readiness:root+'branch-readiness'},reads=[],writes=[]
 page.on('request',r=>{const p=new URL(r.url()).pathname;if(p.startsWith(root)){if(r.method()==='GET')reads.push(p);else writes.push(r)}})
 result.Phase='login';await login(setup,true);await page.getByRole('button',{name:/^A01/}).waitFor()
 let printTotalBefore=0;for(const p of [paths.print,paths.cloud,paths.readiness]){const source=await api('GET',p);check(source?.status===200,'real-summary-source-available');if(p===paths.print)printTotalBefore=source.body.totalCount}
 const cancellationNames=['cancellation_requests','cancellation_request_lines','cancellation_request_reasons','cancellation_production_checks','cancellation_confirmations','cancellation_inspection_snapshots'],cancellationState=()=>JSON.stringify(cancellationNames.map(n=>[n,rows(n)]))
 const protectedNames=['cash_sales','simulated_cash_receipt_jobs','store_lifecycle_commands','store_lifecycle_sessions','store_lifecycle_cash_snapshots','master_data_packages','master_data_table_registries','master_data_tables','print_attempts'],protectedState=()=>JSON.stringify(protectedNames.map(n=>[n,rows(n)]))
 const before=fingerprint(),cancelBefore=cancellationState(),protectedBefore=protectedState(),writeCount=writes.length,jobsBefore=rows('print_jobs').length
 const print=()=>page.getByRole('region',{name:'งานพิมพ์ที่ต้องตรวจสอบ',exact:true}),cloud=()=>page.getByRole('region',{name:'ข้อมูลส่วนกลาง',exact:true}),readiness=()=>page.getByRole('region',{name:'Branch Service / Database',exact:true}),queue=()=>page.getByRole('region',{name:'คำขอยกเลิกรายการ',exact:true})
 async function settled(){await page.waitForFunction(()=>{
  const print=document.getElementById('home-print-attention-title')?.closest('section'),cloud=document.getElementById('home-cloud-status-title')?.closest('section'),readiness=document.querySelector('[aria-label="Branch Service / Database"]'),refresh=[...document.querySelectorAll('button')].find(b=>b.textContent==='อ่านสรุปหน้าหลักใหม่')
  return print&&cloud&&readiness&&refresh&&!refresh.disabled&&!print.textContent.includes('กำลังอ่านจำนวนงานพิมพ์')&&!cloud.textContent.includes('กำลังอ่านจำนวนรายการ')&&!readiness.textContent.includes('กำลังตรวจสอบ')
 })}
 result.Phase='home';await button('หน้าหลัก').click();await settled();await queue().getByText('มีคำขอรอดำเนินการ',{exact:true}).waitFor()
 const readCount=reads.length,mode=result.Case,failure={PrintFailure:paths.print,CloudFailure:paths.cloud,ReadinessFailure:paths.readiness,TableFailure:paths.tables}[mode],late={LatePrint:paths.print,LateCloud:paths.cloud,LateReadiness:paths.readiness}[mode]
 let release=()=>{},seen,delivered,staleCloudCount=0
 if(failure)await page.route(url=>url.pathname===failure,route=>route.fulfill({status:503,contentType:'application/json',body:'{}'}))
 if(late){let first=true,saw,done;seen=new Promise(r=>{saw=r});delivered=new Promise(r=>{done=r});const held=new Promise(r=>{release=r});await page.route(url=>url.pathname===late,async route=>{
  if(!first)return route.continue();first=false;const response=await route.fetch(),body=await response.json()
  if(mode==='LatePrint')body.items[0].printJobId='STALE-SUMMARY-JOB'
  if(mode==='LateCloud'){body.summary.pendingCount+=9000;body.summary.unacknowledgedCount+=9000;staleCloudCount=body.summary.unacknowledgedCount}
  if(mode==='LateReadiness'){body.checkedAt='2020-01-01T00:00:00Z';body.orderingDatabaseReady=false}
  saw();await held;try{await route.fulfill({response,body:JSON.stringify(body)})}catch{/* Superseded summary reads are cancelled. */}finally{done()}
 })}
 if(mode==='Privacy')for(const p of [paths.print,paths.cloud,paths.readiness])await page.route(url=>url.pathname===p,async route=>{const response=await route.fetch(),body=await response.json();body.private='PRIVATE-SUMMARY-EXTRA';return route.fulfill({response,body:JSON.stringify(body)})})
 if(mode==='Draft'){await queue().getByLabel('ยังไม่เริ่ม',{exact:true}).fill('1')}
 const action=['Inspection','BusyInspection'].includes(mode)
 if(action){result.Phase='inspection';if(mode==='BusyInspection'){
  let saw,done;seen=new Promise(r=>{saw=r});delivered=new Promise(r=>{done=r});const held=new Promise(r=>{release=r});await page.route(url=>url.pathname===root+'cancellation-queue/HOME-CANCELLATION-REQUEST/inspection',async route=>{const response=await route.fetch();check(response.status()===200,'real-inspection-committed');saw();await held;try{await route.fulfill({response})}finally{done()}})
 }
 await queue().getByRole('button',{name:'พิมพ์ใบตรวจสอบ',exact:true}).click()
 if(mode==='BusyInspection'){await seen;await button('อ่านสรุปหน้าหลักใหม่').click();await settled();check(await queue().getByRole('button',{name:'พิมพ์ใบตรวจสอบ',exact:true}).isDisabled(),'summary-refresh-preserves-action-mutex');release();await delivered}
 await queue().getByRole('button',{name:'บันทึกผลตรวจ',exact:true}).waitFor();await settled();check(rows('print_jobs').length===jobsBefore+1&&rows('cancellation_requests').some(r=>r.cancellation_request_id==='HOME-CANCELLATION-REQUEST'&&r.status==='ProductionStatusChecking'),'one-original-inspection-job-and-transition');check(Number(await print().locator('strong').first().textContent())===printTotalBefore+1,'home-print-total-reflects-one-inspection')
 }else{
  result.Phase='refresh';await button('อ่านสรุปหน้าหลักใหม่').click();if(late)await seen;await settled();if(late){release();await delivered}
 }
 const fresh=reads.slice(readCount);for(const p of [paths.print,paths.cloud,paths.readiness])check(fresh.includes(p),'each-summary-reread')
 if(mode==='PrintFailure')check((await print().textContent()).includes('อ่านจำนวนงานพิมพ์ไม่ได้')&&await print().getByRole('button',{name:/^ตรวจงานพิมพ์ /}).count()===0,'failed-print-is-unknown-without-old-targets')
 if(mode==='CloudFailure')check((await cloud().textContent()).includes('อ่านจำนวนรายการไม่ได้'),'failed-cloud-is-unknown')
 if(mode==='ReadinessFailure')check((await readiness().textContent()).includes('อ่านสถานะไม่ได้')&&!(await readiness().textContent()).includes('พร้อมอ่านโครงสร้างข้อมูล'),'failed-readiness-hides-old-health')
 if(mode==='TableFailure'){await page.getByText('อ่านงานชำระเงินไม่ได้ จำนวนยังไม่ทราบ',{exact:true}).waitFor();check(!(await print().textContent()).includes('อ่านจำนวนงานพิมพ์ไม่ได้')&&!(await cloud().textContent()).includes('อ่านจำนวนรายการไม่ได้'),'independent-summaries-survive-table-failure')}
 if(mode==='LatePrint')check(!(await print().textContent()).includes('STALE-SUMMARY-JOB'),'late-print-not-restored')
 if(mode==='LateCloud')check(Number(await cloud().locator('strong').first().textContent())!==staleCloudCount,'late-cloud-count-not-restored')
 if(mode==='LateReadiness')check(await readiness().locator('time[datetime="2020-01-01T00:00:00Z"]').count()===0,'late-readiness-not-restored')
 if(mode==='Draft')check(await queue().getByLabel('ยังไม่เริ่ม',{exact:true}).inputValue()==='1','existing-cancellation-draft-preserved')
 if(mode==='Privacy')check(!(await page.getByRole('main').textContent()).includes('PRIVATE-SUMMARY-EXTRA'),'private-extra-not-rendered')
 if(['OwnerChange','Lock'].includes(mode)){await button('ล็อกหน้าจอ').click();await button('เข้าสู่ระบบ').waitFor();check(await print().count()===0&&await cloud().count()===0,'lock-hides-summaries');if(mode==='OwnerChange'){await login({...setup,pin:'000001'},false);await button('หน้าหลัก').click();await settled();check(!(await page.getByRole('main').textContent()).includes('STALE-SUMMARY'),'new-operator-fresh-summary')}}
 const after=writes.slice(writeCount),revoked=['OwnerChange','Lock'].includes(mode)
 check(after.length===(action||revoked?1:0)&&after.every(r=>r.method()==='POST'&&new URL(r.url()).pathname===(action?root+'cancellation-queue/HOME-CANCELLATION-REQUEST/inspection':root+'session/end')),'only-one-explicit-inspection-or-lock-no-replay')
 if(!action)check(fingerprint()===before&&cancellationState()===cancelBefore,'read-draft-lock-preserves-all-business-state')
 check(protectedState()===protectedBefore,'paid-cash-store-registry-and-print-attempts-unchanged')
 result.State='Passed';result.Phase='completed';result.HomeSummaryRefreshInvariantsPreserved=true;result.HardwareFree=true
}
module.exports={execute}

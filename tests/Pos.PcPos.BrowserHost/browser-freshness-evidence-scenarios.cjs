async function execute({page,setup,login,api,button,check,rows,fingerprint,result}) {
 const root='/api/v1/ordering/',sync='/api/v1/employee-data-sync-status',overview=root+'delivery-overview',legacy='/api/v1/cloud-data-sent-status',reads=[],writes=[]
 page.on('request',r=>{const p=new URL(r.url()).pathname;if(r.method()==='GET'&&(p.startsWith(root)||p===sync||p===legacy))reads.push(r);else if(p.startsWith(root)&&r.method()!=='GET')writes.push(r)})
 result.Phase='login';await login(setup,true);await page.getByRole('button',{name:/^A01/}).waitFor()
 const sidebar=()=>page.getByRole('region',{name:'สถานะข้อมูลส่วนกลาง',exact:true}),part=name=>sidebar().getByText(name,{exact:true}).locator('..'),details=()=>page.getByRole('region',{name:'สรุปการส่งธุรกรรมและรายงาน',exact:true})
 async function settled(){await page.waitForFunction(()=>{const p=document.querySelector('[aria-label="สถานะข้อมูลส่วนกลาง"]'),b=[...document.querySelectorAll('button')].find(n=>n.textContent==='อ่านสถานะใหม่');return p&&b&&!b.disabled&&!p.textContent.includes('กำลังอ่านข้อมูล')})}
 for(const path of [sync,overview]){const source=await api('GET',path),name=path===sync?'sync':'overview';check(source?.status===200,'real-'+name+'-source-status');check(source.cache==='no-store','real-'+name+'-source-cache')}
 const before=fingerprint(),protectedTables=['cancellation_requests','cancellation_request_lines','cancellation_production_checks','cancellation_confirmations','branch_sold_out_overrides','branch_sold_out_audit'],extra=()=>JSON.stringify(protectedTables.map(n=>[n,rows(n)])),extraBefore=extra(),writeCount=writes.length
 await button('สถานะระบบ').click();await settled();const readCount=reads.length,mode=result.Case
 const failed=['SyncFailure','OverviewFailure'].includes(mode),malformed=['MalformedSync','MalformedOverview'].includes(mode),late=['LateSync','LateOverview'].includes(mode)
 const target=mode.endsWith('Sync')||mode==='SyncFailure'?sync:overview
 let release=()=>{},seen,delivered
 if(failed||malformed||late||['LegacyOverview','NoHistory','PrivateFields'].includes(mode)){
  let first=true,saw,done;seen=new Promise(r=>{saw=r});delivered=new Promise(r=>{done=r});const hold=new Promise(r=>{release=r})
  await page.route(url=>url.pathname===target,async route=>{
   if(late&&!first)return route.continue();first=false
   if(failed)return route.fulfill({status:503,headers:{'content-type':'application/json','cache-control':'no-store'},body:'{}'})
   const response=await route.fetch(),body=await response.json()
   if(mode==='MalformedSync')body.lastSynchronizedAt='PRIVATE-INVALID'
   if(mode==='MalformedOverview')body.snapshot.tableEvents.pendingCount=-1
   if(mode==='LegacyOverview'){check(body.schemaVersion===3&&body.snapshot.drawerAudits.totalCount===0,'legacy-source-has-no-drawer-history');body.schemaVersion=2;delete body.drawerAuditDeliveryEnabled;delete body.snapshot.drawerAudits}
   if(mode==='NoHistory'){for(const key of ['tableEvents','closingReports','lifecycleReports','drawerAudits'])if(body.snapshot[key])body.snapshot[key]={totalCount:0,pendingCount:0,deliveredCount:0,inFlightCount:0,delayedCount:0,expiredLeaseCount:0,unknownCount:0,lastConfirmedAt:null,oldestPendingAt:null};Object.assign(body.snapshot,{state:'NoHistory',lastConfirmedAt:null,replayPendingCount:0,replayCompletedCount:0,replayLastConfirmedAt:null,replayOldestPendingAt:null})}
   if(mode==='PrivateFields'){body.private='PRIVATE-FRESHNESS';body.snapshot.token='PRIVATE-FRESHNESS';body.snapshot.tableEvents.private='PRIVATE-FRESHNESS'}
   if(late){if(target===sync)body.lastSynchronizedAt='2026-01-01T00:00:00Z';else body.snapshot.asOf='2026-01-01T00:00:00Z';saw();await hold;try{await route.fulfill({response,body:JSON.stringify(body)})}catch{/* Superseded observation was cancelled. */}finally{done()}return}
   return route.fulfill({response,body:JSON.stringify(body)})
  })
 }
 result.Phase='freshness-read'
 if(mode!=='Current'&&mode!=='Lock'&&mode!=='OwnerChange'){
  await button('อ่านสถานะใหม่').click()
  if(late){await seen;try{await page.evaluate(()=>window.dispatchEvent(new Event('online')));await settled()}finally{release();await delivered};check(await sidebar().locator('time[datetime="2026-01-01T00:00:00Z"]').count()===0,'late-old-observation-not-restored')}
  else await settled()
  const fresh=reads.slice(readCount);check(fresh.some(r=>new URL(r.url()).pathname===sync)&&fresh.some(r=>new URL(r.url()).pathname===overview),'explicit-refresh-reads-both-sources')
 }
 if(['SyncFailure','MalformedSync'].includes(mode)){check((await part('Data Synced').textContent()).includes('อ่านข้อมูลไม่ได้'),'invalid-sync-is-unavailable');check(!(await part('Data Sent').textContent()).includes('อ่านข้อมูลไม่ได้'),'sent-independent-of-sync-failure')}
 if(['OverviewFailure','MalformedOverview'].includes(mode)){check((await part('Data Sent').textContent()).includes('อ่านข้อมูลไม่ได้'),'invalid-overview-is-unavailable');check((await details().textContent()).includes('ยังยืนยันภาพรวมทุกคิวไม่ได้'),'no-previous-overview-or-misleading-zero')}
 if(mode==='LegacyOverview')check((await part('Data Sent').textContent()).includes('ภาพรวมจากบริการรุ่นเดิม ยังไม่รวม audit ลิ้นชัก'),'legacy-overview-keeps-partial-coverage-label')
 if(mode==='NoHistory')check((await part('Data Sent').textContent()).includes('ยังไม่มีประวัติการส่งในคิวที่อ่าน')&&(await part('Data Sent').textContent()).includes('ยังไม่มีบันทึก'),'valid-empty-distinct-from-unavailable')
 if(mode==='PrivateFields')check(!(await page.locator('body').textContent()).includes('PRIVATE-FRESHNESS'),'private-extras-never-rendered')
 if(mode==='Lock'||mode==='OwnerChange'){
  await button('ล็อกหน้าจอ').click();await button('เข้าสู่ระบบ').waitFor();check(await sidebar().count()===0,'lock-removes-old-freshness')
  if(mode==='OwnerChange'){await login({...setup,pin:'000001'},false);await button('สถานะระบบ').click();await settled();check((await page.getByLabel('พนักงานบนแถบหลัก').textContent()).includes('TEST-EMPLOYEE-B'),'new-owner-current-identity')}
 }
 if(mode!=='Lock'){check((await page.locator('body').textContent()).includes('สถานะรวม: ยังไม่ทราบ'),'no-inferred-system-health');check(!(await page.locator('body').textContent()).includes('PRIVATE-INVALID'),'no-invalid-value-or-diagnostic-rendered')}
 check(reads.every(r=>new URL(r.url()).pathname!==legacy),'overview-capability-never-falls-back-to-legacy-success')
 const relevant=reads.filter(r=>[sync,overview].includes(new URL(r.url()).pathname));check(relevant.every(r=>!new URL(r.url()).search&&r.postData()===null),'freshness-get-has-no-query-body-or-pin')
 const commands=writes.slice(writeCount);check(commands.length===(['Lock','OwnerChange'].includes(mode)?1:0)&&commands.every(r=>new URL(r.url()).pathname===root+'session/end'),'only-explicit-session-end-no-business-command')
 check(fingerprint()===before&&extra()===extraBefore,'all-business-print-receipt-store-cancellation-and-sold-out-preserved')
 result.State='Passed';result.Phase='completed';result.FreshnessEvidenceInvariantsPreserved=true;result.HardwareFree=true
}
module.exports={execute}

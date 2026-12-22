function projected(kind,source,original){
 if(kind==='Print')return{...source,items:[{...original}],totalCount:2,nextCursor:'RECOVERY-NEXT'}
 if(kind==='Outbox')return{schemaVersion:1,observedAt:'2026-11-01T09:30:00Z',summary:{unacknowledgedCount:2,pendingCount:2,processingCount:0,failedCount:0,otherCount:0},nextAfterSequence:'9007199254740993',items:[{outboxId:'RECOVERY-EVENT',branchSequence:'9007199254740993',requestId:'RECOVERY-REQUEST',tableSessionId:'RECOVERY-SESSION',action:'SubmitOrder',processingStatus:'Pending',createdAt:'2026-11-01T09:00:00Z',retryCount:0,nextRetryAt:null,leaseExpiresAt:null,lastFailedAt:null,expectedBranchSequence:null}]}
 if(kind==='Replay')return{schemaVersion:1,observedAt:'2026-11-01T09:30:00Z',summary:{pendingCount:2,leasedCount:0,unleasedCount:2,withRetriesCount:0},nextAfterSequence:'9007199254740993',items:[{recoveryId:'RECOVERY-REPLAY',outboxId:'RECOVERY-EVENT',expectedBranchSequence:'9007199254740993',receivedBranchSequence:'9007199254740995',requestId:'RECOVERY-REQUEST',tableSessionId:'RECOVERY-SESSION',action:'SubmitOrder',requestedAt:'2026-11-01T09:00:00Z',hasLease:false,retryCount:0,nextRetryAt:null,leaseExpiresAt:null,lastFailedAt:null,lastExpectedBranchSequence:null}]}
 return{schemaVersion:1,observedAt:'2026-11-01T09:30:00Z',totalCount:2,activeCount:2,nextAfterPrinterId:'RECOVERY-PRINTER-1',items:[{printerId:'RECOVERY-PRINTER-1',displayName:'Synthetic printer',productionStationId:'Cashier',host:'fixture-printer.branch.test',port:9100,protocol:'RawTcpEscPos',compatibilityProfileId:'RECOVERY-PROFILE',manufacturer:'Synthetic',model:'Synthetic',productCode:null,firmwareVersion:null,paperWidthMillimeters:80,statusMode:'Unsupported',supportsCashDrawer:false,isActive:true,updatedAt:'2026-11-01T08:00:00Z'}]}
}
async function execute({page,setup,login,api,button,check,rows,fingerprint,result}){
 const root='/api/v1/ordering/',paths={Print:root+'print-attention',Outbox:root+'cloud-outbox-status',Replay:root+'cloud-replay-status',Inventory:root+'printer-inventory',Readiness:root+'branch-readiness'},labels={Print:'งานพิมพ์ที่ต้องตรวจสอบ',Outbox:'ข้อมูลรอส่วนกลางยืนยันรับ',Replay:'คิวกู้คืน Sequence',Inventory:'ทะเบียนเครื่องพิมพ์',Readiness:'Branch Service / Database'},nextNames={Print:'หน้าถัดไป',Outbox:'Outbox หน้าถัดไป',Replay:'คิวกู้คืนหน้าถัดไป',Inventory:'ทะเบียนเครื่องพิมพ์หน้าถัดไป'},refreshNames={Print:'อ่านงานพิมพ์ใหม่',Outbox:'อ่าน Outbox ใหม่',Replay:'อ่านคิวกู้คืนใหม่',Inventory:'อ่านทะเบียนเครื่องพิมพ์ใหม่',Readiness:'ตรวจสอบ Branch ใหม่'},reads=[],writes=[],mode=result.Case,home=mode.startsWith('Home'),kind=Object.keys(paths).find(k=>mode.includes(k))??'Print',path=paths[kind],later=mode.includes('Page'),leave=mode.endsWith('Leave'),lock=mode==='ReadinessLock'
 page.on('request',r=>{const p=new URL(r.url()).pathname;if(p.startsWith(root)){if(r.method()==='GET')reads.push(r);else writes.push(r)}})
 result.Phase='login';await login(setup,true);await page.getByRole('button',{name:/^A01/}).waitFor()
 const sources=new Map();for(const p of Object.values(paths)){const source=await api('GET',p);check(source?.status===200,'real-recovery-source-status');check(source.cache==='no-store','real-recovery-source-no-store');sources.set(p,source.body)}
 const original=sources.get(paths.Print).items[0];check(!!original,'real-recovery-original-print')
 const before=fingerprint(),extraNames=['cancellation_requests','cancellation_request_lines','cancellation_production_checks','cancellation_confirmations','branch_sold_out_overrides','branch_sold_out_audit'],extra=()=>JSON.stringify(extraNames.map(n=>[n,rows(n)])),extraBefore=extra(),writeCount=writes.length
 const panel=()=>page.getByRole('region',{name:home&&kind==='Outbox'?'ข้อมูลส่วนกลาง':labels[kind],exact:true})
 async function settled(){await page.waitForFunction(()=>['print-attention-title','cloud-outbox-title','cloud-replay-title','printer-inventory-title'].every(id=>document.getElementById(id)?.closest('section')?.getAttribute('aria-busy')==='false'))}
 let release=()=>{},seen,delivered,saw,done,intercepted=false,requests=0
 if(mode!=='ReadOnly'){
  seen=new Promise(r=>{saw=r});delivered=new Promise(r=>{done=r});const hold=new Promise(r=>{release=r})
  await page.route(url=>url.pathname===path,async route=>{
   requests++
   if(later&&!new URL(route.request().url()).search&&requests===1)return route.fulfill({status:200,headers:{'cache-control':'no-store','content-type':'application/json'},body:JSON.stringify(projected(kind,sources.get(path),original))})
   if(intercepted)return route.continue();intercepted=true
   const body=structuredClone(sources.get(path));if(kind==='Readiness')body.checkedAt='2026-01-01T00:00:00Z';else body.observedAt='2026-01-01T00:00:00Z'
   saw();await hold;try{await route.fulfill({status:200,headers:{'cache-control':'no-store','content-type':'application/json'},body:JSON.stringify(body)})}catch{/* The timed-out or disposed read was aborted. */}finally{done()}
  })
 }
 result.Phase='read-recovery';await button(home?'หน้าหลัก':'สถานะระบบ').click()
 if(mode==='ReadOnly'){await settled();await page.getByText('พร้อมอ่านโครงสร้างข้อมูล',{exact:true}).waitFor()}
 else{
  if(later){await settled();await panel().getByRole('button',{name:nextNames[kind],exact:true}).click()}
  await seen
  if(leave||lock){
   try{await button(lock?'ล็อกหน้าจอ':'โต๊ะ').click();if(lock)await button('เข้าสู่ระบบ').waitFor();else await page.getByRole('button',{name:/^A01/}).waitFor();check(await panel().count()===0,'disposed-recovery-view-hidden')}finally{release();await delivered}
   if(!lock){await button('สถานะระบบ').click();await settled()}
  }else{
   try{
    if(home&&kind!=='Readiness')await panel().getByText(kind==='Print'?'อ่านจำนวนงานพิมพ์ไม่ได้':'อ่านจำนวนรายการไม่ได้',{exact:true}).waitFor()
    else if(kind==='Readiness')await panel().getByText('อ่านสถานะไม่ได้',{exact:true}).waitFor()
    else await panel().getByRole('alert').waitFor()
    check(requests===(later?2:1),'deadline-does-not-retry-source');if(!home&&kind!=='Readiness')check(await panel().getByRole('article').count()===0,'deadline-hides-previous-actionable-page')
    check(!(await panel().textContent()).includes('2026-01-01'),'no-held-observation-published')
   }finally{release();await delivered}
   const name=home?(kind==='Print'?'อ่านงานพิมพ์บนหน้าหลักใหม่':kind==='Outbox'?'อ่าน Outbox บนหน้าหลักใหม่':refreshNames.Readiness):refreshNames[kind]
   await button(name).click()
   if(kind==='Readiness')await panel().getByText('พร้อมอ่านโครงสร้างข้อมูล',{exact:true}).waitFor()
   else if(home)await panel().getByRole('status').locator('strong').waitFor()
   else await settled()
   check(requests===(later?3:2),'one-explicit-recovery-read');check(await panel().locator('time[datetime="2026-01-01T00:00:00Z"]').count()===0,'late-deadline-result-cannot-restore');if(!home&&kind!=='Readiness'){check(await panel().getByRole('alert').count()===0,'explicit-read-recovers-source');check((await panel().textContent()).includes('หน้าที่ 1'),'recovery-starts-page-one')}
  }
 }
 if(!lock){check((await page.locator('body').textContent()).includes(home?'ข้อมูลจากสาขา สถานะการเชื่อมต่อส่วนกลางขณะนี้ยังไม่ทราบ':'สถานะรวม: ยังไม่ทราบ'),'read-deadline-not-inferred-network-or-device-health')}
 const commands=writes.slice(writeCount);check(commands.length===(lock?1:0)&&commands.every(r=>new URL(r.url()).pathname===root+'session/end'),'recovery-is-read-only-except-explicit-lock');check(reads.filter(r=>Object.values(paths).includes(new URL(r.url()).pathname)).every(r=>r.postData()===null),'recovery-reads-no-body-or-pin')
 check(fingerprint()===before&&extra()===extraBefore,'protected-recovery-business-print-outbox-registry-unchanged');result.State='Passed';result.Phase='completed';result.SystemReadRecoveryInvariantsPreserved=true;result.HardwareFree=true
}
module.exports={execute}

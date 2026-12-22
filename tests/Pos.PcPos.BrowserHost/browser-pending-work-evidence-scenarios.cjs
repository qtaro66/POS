function outboxPage(next=false){return{schemaVersion:1,observedAt:next?'2026-11-02T09:30:00Z':'2026-11-01T09:30:00Z',summary:{unacknowledgedCount:2,pendingCount:2,processingCount:0,failedCount:0,otherCount:0},nextAfterSequence:next?null:'9007199254740993',items:[{outboxId:next?'PENDING-EVENT-2':'PENDING-EVENT-1',branchSequence:next?'9007199254740994':'9007199254740993',requestId:'PENDING-REQUEST',tableSessionId:'PENDING-SESSION',action:'SubmitOrder',processingStatus:'Pending',createdAt:'2026-11-01T09:00:00Z',retryCount:0,nextRetryAt:null,leaseExpiresAt:null,lastFailedAt:null,expectedBranchSequence:null}]}}
async function execute({page,setup,login,api,button,check,rows,fingerprint,result}){
 const root='/api/v1/ordering/',print=root+'print-attention',outbox=root+'cloud-outbox-status',reads=[],writes=[],mode=result.Case
 page.on('request',r=>{const path=new URL(r.url()).pathname;if(path.startsWith(root)){if(r.method()==='GET')reads.push(r);else writes.push(r)}})
 result.Phase='login';await login(setup,true);await page.getByRole('button',{name:/^A01/}).waitFor()
 const sources=new Map()
 for(const path of[print,outbox]){const source=await api('GET',path);check(source?.status===200,'real-pending-source-status');check(source.cache==='no-store','real-pending-source-no-store');sources.set(path,source.body)}
 const original=sources.get(print).items[0];check(!!original,'fixture-original-print-job')
 const before=fingerprint(),extraNames=['cancellation_requests','cancellation_request_lines','cancellation_production_checks','cancellation_confirmations','branch_sold_out_overrides','branch_sold_out_audit'],extra=()=>JSON.stringify(extraNames.map(n=>[n,rows(n)])),extraBefore=extra(),writeCount=writes.length
 const panel=kind=>page.getByRole('region',{name:kind==='print'?'งานพิมพ์ที่ต้องตรวจสอบ':'ข้อมูลรอส่วนกลางยืนยันรับ',exact:true}),targetKind=mode.startsWith('Outbox')?'outbox':'print',target=targetKind==='print'?print:outbox
 async function settled(){await page.waitForFunction(()=>{const ids=['print-attention-title','cloud-outbox-title'],b=[...document.querySelectorAll('button')].find(n=>n.textContent==='อ่านสถานะใหม่');return b&&!b.disabled&&ids.every(id=>{const p=document.getElementById(id)?.closest('section');return p&&p.getAttribute('aria-busy')==='false'})})}
 await button('สถานะระบบ').click();await settled();const count=reads.length
 const late=mode.endsWith('Late'),failure=mode.endsWith('Failure'),malformed=mode.endsWith('Malformed'),paging=mode.endsWith('Paging')||mode==='PrintCycle'||mode==='PrintObservationChange',empty=mode.endsWith('Empty')
 let release=()=>{},seen,delivered
 if(late||failure||malformed||paging||empty||mode==='PrivateFields'){
  let first=true,saw,done;seen=new Promise(r=>{saw=r});delivered=new Promise(r=>{done=r});const hold=new Promise(r=>{release=r})
  await page.route(url=>mode==='PrivateFields'?[print,outbox].includes(url.pathname):url.pathname===target,async route=>{
   if(late&&!first)return route.continue();first=false
   if(failure)return route.fulfill({status:503,headers:{'cache-control':'no-store','content-type':'application/json'},body:'{}'})
   const url=new URL(route.request().url()),isPrint=url.pathname===print,response=await route.fetch();let body=await response.json()
   if(malformed)body.observedAt='PRIVATE-INVALID'
   if(paging){const cursor=url.searchParams.get(isPrint?'cursor':'afterSequence');body=isPrint?{...sources.get(print),items:[{...original,printJobId:cursor?'PENDING-PRINT-2':original.printJobId}],totalCount:3,nextCursor:cursor===null?'CURSOR-A':mode==='PrintCycle'?(cursor==='CURSOR-A'?'CURSOR-B':'CURSOR-A'):null}:outboxPage(cursor!==null);if(mode==='PrintObservationChange'&&cursor!==null)body.observedAt='2026-11-01T09:30:00.0000001Z'}
   if(empty)body=isPrint?{schemaVersion:1,observedAt:body.observedAt,totalCount:0,items:[],nextCursor:null}:{schemaVersion:1,observedAt:body.observedAt,summary:{unacknowledgedCount:0,pendingCount:0,processingCount:0,failedCount:0,otherCount:0},items:[],nextAfterSequence:null}
   if(mode==='PrivateFields'){body=isPrint?{...sources.get(print),items:[{...original}]}:outboxPage();body.private='PRIVATE-PENDING-PAGE';body.items[0].token='PRIVATE-PENDING-PAGE';if(!isPrint)body.summary.private='PRIVATE-PENDING-PAGE'}
   if(late){body.observedAt='2026-01-01T00:00:00Z';saw();await hold;try{await route.fulfill({response,body:JSON.stringify(body)})}catch{/* Superseded read was cancelled. */}finally{done()}return}
   return route.fulfill({response,status:200,body:JSON.stringify(body)})
  })
 }
 result.Phase='pending-work-refresh'
 if(!['Current','Lock','OwnerChange'].includes(mode)){
  await button('อ่านสถานะใหม่').click()
  if(late){await seen;try{await page.waitForFunction(()=>{const b=[...document.querySelectorAll('button')].find(n=>n.textContent==='อ่านสถานะใหม่');return b&&!b.disabled});await button('อ่านสถานะใหม่').click();await settled()}finally{release();await delivered};check(await panel(targetKind).locator('time[datetime="2026-01-01T00:00:00Z"]').count()===0,'old-pending-evidence-cannot-restore')}
  else await settled()
  const fresh=reads.slice(count);check(fresh.some(r=>new URL(r.url()).pathname===print)&&fresh.some(r=>new URL(r.url()).pathname===outbox),'global-refresh-rereads-both-pending-pages')
 }
 if(failure||malformed){check(await panel(targetKind).getByRole('alert').count()===1,'failed-or-malformed-pending-page-unavailable');check(await panel(targetKind).getByRole('article').count()===0,'no-previous-pending-rows');check(await panel(targetKind==='print'?'outbox':'print').getByRole('alert').count()===0,'other-pending-source-independent')}
 if(paging){
  const nextName=targetKind==='print'?'หน้าถัดไป':'Outbox หน้าถัดไป';await panel(targetKind).getByRole('button',{name:nextName,exact:true}).click();await settled()
  const request=reads.filter(r=>new URL(r.url()).pathname===target).at(-1);check(new URL(request.url()).searchParams.get(targetKind==='print'?'cursor':'afterSequence')===(targetKind==='print'?'CURSOR-A':'9007199254740993'),'exact-pending-cursor-forwarded')
  if(mode==='PrintCycle'){await panel('print').getByRole('button',{name:nextName,exact:true}).click();await settled();check(new URL(reads.filter(r=>new URL(r.url()).pathname===print).at(-1).url()).searchParams.get('cursor')==='CURSOR-B','second-opaque-cursor-forwarded')}
  if(mode==='PrintCycle'||mode==='PrintObservationChange'){
   check(await panel('print').getByRole('alert').count()===1&&await panel('print').getByRole('button',{name:nextName,exact:true}).count()===0,'invalid-print-chain-stops-without-next-action')
   await panel('print').getByRole('button',{name:'อ่านงานพิมพ์ใหม่',exact:true}).click();await settled();check(await panel('print').getByRole('alert').count()===0&&await panel('print').getByRole('button',{name:nextName,exact:true}).count()===1,'explicit-refresh-resets-print-chain');check(!new URL(reads.filter(r=>new URL(r.url()).pathname===print).at(-1).url()).search,'recovery-starts-without-cursor')
  }else{check((await panel(targetKind).textContent()).includes(targetKind==='print'?'PENDING-PRINT-2':'PENDING-EVENT-2'),'advancing-pending-page-visible');check((await panel(targetKind).textContent()).includes('หน้าที่ 2'),'pending-page-number-advanced');if(targetKind==='outbox')check(await panel('outbox').locator('time[datetime="2026-11-02T09:30:00Z"]').count()===1,'outbox-live-later-observation-accepted')}
 }
 if(empty)check((await panel(targetKind).textContent()).includes(targetKind==='print'?'ไม่พบงานในหน้าที่อ่าน':'ไม่พบรายการในหน้าที่อ่าน'),'observed-empty-pending-distinct-from-unavailable')
 if(mode==='PrivateFields')check(!(await page.locator('body').textContent()).includes('PRIVATE-PENDING-PAGE'),'private-pending-fields-not-rendered')
 if(mode==='Lock'||mode==='OwnerChange'){await button('ล็อกหน้าจอ').click();await button('เข้าสู่ระบบ').waitFor();check(await panel('print').count()===0&&await panel('outbox').count()===0,'lock-removes-pending-evidence');if(mode==='OwnerChange'){await login({...setup,pin:'000001'},false);await button('สถานะระบบ').click();await settled();check((await page.getByLabel('พนักงานบนแถบหลัก').textContent()).includes('TEST-EMPLOYEE-B'),'new-pending-owner-shown')}}
 if(mode!=='Lock'){check((await page.locator('body').textContent()).includes('สถานะรวม: ยังไม่ทราบ'),'pending-counts-not-inferred-as-health');check(!(await page.locator('body').textContent()).includes('PRIVATE-INVALID'),'invalid-pending-input-not-rendered')}
 const commands=writes.slice(writeCount);check(commands.length===(['Lock','OwnerChange'].includes(mode)?1:0)&&commands.every(r=>new URL(r.url()).pathname===root+'session/end'),'no-pending-dispatch-retry-replay-or-device-command');check(reads.filter(r=>[print,outbox].includes(new URL(r.url()).pathname)).every(r=>r.postData()===null),'pending-reads-have-no-body-or-pin')
 check(fingerprint()===before&&extra()===extraBefore,'protected-business-print-outbox-registry-cancellation-sold-out-unchanged');result.State='Passed';result.Phase='completed';result.PendingWorkEvidenceInvariantsPreserved=true;result.HardwareFree=true
}
module.exports={execute}

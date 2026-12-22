function replayPage(next=false){return{schemaVersion:1,observedAt:'2026-11-01T09:30:00Z',summary:{pendingCount:2,leasedCount:0,unleasedCount:2,withRetriesCount:0},nextAfterSequence:next?null:'9007199254740993',items:[{recoveryId:next?'SYSTEM-RECOVERY-2':'SYSTEM-RECOVERY-1',outboxId:'SYSTEM-EVENT',expectedBranchSequence:next?'9007199254740994':'9007199254740993',receivedBranchSequence:'9007199254740995',requestId:'SYSTEM-REQUEST',tableSessionId:'SYSTEM-SESSION',action:'SubmitOrder',requestedAt:'2026-11-01T09:00:00Z',hasLease:false,retryCount:0,nextRetryAt:null,leaseExpiresAt:null,lastFailedAt:null,lastExpectedBranchSequence:null}]}}
function inventoryPage(next=false){return{schemaVersion:1,observedAt:'2026-11-01T09:30:00Z',totalCount:2,activeCount:1,nextAfterPrinterId:next?null:'SYSTEM-PRINTER-1',items:[{printerId:next?'SYSTEM-PRINTER-2':'SYSTEM-PRINTER-1',displayName:'Synthetic printer '+(next?'2':'1'),productionStationId:'Cashier',host:'fixture-printer.branch.test',port:9100,protocol:'RawTcpEscPos',compatibilityProfileId:'SYSTEM-PROFILE',manufacturer:'Synthetic',model:'Synthetic',productCode:null,firmwareVersion:null,paperWidthMillimeters:80,statusMode:'Unsupported',supportsCashDrawer:false,isActive:!next,updatedAt:'2026-11-01T08:00:00Z'}]}}
async function execute({page,setup,login,api,button,check,rows,fingerprint,result}){
 const root='/api/v1/ordering/',replay=root+'cloud-replay-status',inventory=root+'printer-inventory',reads=[],writes=[],mode=result.Case
 page.on('request',r=>{const path=new URL(r.url()).pathname;if(path.startsWith(root)){if(r.method()==='GET')reads.push(r);else writes.push(r)}})
 result.Phase='login';await login(setup,true);await page.getByRole('button',{name:/^A01/}).waitFor()
 for(const path of[replay,inventory]){const source=await api('GET',path);check(source?.status===200,'real-system-source-status');check(source.cache==='no-store','real-system-source-no-store')}
 const before=fingerprint(),extraNames=['cancellation_requests','cancellation_request_lines','cancellation_production_checks','cancellation_confirmations','branch_sold_out_overrides','branch_sold_out_audit'],extra=()=>JSON.stringify(extraNames.map(n=>[n,rows(n)])),extraBefore=extra(),writeCount=writes.length
 const panel=kind=>page.getByRole('region',{name:kind==='replay'?'คิวกู้คืน Sequence':'ทะเบียนเครื่องพิมพ์',exact:true}),targetKind=mode.startsWith('Inventory')?'inventory':'replay',target=targetKind==='replay'?replay:inventory
 async function settled(){await page.waitForFunction(()=>{const ids=['cloud-replay-title','printer-inventory-title'],b=[...document.querySelectorAll('button')].find(n=>n.textContent==='อ่านสถานะใหม่');return b&&!b.disabled&&ids.every(id=>{const p=document.getElementById(id)?.closest('section');return p&&p.getAttribute('aria-busy')==='false'})})}
 await button('สถานะระบบ').click();await settled();const count=reads.length
 const late=mode.endsWith('Late'),failure=mode.endsWith('Failure'),malformed=mode.endsWith('Malformed'),paging=mode.endsWith('Paging')||mode.endsWith('Loop'),empty=mode.endsWith('Empty')
 let release=()=>{},seen,delivered
 if(late||failure||malformed||paging||empty||mode==='PrivateFields'){
  let first=true,saw,done;seen=new Promise(r=>{saw=r});delivered=new Promise(r=>{done=r});const hold=new Promise(r=>{release=r})
  await page.route(url=>mode==='PrivateFields'?[replay,inventory].includes(url.pathname):url.pathname===target,async route=>{
   if(late&&!first)return route.continue();first=false
   if(failure)return route.fulfill({status:503,headers:{'cache-control':'no-store','content-type':'application/json'},body:'{}'})
   const url=new URL(route.request().url()),isReplay=url.pathname===replay,response=await route.fetch();let body=await response.json()
   if(malformed)body.observedAt='PRIVATE-INVALID'
   if(paging){const next=!!url.search;body=isReplay?replayPage(mode.endsWith('Loop')?false:next):inventoryPage(mode.endsWith('Loop')?false:next)}
   if(empty){body=isReplay?{schemaVersion:1,observedAt:body.observedAt,summary:{pendingCount:0,leasedCount:0,unleasedCount:0,withRetriesCount:0},items:[],nextAfterSequence:null}:{schemaVersion:1,observedAt:body.observedAt,totalCount:0,activeCount:0,items:[],nextAfterPrinterId:null}}
   if(mode==='PrivateFields'){body=isReplay?replayPage():inventoryPage();body.private='PRIVATE-SYSTEM-PAGE';body.items[0].token='PRIVATE-SYSTEM-PAGE';if(isReplay)body.summary.private='PRIVATE-SYSTEM-PAGE'}
   if(late){body.observedAt='2026-01-01T00:00:00Z';saw();await hold;try{await route.fulfill({response,body:JSON.stringify(body)})}catch{/* Superseded read was cancelled. */}finally{done()}return}
   return route.fulfill({response,body:JSON.stringify(body)})
  })
 }
 result.Phase='system-page-refresh'
 if(!['Current','Lock','OwnerChange'].includes(mode)){
  await button('อ่านสถานะใหม่').click()
  if(late){await seen;try{await page.waitForFunction(()=>{const b=[...document.querySelectorAll('button')].find(n=>n.textContent==='อ่านสถานะใหม่');return b&&!b.disabled});await button('อ่านสถานะใหม่').click();await settled()}finally{release();await delivered};check(await panel(targetKind).locator('time[datetime="2026-01-01T00:00:00Z"]').count()===0,'old-page-cannot-restore-after-refresh')}
  else await settled()
  const fresh=reads.slice(count);check(fresh.some(r=>new URL(r.url()).pathname===replay)&&fresh.some(r=>new URL(r.url()).pathname===inventory),'global-status-refresh-rereads-both-pages')
 }
 if(failure||malformed){check(await panel(targetKind).getByRole('alert').count()===1,'failed-or-malformed-page-is-unavailable');check(await panel(targetKind).getByRole('article').count()===0,'no-previous-actionable-rows');check(await panel(targetKind==='replay'?'inventory':'replay').getByRole('alert').count()===0,'other-source-remains-independent')}
 if(paging){const nextName=targetKind==='replay'?'คิวกู้คืนหน้าถัดไป':'ทะเบียนเครื่องพิมพ์หน้าถัดไป';await panel(targetKind).getByRole('button',{name:nextName,exact:true}).click();await settled();const request=reads.filter(r=>new URL(r.url()).pathname===target).at(-1),query=new URL(request.url()).searchParams;check(query.get(targetKind==='replay'?'afterSequence':'afterPrinterId')===(targetKind==='replay'?'9007199254740993':'SYSTEM-PRINTER-1'),'exact-source-cursor-forwarded');if(mode.endsWith('Loop')){check(await panel(targetKind).getByRole('alert').count()===1&&await panel(targetKind).getByRole('button',{name:nextName,exact:true}).count()===0,'loop-page-rejected-without-further-navigation')}else{check((await panel(targetKind).textContent()).includes(targetKind==='replay'?'SYSTEM-RECOVERY-2':'SYSTEM-PRINTER-2'),'advancing-page-visible');check((await panel(targetKind).textContent()).includes('หน้าที่ 2'),'page-number-advanced')}}
 if(empty)check((await panel(targetKind).textContent()).includes(targetKind==='replay'?'ไม่พบคำขอในหน้าที่อ่าน':'ไม่พบเครื่องพิมพ์ในหน้าที่อ่าน'),'observed-empty-distinct-from-unavailable')
 if(mode==='PrivateFields')check(!(await page.locator('body').textContent()).includes('PRIVATE-SYSTEM-PAGE'),'private-fields-not-rendered')
 if(mode==='Lock'||mode==='OwnerChange'){await button('ล็อกหน้าจอ').click();await button('เข้าสู่ระบบ').waitFor();check(await panel('replay').count()===0&&await panel('inventory').count()===0,'lock-removes-old-pages');if(mode==='OwnerChange'){await login({...setup,pin:'000001'},false);await button('สถานะระบบ').click();await settled();check((await page.getByLabel('พนักงานบนแถบหลัก').textContent()).includes('TEST-EMPLOYEE-B'),'new-owner-shown')}}
 if(mode!=='Lock'){check((await page.locator('body').textContent()).includes('สถานะรวม: ยังไม่ทราบ'),'no-inferred-overall-health');check(!(await page.locator('body').textContent()).includes('PRIVATE-INVALID'),'invalid-input-never-rendered')}
 const commands=writes.slice(writeCount);check(commands.length===(['Lock','OwnerChange'].includes(mode)?1:0)&&commands.every(r=>new URL(r.url()).pathname===root+'session/end'),'no-business-replay-profile-or-device-command');check(reads.filter(r=>[replay,inventory].includes(new URL(r.url()).pathname)).every(r=>r.postData()===null),'status-reads-have-no-body-or-pin')
 check(fingerprint()===before&&extra()===extraBefore,'protected-business-print-registry-cancellation-and-sold-out-unchanged');result.State='Passed';result.Phase='completed';result.SystemPageEvidenceInvariantsPreserved=true;result.HardwareFree=true
}
module.exports={execute}

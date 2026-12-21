async function execute({page,setup,login,api,button,check,rows,fingerprint,result}) {
 const path='/api/v1/ordering/print-attention',writes=[],reads=[]
 page.on('request',r=>{if(new URL(r.url()).pathname.startsWith('/api/v1/ordering/')){if(r.method()!=='GET')writes.push(r);if(new URL(r.url()).pathname===path)reads.push(r)}})
 result.Phase='login';await login(setup,true);await page.getByRole('button',{name:/^A01/}).waitFor()
 const source=await api('GET',path),original=source?.body?.items?.find(i=>i.purpose==='CancellationInspection'&&i.tableSessionId==='HOME-CANCELLATION-SESSION')
 check(source?.status===200,'real-source-http-'+source?.status);check(!!original,'real-original-inspection-job')
 const before=fingerprint(),cancelNames=['cancellation_requests','cancellation_request_lines','cancellation_request_reasons','cancellation_production_checks','cancellation_confirmations','cancellation_inspection_snapshots'],cancelState=()=>JSON.stringify(cancelNames.map(n=>[n,rows(n)])),cancelBefore=cancelState(),writeCount=writes.length
 const panel=()=>page.getByRole('region',{name:'งานพิมพ์ที่ต้องตรวจสอบ',exact:true}),target=()=>panel().getByRole('button',{name:'ตรวจงานพิมพ์ '+original.printJobId,exact:true}),article=()=>page.getByRole('article',{name:'งานพิมพ์ '+original.printJobId,exact:true}),aside=()=>page.getByRole('complementary',{name:'งานพิมพ์ต้นทาง',exact:true})
 let generation=0,release=()=>{},seen,delivered,readNumber=0
 if(!['Original','Generic','Lock','OwnerChange'].includes(result.Case)){
  let saw,done;seen=new Promise(r=>{saw=r});delivered=new Promise(r=>{done=r});const hold=new Promise(r=>{release=r})
  await page.route(url=>url.pathname===path,async route=>{
   readNumber++;const response=await route.fetch(),body={...source.body,items:[{...original}],totalCount:1,nextCursor:null},system=generation>0
   if(result.Case==='CountCap'){body.items=Array.from({length:8},(_,i)=>({...original,printJobId:i?'EXTRA-'+i:original.printJobId}));body.totalCount=8}
   if(result.Case==='Privacy')Object.assign(body.items[0],{private:'PRIVATE-PRINT-EXTRA',diagnostics:'PRIVATE-PRINT-EXTRA'})
   if(system&&result.Case==='Missing'){body.items=[];body.totalCount=0}
   if(system&&result.Case==='LinkMismatch')body.items[0].requestId='FOREIGN-REQUEST'
   if(system&&result.Case==='NextPage'&&!new URL(route.request().url()).searchParams.has('cursor')){body.items=[{...original,printJobId:'OTHER'}];body.totalCount=2;body.nextCursor='TEST-NEXT'}
   if(result.Case==='Malformed')body.items[0].attentionReason='INVALID'
   if(system&&result.Case==='Failure')return route.fulfill({status:503,contentType:'application/json',body:'{}'})
   const late=(result.Case==='LateHome'&&readNumber===1)||(result.Case==='LateSystem'&&readNumber===2)
   if(late){body.items[0].printJobId='STALE-PRINT-JOB';saw();await hold}
   try{await route.fulfill({response,status:200,body:JSON.stringify(body)})}catch{/* A superseded view cancels its read. */}finally{if(late)done()}
  })
 }
 result.Phase='home';await button('หน้าหลัก').click()
 if(result.Case==='Malformed'){await panel().getByText('อ่านจำนวนงานพิมพ์ไม่ได้',{exact:true}).waitFor();check(await panel().getByRole('button',{name:/^ตรวจงานพิมพ์ /}).count()===0,'invalid-proof-not-actionable')}
 else{
  if(result.Case==='LateHome'){await seen;await button('โต๊ะ').click();await button('หน้าหลัก').click();await target().waitFor();release();await delivered;check(!(await panel().textContent()).includes('STALE-PRINT-JOB'),'late-home-proof-not-restored')}
  await target().waitFor();check((await panel().textContent()).includes('ใบตรวจสอบการยกเลิก'),'correct-original-purpose-label')
  if(result.Case==='CountCap')check(await panel().getByRole('button',{name:/^ตรวจงานพิมพ์ /}).count()===6,'bounded-six-home-rows')
  if(result.Case==='Refresh'){const count=reads.length;await button('อ่านงานพิมพ์บนหน้าหลักใหม่').click();await target().waitFor();check(reads.length===count+1,'one-explicit-first-page-refresh')}
  if(result.Case==='Lock'){await button('ล็อกหน้าจอ').click();await button('เข้าสู่ระบบ').waitFor();check(await target().count()===0&&await aside().count()===0,'locked-view-hides-job-and-target');await login({...setup,pin:'000001'},false);await button('สถานะระบบ').click();await article().waitFor();check(await aside().count()===0,'new-operator-does-not-inherit-target')}
  else{
   generation++;result.Phase='system';if(result.Case==='Generic')await button('เปิดรายละเอียดงานพิมพ์').click();else await target().click()
   check(await page.getByRole('heading',{name:'งานพิมพ์ที่ต้องตรวจสอบ',exact:true}).evaluate(e=>e===document.activeElement),'system-print-heading-focused')
   if(result.Case==='LateSystem'){await seen;await button('หน้าหลัก').click();await target().click();await article().waitFor();release();await delivered;check(!(await page.getByRole('main').textContent()).includes('STALE-PRINT-JOB'),'late-system-proof-not-restored')}
   if(result.Case==='Failure'){await page.getByRole('alert').filter({hasText:'อ่านงานพิมพ์ไม่ได้'}).waitFor();check(await article().count()===0,'failed-read-hides-old-job')}
   else if(['Missing','LinkMismatch','NextPage'].includes(result.Case)){await page.getByText(/ไม่พบงานต้นทางที่ตรงกันในหน้าที่อ่าน/).waitFor();check(await article().count()===0,'missing-or-mismatched-target-not-substituted');if(result.Case==='NextPage'){const count=reads.length;await button('หน้าถัดไป').click();await article().waitFor();check(reads.length===count+1&&new URL(reads.at(-1).url()).searchParams.get('cursor')==='TEST-NEXT','one-explicit-cursor-read')}}
   else await article().waitFor()
   if(result.Case==='Generic')check(await aside().count()===0,'generic-details-have-no-target')
   else {check((await aside().textContent()).includes(original.printJobId)&&(await aside().textContent()).includes(original.tableSessionId),'original-job-session-reference-retained');if(result.Case==='Original'){await button('ดูงานพิมพ์ทั้งหมด').click();check(await aside().count()===0,'explicit-target-clear')}}
   if(result.Case==='OwnerChange'){await button('ล็อกหน้าจอ').click();await button('เข้าสู่ระบบ').waitFor();await login({...setup,pin:'000001'},false);await button('สถานะระบบ').click();await article().waitFor();check(await aside().count()===0,'operator-switch-clears-original-target')}
   if(result.Case==='Privacy')check(!(await page.getByRole('main').textContent()).includes('PRIVATE-PRINT-EXTRA'),'private-extra-never-rendered')
  }
 }
 const after=writes.slice(writeCount),revocation=['Lock','OwnerChange'].includes(result.Case)
 check(after.length===(revocation?1:0)&&after.every(r=>r.method()==='POST'&&new URL(r.url()).pathname==='/api/v1/ordering/session/end'),'read-only-navigation-with-only-explicit-lock-revocation')
 check(fingerprint()===before&&cancelState()===cancelBefore,'all-business-print-attempt-and-cancellation-state-unchanged')
 result.State='Passed';result.Phase='completed';result.HomePrintTargetInvariantsPreserved=true;result.HardwareFree=true
}
module.exports={execute}

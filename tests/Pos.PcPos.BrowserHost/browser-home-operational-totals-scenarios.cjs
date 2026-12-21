async function execute({page,setup,login,api,button,check,rows,fingerprint,result}) {
 const path='/api/v1/ordering/home/operational-totals',matcher=url=>url.pathname===path,writes=[]
 page.on('request',r=>{if(new URL(r.url()).pathname.startsWith('/api/v1/ordering/')&&r.method()!=='GET')writes.push(r)})
 result.Phase='login';await login(setup,true)
 const source=await api('GET',path);check(source?.status===200,'real-operational-source')
 const base=source.body,before=fingerprint(),protectedNames=['cash_sales','simulated_cash_receipt_jobs','store_lifecycle_commands','store_lifecycle_sessions','store_lifecycle_cash_snapshots','master_data_packages','master_data_table_registries','master_data_tables','print_attempts'],protectedState=()=>JSON.stringify(protectedNames.map(n=>[n,rows(n)])),protectedBefore=protectedState(),writeCount=writes.length
 const panel=()=>page.getByRole('region',{name:'ยอดรอชำระและจำนวนยกเลิก',exact:true}),refresh=()=>panel().getByRole('button',{name:'อ่านยอดรอชำระและจำนวนยกเลิกใหม่',exact:true}),cancelled=()=>panel().getByText('หน่วยที่ยืนยันยกเลิกวันนี้',{exact:true}).locator('..').locator('dd')
 const ready=()=>panel().locator('time').waitFor(),mode=result.Case;let release=()=>{},seen,delivered
 if(['Midnight','Precision','Scope','Failure','Malformed','LateRead'].includes(mode)){
  let first=true,saw,done;seen=new Promise(r=>{saw=r});delivered=new Promise(r=>{done=r});const held=new Promise(r=>{release=r})
  await page.route(matcher,async route=>{
   if(mode==='LateRead'&&!first)return route.continue();first=false
   if(mode==='Failure')return route.fulfill({status:503,contentType:'application/json',body:'{}'})
   const response=await route.fetch(),body=await response.json()
   if(mode==='Midnight'){body.asOf='2026-12-20T17:00:00Z';body.businessDate='2026-12-21'}
   if(mode==='Precision'){body.openedToday={tableCount:1,amount:'79228162514264337593543950335'};body.openedBeforeToday={tableCount:1,amount:'79228162514264337593543950335'};body.outstandingAmount='158456325028528675187087900670'}
   if(mode==='Scope')body.branchId='FOREIGN'
   if(mode==='Malformed')body.outstandingAmount='INVALID'
   if(mode==='LateRead'){body.confirmedCancelledQuantity=99999;saw();await held}
   try{await route.fulfill({response,body:JSON.stringify(body)})}catch{/* Superseded Home reads are cancelled. */}finally{if(mode==='LateRead')done()}
  })
 }
 result.Phase='home';await button('หน้าหลัก').click()
 if(mode==='LateRead'){await seen;await button('โต๊ะ').click();await button('หน้าหลัก').click();await ready();release();await delivered;check(await cancelled().textContent()!=='99,999','late-old-totals-not-restored')}
 if(['Scope','Failure','Malformed'].includes(mode)){await panel().getByText('อ่านยอดรอชำระและจำนวนยกเลิกไม่ได้ ยอดยังไม่ทราบ',{exact:true}).waitFor();check(await panel().locator('time').count()===0&&!(await panel().textContent()).includes('FOREIGN'),'unknown-not-partial-or-foreign');await page.unroute(matcher);await refresh().click()}
 await ready();check((await panel().textContent()).includes('Asia/Bangkok'),'branch-day-display')
 if(mode==='Empty')check(base.outstandingAmount==='0'&&base.openedToday.tableCount===0&&base.openedBeforeToday.tableCount===0,'real-empty-zero')
 if(mode==='Carryover')check(base.openedToday.tableCount===0&&base.openedBeforeToday.tableCount===1,'original-opening-day-not-new-order-date')
 if(mode==='Precision')check((await panel().textContent()).includes('158,456,325,028,528,675,187,087,900,670.00'),'exact-large-money-display')
 if(['Current','Pending','Rejected','ReadOnly'].includes(mode))check(await cancelled().textContent()===base.confirmedCancelledQuantity.toLocaleString('th-TH'),'unconfirmed-does-not-increase-existing-confirmed-total')
 if(['Confirmed','Rejected'].includes(mode)){
  result.Phase='explicit-action';const queue=page.getByRole('region',{name:'คำขอยกเลิกรายการ',exact:true})
  if(mode==='Confirmed'){await queue.getByLabel('ยังไม่เริ่ม',{exact:true}).fill('2');await queue.getByRole('button',{name:'ยืนยันการยกเลิก',exact:true}).click()}
  else {await queue.getByRole('button',{name:'ปฏิเสธคำขอยกเลิก',exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:'ยืนยันปฏิเสธคำขอ',exact:true}).click()}
  await queue.getByText('ไม่มีคำขอค้าง',{exact:true}).waitFor();await ready();await cancelled().filter({hasText:(base.confirmedCancelledQuantity+(mode==='Confirmed'?2:0)).toLocaleString('th-TH')}).waitFor();check(await cancelled().textContent()===(base.confirmedCancelledQuantity+(mode==='Confirmed'?2:0)).toLocaleString('th-TH'),'actual-confirmed-units-not-request-count');const actual=await api('GET',path);check(actual?.body.confirmedCancelledQuantity===(base.confirmedCancelledQuantity+(mode==='Confirmed'?2:0)),'branch-immutable-confirmation-count')
 }
 if(mode==='OwnerChange'){await button('ล็อกหน้าจอ').click();await button('เข้าสู่ระบบ').waitFor();check(await panel().count()===0,'lock-hides-financial-summary');await login({...setup,pin:'000001'},false);await button('หน้าหลัก').click();await ready();check(await cancelled().textContent()===base.confirmedCancelledQuantity.toLocaleString('th-TH'),'new-operator-fresh-branch-total')}
 if(mode==='ReadOnly'){check((await api('GET',path+'?branchId=FOREIGN'))?.status===400,'caller-cannot-override-summary-scope');await refresh().click();await ready()}
 const after=writes.slice(writeCount),action=['Confirmed','Rejected'].includes(mode),lock=mode==='OwnerChange'
 check(after.length===(action||lock?1:0),'no-implicit-command-or-retry');if(!action)check(fingerprint()===before,'read-lock-preserves-business-state')
 check(protectedState()===protectedBefore,'paid-cash-store-registry-and-physical-attempts-unchanged')
 result.State='Passed';result.Phase='completed';result.HomeOperationalTotalsInvariantsPreserved=true;result.HardwareFree=true
}
module.exports={execute}

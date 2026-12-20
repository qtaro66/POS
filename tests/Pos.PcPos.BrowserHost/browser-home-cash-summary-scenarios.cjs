async function execute({page,setup,login,api,button,check,rows,fingerprint,result,startHost,stopHost}){
 const path='/api/v1/ordering/home/cash-summary',reads=[],writes=[],cache=[]
 page.on('request',r=>{if(new URL(r.url()).pathname===path)reads.push(r);if(new URL(r.url()).pathname.startsWith('/api/v1/ordering/')&&r.method()!=='GET')writes.push(r)})
 page.on('response',r=>{if(new URL(r.url()).pathname===path&&r.headers()['cache-control']!=='no-store')cache.push(1)})
 result.Phase='login';await login(setup,true)
 if(result.Case==='BranchRestart'){await stopHost();setup=await startHost();check(!!setup,'host-restarted');await page.reload();await login(setup,false)}
 if(result.Case==='StaffIsolation'){await button('ล็อกหน้าจอ').click();await login({...setup,pin:'000001'},false)}
 const baseline=await api('GET',path);check(baseline?.status===200&&baseline.cache==='no-store','complete-original-summary-boundary')
 const saved=rows('cash_sales').map(r=>JSON.parse(r.result_json)).filter(r=>r.BusinessDate===baseline.body.businessDate),before=fingerprint(),writeCount=writes.length,attemptCount=rows('print_attempts').length
 check(baseline.body.receiptCount===saved.length,'all-same-day-captures-counted');check(baseline.body.appliedAmount===String(saved.reduce((a,r)=>a+r.AppliedAmount,0)),'original-fixture-applied-total')
 if(result.Case==='MultiShift')check(new Set(saved.map(r=>r.ShiftId)).size===2,'all-closed-and-current-shifts-counted')
 let release=()=>{},seen,delivered
 if(['Malformed','SourceFailure','LateRead','Midnight','Precision'].includes(result.Case)){
  let saw,done,first=true;seen=new Promise(r=>{saw=r});delivered=new Promise(r=>{done=r});const hold=new Promise(r=>{release=r})
  await page.route('**'+path,async route=>{
   if(result.Case==='LateRead'&&!first)return route.continue();first=false
   if(result.Case==='SourceFailure')return route.fulfill({status:503,headers:{'cache-control':'no-store','content-type':'application/json'},body:'{}'})
   const response=await route.fetch(),body=await response.json()
   if(result.Case==='Malformed')body.branchId='FOREIGN'
   if(result.Case==='Midnight')body.asOf=new Date(Date.parse(body.asOf)+86400000).toISOString()
   if(result.Case==='Precision'){body.appliedAmount='158456325028528675187087900670';body.tenderedAmount=body.appliedAmount;body.changeAmount='0'}
   if(result.Case==='LateRead'){body.appliedAmount='99999';body.tenderedAmount='99999';body.changeAmount='0';saw();await hold;try{await route.fulfill({response,body:JSON.stringify(body)})}catch{/* The superseded read is cancelled. */}finally{done()}return}
   return route.fulfill({response,body:JSON.stringify(body)})
  })
 }
 const panel=()=>page.getByRole('region',{name:'สรุปรับชำระเงินสดของสาขา',exact:true})
 result.Phase='summary';await button('หน้าหลัก').click()
 if(['Malformed','SourceFailure','Midnight'].includes(result.Case)){
  await panel().getByText('อ่านยอดเงินสดไม่ได้ ยอดยังไม่ทราบ',{exact:true}).waitFor();check((await panel().locator('dd').allTextContents()).every(v=>v==='ยังไม่ทราบ'),'invalid-evidence-never-zero-or-stale')
  await page.unroute('**'+path);await panel().getByRole('button',{name:'อ่านยอดเงินสดใหม่',exact:true}).click()
 }else if(result.Case==='LateRead'){
  await seen;await button('โต๊ะ').click();await button('หน้าหลัก').click();await panel().getByText(/วันธุรกิจ /).waitFor();release();await delivered
 }
 await panel().getByText(/วันธุรกิจ /).waitFor();check((await panel().locator('dd').first().textContent())===baseline.body.receiptCount.toLocaleString('th-TH'),'same-saved-receipt-count-shown')
 if(result.Case==='Precision')check((await panel().locator('dd').nth(1).textContent())==='158,456,325,028,528,675,187,087,900,670.00 บาท','exact-above-decimal-browser-display')
 else check((await panel().locator('dd').nth(1).textContent())===Number(baseline.body.appliedAmount).toLocaleString('th-TH',{minimumFractionDigits:2})+' บาท','original-integer-fixture-sum-shown')
 if(result.Case==='Empty')check(baseline.body.receiptCount===0&&baseline.body.appliedAmount==='0','genuine-empty-day-zero')
 if(result.Case==='Refresh'){const count=reads.length;await panel().getByRole('button',{name:'อ่านยอดเงินสดใหม่',exact:true}).click();await panel().getByText(/วันธุรกิจ /).waitFor();check(reads.length>count,'explicit-refresh-reads-branch')}
 if(result.Case==='Scope'){check(baseline.body.branchId===rows('cash_sales')[0].branch_id,'claims-own-the-read-branch');const r=await api('GET',path+'?branchId=OTHER');check(r?.status===400&&r.cache==='no-store','branch-cannot-be-overridden')}
 if(result.Case==='NoQuery')for(const suffix of ['?businessDate=2000-01-01','?pin=PRIVATE','?limit=1','?cursor=AAA']){const r=await api('GET',path+suffix);check(r?.status===400&&r.cache==='no-store'&&!JSON.stringify(r.body).includes('PRIVATE'),'no-query-or-private-value-echo')}
 if(result.Case==='ReadOnly'){const parallel=await Promise.all([api('GET',path),api('GET',path),api('GET',path)]);check(parallel.every(r=>r?.status===200&&r.body.receiptCount===baseline.body.receiptCount&&r.body.appliedAmount===baseline.body.appliedAmount),'concurrent-read-only-observations-agree')}
 check(reads.every(r=>r.method()==='GET'&&r.postData()===null),'only-get-no-body-or-pin');check(!cache.length,'all-summary-responses-no-store');check(writes.length===writeCount&&fingerprint()===before,'all-business-captures-and-registry-unchanged');check(rows('print_attempts').length===attemptCount,'no-physical-dispatch')
 result.State='Passed';result.Phase='completed';result.HomeCashSummaryInvariantsPreserved=true;result.HardwareFree=true
}
module.exports={execute}

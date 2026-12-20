async function execute({page,setup,login,api,button,check,rows,fingerprint,result,startHost,stopHost}) {
 const path='/api/v1/ordering/table-sessions',reads=[],writes=[],cache=[]
 page.on('request',r=>{if(new URL(r.url()).pathname===path)reads.push(r);if(new URL(r.url()).pathname.startsWith('/api/v1/ordering/')&&r.method()!=='GET')writes.push(r)})
 page.on('response',r=>{if(new URL(r.url()).pathname===path&&r.headers()['cache-control']!=='no-store')cache.push(1)})
 result.Phase='login';await login(setup,true)
 if(result.Case==='BranchRestart'){await stopHost();setup=await startHost();check(!!setup,'host-restarted');await page.reload();await login(setup,false)}
 if(result.Case==='StaffIsolation'){await button('ล็อกหน้าจอ').click();await login({...setup,pin:'000001'},false)}
 const source=await api('GET',path);check(source?.status===200&&source.cache==='no-store','existing-active-table-boundary')
 const original=source.body.sessions.find(s=>s.tableSessionId==='HOME-PAYMENT-SESSION'),before=fingerprint(),writeCount=writes.length
 check(result.Case==='Empty'?!original:original?.status==='PaymentPending','real-branch-pending-or-confirmed-empty')
 let release=()=>{},seen,delivered
 if(['Mixed','Malformed','SourceFailure','LateRead','StateChange','Privacy'].includes(result.Case)) {
  let first=true,saw,done;seen=new Promise(r=>{saw=r});delivered=new Promise(r=>{done=r});const hold=new Promise(r=>{release=r})
  await page.route('**'+path,async route=>{
   if(result.Case==='LateRead'&&!first)return route.continue();first=false
   if(result.Case==='SourceFailure')return route.fulfill({status:503,headers:{'cache-control':'no-store','content-type':'application/json'},body:'{}'})
   const response=await route.fetch(),value=await response.json(),row=value.sessions.find(s=>s.tableSessionId==='HOME-PAYMENT-SESSION')
   if(result.Case==='Mixed')value.sessions.push({...row,tableId:'A02',tableSessionId:'TRANSPORT-INPROGRESS',status:'PaymentInProgress'},{...row,tableId:'A03',tableSessionId:'TRANSPORT-PARTIAL',status:'PartiallyPaid'})
   if(result.Case==='Malformed')value.sessions.push({...row})
   if(result.Case==='StateChange'){row.status='Ordering';row.tableVersion++}
   if(result.Case==='Privacy'){row.private='PRIVATE-CANARY';row.expectedCash=987654321}
   if(result.Case==='LateRead'){row.tableId='STALE';saw();await hold;try{await route.fulfill({response,body:JSON.stringify(value)})}catch{/* Superseded employee read is cancelled. */}finally{done()}return}
   return route.fulfill({response,body:JSON.stringify(value)})
  })
 }
 const panel=()=>page.getByRole('region',{name:'งานชำระเงินค้าง',exact:true}),refresh=()=>panel().getByRole('button',{name:'อ่านงานชำระเงินใหม่',exact:true}).click()
 result.Phase='attention';await button('หน้าหลัก').click();result.Phase='initial-refresh';await refresh()
 if(['Malformed','SourceFailure'].includes(result.Case)) {
  await panel().getByText('อ่านงานชำระเงินไม่ได้ จำนวนยังไม่ทราบ',{exact:true}).waitFor();check((await panel().locator('dd').allTextContents()).every(v=>v==='ยังไม่ทราบ'),'unknown-not-zero')
  check(await panel().getByRole('button',{name:/^ตรวจโต๊ะ/}).count()===0,'unavailable-has-no-action-target');await page.unroute('**'+path);await refresh()
 } else if(result.Case==='LateRead') {
  await seen;check(await panel().getByRole('button',{name:/^ตรวจโต๊ะ/}).count()===0,'loading-hides-prior-target');await button('ล็อกหน้าจอ').click();await login({...setup,pin:'000001'},false);await button('หน้าหลัก').click();release();await delivered
 }
 const expected=result.Case==='Empty'||result.Case==='StateChange'?0:result.Case==='Mixed'?3:1
 result.Phase='observed-count';await panel().getByText(new RegExp('พบ '+expected+' โต๊ะในขั้นตอนชำระเงิน')).waitFor()
 check(JSON.stringify(await panel().locator('dd').allTextContents())===JSON.stringify(expected===3?['1','1','1']:[String(expected),'0','0']),'coherent-counts-from-single-active-snapshot')
 check(await panel().getByRole('button',{name:/^ตรวจโต๊ะ/}).count()===expected,'all-and-only-recorded-pending-targets')
 check(!(await panel().textContent()).includes('STALE')&&!(await panel().textContent()).includes('PRIVATE-CANARY')&&!(await panel().textContent()).includes('987654321'),'no-late-private-or-financial-projection')
 if(original&&expected!==0){check((await panel().textContent()).includes(original.tableSessionId),'original-session-identity');check((await panel().textContent()).includes('รุ่น '+original.tableVersion),'original-version')}
 if(result.Case==='Search'||result.Case==='Clear') {
  result.Phase='literal-filter';await panel().getByLabel('ค้นโต๊ะหรือรอบโต๊ะที่รอชำระ',{exact:true}).fill('%_');await panel().getByText('ไม่พบงานชำระเงินตามเงื่อนไข',{exact:true}).waitFor()
  check(await panel().getByText('ไม่มีโต๊ะในขั้นตอนชำระเงิน',{exact:true}).count()===0,'no-filter-match-not-empty-source')
  if(result.Case==='Clear'){result.Phase='clear-status-selection';await panel().getByRole('combobox').selectOption('PartiallyPaid');result.Phase='clear-filters';await panel().getByRole('button',{name:'ล้างตัวกรองงานชำระเงิน',exact:true}).click();check(await panel().getByLabel('ค้นโต๊ะหรือรอบโต๊ะที่รอชำระ',{exact:true}).inputValue()==='','clear-query');check(await panel().getByRole('combobox').inputValue()==='','clear-status')}
  else {await panel().getByLabel('ค้นโต๊ะหรือรอบโต๊ะที่รอชำระ',{exact:true}).fill(original.tableSessionId);await panel().getByText('แสดง 1 จาก 1 โต๊ะ',{exact:true}).waitFor();check(await panel().getByRole('button',{name:'ตรวจโต๊ะ A01',exact:true}).count()===1,'literal-original-session-search')}
 }
 if(result.Case==='Refresh'){const count=reads.length;await refresh();await panel().getByText(/พบ 1 โต๊ะในขั้นตอนชำระเงิน/).waitFor();check(reads.length>count,'refresh-reads-existing-branch-snapshot')}
 if(result.Case==='Navigation'){await panel().getByRole('button',{name:'ตรวจโต๊ะ A01',exact:true}).click();const main=page.getByRole('main',{name:'โต๊ะ',exact:true});await main.getByText('โต๊ะ: A01',{exact:true}).waitFor();check(await main.evaluate(n=>n===document.activeElement),'existing-shell-focus');check(await page.getByLabel('PIN',{exact:true}).count()===0,'navigation-does-not-issue-command-or-pin')}
 check(reads.every(r=>r.method()==='GET'&&r.postData()===null&&new URL(r.url()).search===''),'existing-get-only-no-query-or-pin');check(!cache.length,'all-active-reads-no-store')
 const after=writes.slice(writeCount)
 check(result.Case==='LateRead'?after.length===1&&new URL(after[0].url()).pathname==='/api/v1/ordering/session/end'&&after[0].method()==='POST':after.length===0,'no-business-commands-only-explicit-session-revocation')
 check(fingerprint()===before,'all-business-receipt-registry-fingerprints-unchanged')
 result.State='Passed';result.Phase='completed';result.HomePaymentAttentionInvariantsPreserved=true;result.HardwareFree=true
}
module.exports={execute}

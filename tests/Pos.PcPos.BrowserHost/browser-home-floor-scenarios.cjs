async function execute({ page, setup, login, api, button, check, rows, fingerprint, result, startHost, stopHost }) {
 const path='/api/v1/ordering/floor-plan',reads=[],writes=[],cache=[]
 page.on('request',r=>{if(new URL(r.url()).pathname===path)reads.push(r);if(new URL(r.url()).pathname.startsWith('/api/v1/ordering/')&&r.method()!=='GET')writes.push(r)})
 page.on('response',r=>{if(new URL(r.url()).pathname===path&&r.headers()['cache-control']!=='no-store')cache.push(1)})
 result.Phase='login';await login(setup,true)
 if(result.Case!=='Empty'){
  await button('เปิดโต๊ะ Browser table A01').click();await page.getByRole('button',{name:/^A01 /}).waitFor()
  await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='เปิดโต๊ะ Browser table A02'&&!b.disabled))
  await page.getByRole('region',{name:'ผังโต๊ะของสาขา',exact:true}).getByText(/ทะเบียนโต๊ะรุ่น TEST/).waitFor()
  check(rows('table_sessions').filter(r=>r.status==='Ordering').length===1,'real-branch-opened-session')
 }
 if(result.Case==='BranchRestart'){await stopHost();setup=await startHost();check(!!setup,'host-restarted');await page.reload();await login(setup,false)}
 if(result.Case==='StaffIsolation'){await button('ล็อกหน้าจอ').click();await login({...setup,pin:'000001'},false)}
 const before=fingerprint(),writeCount=writes.length,summary=()=>page.getByRole('region',{name:'สรุปผังโต๊ะของสาขา',exact:true}),roster=()=>page.getByRole('region',{name:'ผังโต๊ะของสาขา',exact:true})
 let release=()=>{},seen,delivered
 if(['Malformed','SourceFailure','LateRead'].includes(result.Case)){
  let saw,done,first=true;seen=new Promise(r=>{saw=r});delivered=new Promise(r=>{done=r});const hold=new Promise(r=>{release=r})
  await page.route('**'+path,async route=>{
   if(!first)return route.continue();first=false
   if(result.Case==='SourceFailure')return route.fulfill({status:503,headers:{'cache-control':'no-store','content-type':'application/json'},body:'{}'})
   const response=await route.fetch(),value=await response.json()
   if(result.Case==='Malformed'){value.tables[0].status='Unknown';return route.fulfill({response,body:JSON.stringify(value)})}
   value.masterDataVersion='STALE';saw();await hold;try{await route.fulfill({response,body:JSON.stringify(value)})}catch{/* The superseded Home read is aborted. */}finally{done()}
  })
 }
 result.Phase='home';await button('หน้าหลัก').click()
 if(['Malformed','SourceFailure'].includes(result.Case)){
  await summary().getByText('อ่านผังโต๊ะไม่ได้ จำนวนโต๊ะยังไม่ทราบ',{exact:true}).waitFor();check((await summary().locator('dd').allTextContents()).every(s=>s==='ยังไม่ทราบ'),'unavailable-not-zero');check(await summary().getByRole('button',{name:'ดูโต๊ะว่าง',exact:true}).count()===0,'unconfirmed-availability-not-actionable')
  await page.unroute('**'+path);await summary().getByRole('button',{name:'อ่านผังโต๊ะใหม่',exact:true}).click()
 }else if(result.Case==='LateRead'){
  await seen;await button('โต๊ะ').click();await roster().getByText(/ทะเบียนโต๊ะรุ่น TEST/).waitFor();await button('หน้าหลัก').click();await summary().getByText(/ทะเบียนโต๊ะรุ่น TEST/).waitFor();release();await delivered
 }
 await summary().getByText(/ทะเบียนโต๊ะรุ่น TEST/).waitFor();const expected=result.Case==='Empty'?['0','0','0','0','0']:['3','1','0','0','0']
 check(JSON.stringify(await summary().locator('dd').allTextContents())===JSON.stringify(expected),'coherent-complete-home-status-counts');check(await summary().getByText(/STALE/).count()===0,'late-source-cannot-restore-prior-snapshot')
 if(result.Case==='Refresh'){const count=reads.length;await summary().getByRole('button',{name:'อ่านผังโต๊ะใหม่',exact:true}).click();await summary().getByText(/ทะเบียนโต๊ะรุ่น TEST/).waitFor();check(reads.length>count,'explicit-home-refresh-reads-branch')}
 if(!['HomeCounts','Refresh','Malformed','SourceFailure','LateRead','BranchRestart','StaffIsolation'].includes(result.Case)){
  result.Phase='roster-navigation';await summary().getByRole('button',{name:result.Case==='Ordering'?'ดูกำลังสั่ง':'ดูโต๊ะว่าง',exact:true}).click();await roster().getByText(/ทะเบียนโต๊ะรุ่น TEST/).waitFor()
  const expectRows=async n=>{result.Phase='roster-count-'+n;await roster().getByText(new RegExp('พบ '+n+' จาก '+(result.Case==='Empty'?0:4)+' โต๊ะ')).waitFor();check(await roster().locator('.table-tile').count()===n,'filtered-recorded-roster-membership')}
  if(result.Case==='Empty')await expectRows(0)
  else if(result.Case==='Ordering')await expectRows(1)
  else if(result.Case==='Zone'){result.Phase='zone-filter';check(await roster().getByLabel('โซนของโต๊ะ').count()===1,'zone-filter-control');await roster().getByLabel('โซนของโต๊ะ').selectOption('zone:Other zone');await expectRows(1);check(await roster().getByText('Browser table A03',{exact:true}).count()===1,'exact-original-zone')}
  else if(result.Case==='Search'){await roster().getByLabel('ค้นรหัสหรือชื่อโต๊ะ',{exact:true}).fill('A03');await expectRows(1);await roster().getByLabel('ค้นรหัสหรือชื่อโต๊ะ',{exact:true}).fill('%_');await expectRows(0)}
  else if(result.Case==='Clear'){await roster().getByLabel('ค้นรหัสหรือชื่อโต๊ะ',{exact:true}).fill('A03');await expectRows(1);await roster().getByRole('button',{name:'ล้างตัวกรองผังโต๊ะ',exact:true}).click();await expectRows(4);check(await roster().getByLabel('ค้นรหัสหรือชื่อโต๊ะ',{exact:true}).inputValue()==='','explicit-clear-removes-search')}
  else if(result.Case==='Selection'){result.Phase='split-layout';const left=await roster().boundingBox(),right=await page.locator('#sent-order-panel').boundingBox();check(left&&right&&left.x+left.width<=right.x,'floor-plan-and-session-remain-split-view');await roster().getByLabel('สถานะในผังโต๊ะ').selectOption('Ordering');await expectRows(1);await page.getByRole('button',{name:/^A01 /}).click();await page.getByRole('button',{name:'เปิดหน้ารายการ',exact:true}).waitFor()}
  else await expectRows(3)
 }
 const plan=await api('GET',path);check(plan?.status===200&&plan.cache==='no-store','authenticated-floor-read-no-store');check(reads.every(r=>r.method()==='GET'&&r.postData()===null&&new URL(r.url()).search===''),'get-only-no-query-or-pin')
 check(!cache.length,'all-floor-reads-no-store');check(writes.length===writeCount&&fingerprint()===before,'complete-business-and-registry-fingerprints-unchanged');check(rows('print_attempts').length===0,'no-physical-dispatch')
 result.State='Passed';result.Phase='completed';result.HomeFloorPlanInvariantsPreserved=true;result.HardwareFree=true
}
module.exports={execute}

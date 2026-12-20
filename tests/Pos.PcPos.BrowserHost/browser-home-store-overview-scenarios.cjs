async function execute({page,setup,login,api,button,check,rows,fingerprint,result,startHost,stopHost}){
 const path='/api/v1/ordering/store-lifecycle/workspace',reads=[],writes=[],cache=[]
 page.on('request',r=>{if(new URL(r.url()).pathname===path)reads.push(r);if(new URL(r.url()).pathname.startsWith('/api/v1/ordering/')&&r.method()!=='GET')writes.push(r)})
 page.on('response',r=>{if(new URL(r.url()).pathname===path&&r.headers()['cache-control']!=='no-store')cache.push(1)})
 result.Phase='login';await login(setup,true)
 if(result.Case==='BranchRestart'){await stopHost();setup=await startHost();check(!!setup,'host-restarted');await page.reload();await login(setup,false)}
 if(result.Case==='StaffIsolation'){await button('ล็อกหน้าจอ').click();await login({...setup,pin:'000001'},false)}
 const baseline=await api('GET',path);check(baseline?.status===200&&baseline.cache==='no-store','original-workspace-boundary');const value=baseline.body,before=fingerprint(),writeCount=writes.length
 const labels={NotOpened:'ยังไม่มีการเปิดร้าน',Closed:'ร้านปิด',NoShift:'ร้านเปิด · ยังไม่มีกะที่เปิดอยู่',Active:'ร้านเปิด · กะเปิดอยู่'},expected=result.Case==='NotOpened'?'NotOpened':result.Case==='Closed'?'Closed':result.Case==='NoShift'?'NoShift':'Active'
 let release=()=>{},seen,delivered
 if(['Malformed','SourceFailure','LateRead','PreviousDay','Duration','Privacy'].includes(result.Case)){
  let saw,done,first=true;seen=new Promise(r=>{saw=r});delivered=new Promise(r=>{done=r});const hold=new Promise(r=>{release=r})
  await page.route('**'+path,async route=>{
   if(result.Case==='LateRead'&&!first)return route.continue();first=false
   if(result.Case==='SourceFailure')return route.fulfill({status:503,headers:{'cache-control':'no-store','content-type':'application/json'},body:'{}'})
   const response=await route.fetch(),v=await response.json()
   if(result.Case==='Malformed')v.current.activeShiftId='FOREIGN'
   if(result.Case==='Privacy'){v.private='PRIVATE-CANARY';v.current.openingCashAmount=987654321}
   if(result.Case==='PreviousDay'){const d=new Date(v.businessDate+'T12:00:00Z');d.setUTCDate(d.getUTCDate()-1);v.current.businessDate=d.toISOString().slice(0,10);v.stores=v.stores.filter(s=>s.storeSessionId!==v.current.storeSessionId)}
   if(result.Case==='Duration'){const store=v.stores.find(s=>s.storeSessionId===v.current.storeSessionId),shift=store.shifts.find(s=>s.shiftId===v.current.activeShiftId);v.asOf=new Date(Date.parse(shift.opened.occurredAt)-1000).toISOString()}
   if(result.Case==='LateRead'){v.current.activeShiftId='STALE';saw();await hold;try{await route.fulfill({response,body:JSON.stringify(v)})}catch{/* Superseded Home read is cancelled. */}finally{done()}return}
   return route.fulfill({response,body:JSON.stringify(v)})
  })
 }
 const panel=()=>page.getByRole('region',{name:'ภาพรวมร้านและกะ',exact:true})
 result.Phase='overview';await button('หน้าหลัก').click()
 if(['Malformed','SourceFailure'].includes(result.Case)){
  await panel().getByText('อ่านสถานะร้านและกะไม่ได้',{exact:true}).waitFor();check(await panel().getByText(labels.Active,{exact:true}).count()===0&&await panel().getByText(labels.Closed,{exact:true}).count()===0,'unknown-is-neither-open-nor-closed');await page.unroute('**'+path);await panel().getByRole('button',{name:'อ่านสถานะร้านและกะใหม่',exact:true}).click()
 }else if(result.Case==='LateRead'){
  await seen;await button('โต๊ะ').click();await button('หน้าหลัก').click();await panel().getByText(labels.Active,{exact:true}).waitFor();release();await delivered
 }
 await panel().getByText(labels[expected],{exact:true}).waitFor()
 const readField=async name=>panel().locator('dl > div').filter({has:page.getByText(name,{exact:true})}).locator('dd').textContent()
 if(result.Case!=='PreviousDay')check(await readField('จำนวนกะในวันธุรกิจที่อ่าน')===String(value.stores.reduce((n,s)=>n+s.shifts.length,0)),'all-today-shifts-counted')
 if(value.current){check(await readField('ร้านที่บันทึกล่าสุด')===value.current.storeSessionId,'original-store-identity');check(await readField('กะที่เปิดอยู่')===(value.current.activeShiftId||'ยังไม่มี'),'original-active-shift-identity')}
 if(result.Case==='PreviousDay'){check(await panel().getByText(/ซึ่งต่างจากวันธุรกิจที่อ่าน/).count()===1,'previous-day-state-not-inferred-away');check(await readField('ผู้เปิดกะ / เวลาเปิด')==='ไม่มีข้อมูลผู้เปิดในวันธุรกิจที่อ่าน','no-invented-old-opening-attribution')}
 if(result.Case==='Duration')check(await readField('ระยะเวลากะ ณ เวลาอ่าน')==='ยังไม่ทราบ','negative-clock-duration-is-unknown-not-status-change')
 if(result.Case==='Privacy')check(!(await panel().textContent()).includes('PRIVATE-CANARY')&&!(await panel().textContent()).includes('987654321'),'no-private-or-opening-cash-projection')
 if(result.Case==='Refresh'){const count=reads.length;await panel().getByRole('button',{name:'อ่านสถานะร้านและกะใหม่',exact:true}).click();await panel().getByText(labels[expected],{exact:true}).waitFor();check(reads.length>count,'explicit-refresh-reads-branch')}
 check(await panel().getByRole('textbox').count()===0&&await panel().getByLabel('PIN',{exact:true}).count()===0,'home-is-read-only-without-pin')
 if(result.Case==='Navigation'){await panel().getByRole('button',{name:'เปิดหน้าร้านและกะ',exact:true}).click();await page.getByRole('main',{name:'ร้านและกะ',exact:true}).waitFor();check(await page.getByLabel('PIN',{exact:true}).count()===0,'navigation-does-not-open-pin-or-command')}
 check(reads.every(r=>r.method()==='GET'&&r.postData()===null&&new URL(r.url()).search===''),'get-only-no-query-or-pin');check(!cache.length,'all-workspace-reads-no-store');check(writes.length===writeCount&&fingerprint()===before,'all-business-and-registry-fingerprints-unchanged')
 result.State='Passed';result.Phase='completed';result.HomeStoreOverviewInvariantsPreserved=true;result.HardwareFree=true
}
module.exports={execute}

async function execute({page,setup,login,api,button,check,rows,fingerprint,result}) {
 const root='/api/v1/ordering/manual-drawer/',mode=result.Case,kind=mode.startsWith('History')?'History':mode.startsWith('Request')?'Request':mode.startsWith('Delivery')?'Delivery':'Readiness'
 const labels={Readiness:'ความพร้อมลิ้นชักเงิน',History:'ประวัติคำขอลิ้นชักของเครื่องนี้',Delivery:'การส่งประวัติลิ้นชักไปส่วนกลาง',Request:'การส่งประวัติคำขอนี้ไปส่วนกลาง'},refresh={Readiness:'อ่านความพร้อมลิ้นชักใหม่',History:'อ่านประวัติคำขอลิ้นชักใหม่',Delivery:'อ่านสถานะส่งประวัติลิ้นชักใหม่',Request:'อ่านการส่งประวัติคำขอนี้ใหม่'},writes=[],reads=[]
 page.on('request',r=>{if(new URL(r.url()).pathname.startsWith('/api/v1/ordering/'))(r.method()==='GET'?reads:writes).push(r)})
 result.Phase='login';await login(setup,true);await page.getByRole('button',{name:/^A01/}).waitFor()
 const paths={Readiness:root+'readiness',History:root+'history',Delivery:root+'audit-delivery'}
 const first=await api('GET',paths.History+'?limit=20');check(first?.status===200&&first.cache==='no-store','real-history-source');check(first.body.items.length===20&&!!first.body.nextCursor,'real-paged-history')
 paths.Request=root+'requests/'+first.body.items[0].receipt.requestId+'/audit-delivery'
 for(const path of[paths.Readiness,paths.Delivery,paths.Request]){const response=await api('GET',path);check(response?.status===200&&response.cache==='no-store','real-private-get-source')}
 const panel=()=>page.getByRole('region',{name:labels[kind],exact:true}),extraNames=['manual_drawer_events','manual_drawer_requests','manual_drawer_audit','manual_drawer_sync_outbox','manual_drawer_delivery','cancellation_requests','cancellation_request_lines','cancellation_confirmations','branch_sold_out_overrides','branch_sold_out_audit'],extra=()=>JSON.stringify(extraNames.map(n=>[n,rows(n)])),before=fingerprint(),extraBefore=extra(),writeCount=writes.length
 const later=mode==='HistoryPageTimeout',filter=mode==='HistoryFilter',refreshing=mode.endsWith('Refresh'),leave=mode.endsWith('Leave'),lock=mode.endsWith('Lock'),path=paths[kind]
 let release=()=>{},seen,delivered,saw,done,held=false,requests=0
 if(mode!=='ReadOnly') {
  seen=new Promise(r=>{saw=r});delivered=new Promise(r=>{done=r});const hold=new Promise(r=>{release=r})
  await page.route(url=>url.pathname===path,async route=>{
   requests++;const url=new URL(route.request().url())
   if(held||later&&!url.searchParams.has('cursor')||refreshing&&requests===1)return route.continue()
   held=true;const response=await route.fetch();check(response.status()===200&&response.headers()['cache-control']==='no-store','held-real-no-store-source');const body=await response.text();saw()
   await hold;try{await route.fulfill({status:200,headers:{'cache-control':'no-store','content-type':'application/json'},body})}catch{/* A disposed or timed-out read may discard its held response. */}finally{done()}
  })
 }
 result.Phase='drawer-recovery';await button('สถานะระบบ').click()
 if(kind==='Request'){await page.getByTestId('manual-drawer-history-item').first().waitFor();await page.getByTestId('manual-drawer-history-item').first().getByRole('button',{name:'ดูลำดับสถานะคำขอนี้',exact:true}).click()}
 const settled=()=>panel().evaluate(e=>e.getAttribute('aria-busy')==='false')
 async function waitReady(){await panel().waitFor();await page.waitForFunction(label=>Array.from(document.querySelectorAll('section')).some(e=>e.getAttribute('aria-label')===label&&e.getAttribute('aria-busy')==='false'),labels[kind]);check(await panel().getByRole('alert').count()===0,'drawer-read-recovered')}
 if(mode==='ReadOnly') {await waitReady();check(await settled(),'read-only-settled')}
 else {
  if(later){await waitReady();await panel().getByRole('button',{name:'อ่านคำขอลิ้นชักเพิ่มเติม',exact:true}).click()}
  if(refreshing){await waitReady();await panel().getByRole('button',{name:refresh[kind],exact:true}).click()}
  await seen
  if(leave||lock){
   try{await button(lock?'ล็อกหน้าจอ':'โต๊ะ').click();if(lock)await button('เข้าสู่ระบบ').waitFor();else await page.getByRole('button',{name:/^A01/}).waitFor();check(await panel().count()===0,'drawer-disposed-view-hidden')}finally{release();await delivered}
   if(!lock){await button('สถานะระบบ').click();if(kind==='Request'){await page.getByTestId('manual-drawer-history-item').first().waitFor();await page.getByTestId('manual-drawer-history-item').first().getByRole('button',{name:'ดูลำดับสถานะคำขอนี้',exact:true}).click()}await waitReady()}
  }else if(filter){
   try{await panel().getByRole('combobox',{name:'สถานะคำสั่งลิ้นชัก',exact:true}).selectOption('Unknown');await waitReady();check(await panel().getByTestId('manual-drawer-history-item').count()===20,'replacement-filter-has-own-page')}finally{release();await delivered}
   check(requests===2,'filter-cancels-with-one-new-read');check(await panel().getByRole('combobox',{name:'สถานะคำสั่งลิ้นชัก'}).inputValue()==='Unknown','late-history-cannot-reset-filter')
  }else{
   try{await panel().getByRole('alert').waitFor();check(requests===(later||refreshing?2:1),'drawer-timeout-no-retry');check(await panel().locator('time').count()===0,'drawer-timeout-no-previous-evidence');check(await panel().getByTestId('manual-drawer-history-item').count()===0,'drawer-timeout-no-previous-rows');check(await panel().getByRole('button',{name:'อ่านคำขอลิ้นชักเพิ่มเติม',exact:true}).count()===0,'drawer-timeout-no-next-page')}finally{release();await delivered}
   await panel().getByRole('button',{name:refresh[kind],exact:true}).click();await waitReady();check(requests===(later||refreshing?3:2),'one-explicit-drawer-recovery-read')
   if(kind==='History'){check(await panel().getByTestId('manual-drawer-history-item').count()===20,'history-recovery-page-one');const query=new URL(reads.filter(r=>new URL(r.url()).pathname===path).at(-1).url()).searchParams;check(!query.has('cursor'),'history-recovery-no-stale-cursor')}
  }
 }
 if(!lock){check(await page.getByRole('button',{name:'🔒 เปิดลิ้นชักด้วยตนเอง',exact:true}).isDisabled(),'drawer-command-still-disabled');check((await page.locator('body').textContent()).includes('Unknown'),'drawer-hardware-stays-unknown');check(await panel().locator('input[type=password]').count()===0,'drawer-read-has-no-pin')}
 const commands=writes.slice(writeCount);check(commands.length===(lock?1:0)&&commands.every(r=>new URL(r.url()).pathname==='/api/v1/ordering/session/end'),'drawer-read-no-device-or-business-command');check(reads.filter(r=>new URL(r.url()).pathname.startsWith(root)).every(r=>r.postData()===null),'drawer-read-no-body')
 check(fingerprint()===before&&extra()===extraBefore,'drawer-business-audit-publication-ledgers-unchanged');result.State='Passed';result.Phase='completed';result.DrawerReadRecoveryInvariantsPreserved=true;result.HardwareFree=true
}
module.exports={execute}

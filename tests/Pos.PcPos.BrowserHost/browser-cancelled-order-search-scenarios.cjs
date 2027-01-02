const { findBillItems } = require('./browser-history-item-finder.cjs')
const { traceBillLine } = require('./browser-bill-line-trace.cjs')
async function execute({ page, setup, login, api, button, check, rows, fingerprint, result, startHost, stopHost }) {
 const id='11111111-2222-4333-8444-555555555555',path='/api/v1/ordering/transaction-history/cancelled-bills/'+id+'/production-orders',reads=[],writes=[],cache=[]
 const panel=()=>page.getByRole('region',{name:'ออร์เดอร์ต้นฉบับของบิลยกเลิก',exact:true}), entries=()=>panel().locator('.cancelled-bill-orders-list > li')
 page.on('request',r=>{if(new URL(r.url()).pathname===path)reads.push(r);if(r.method()!=='GET')writes.push(r)});page.on('response',r=>{if(new URL(r.url()).pathname===path&&r.headers()['cache-control']!=='no-store')cache.push(1)})
 result.Phase='login';await login(setup,true)
 if(result.Case==='BranchRestart'){await stopHost();setup=await startHost();check(!!setup,'host-restarted');await page.reload();await login(setup,false)}
 if(result.Case==='StaffIsolation'){await button('ล็อกหน้าจอ').click();await login({...setup,pin:'000001'},false)}
 const source=rows('production_order_snapshots'), target=source[0], payload=JSON.parse(target.content_json), normal=['Paging','LatePage'].includes(result.Case)?23:3
 check(source.length===normal,'real-original-snapshot-count')
 const fields={orderBatchId:target.order_batch_id,orderLineId:payload.lines[0].orderLineId,productionStationId:target.production_station_id},labels={orderBatchId:'ชุดออร์เดอร์เดิมของบิลยกเลิก',orderLineId:'รหัสรายการเดิมของบิลยกเลิก',productionStationId:'สถานีผลิตเดิมของบิลยกเลิก'}
 let release=()=>{},observed,delivered
 if(['Malformed','SourceFailure','LateRead','LatePage'].includes(result.Case)){
  let saw,done,held=false;observed=new Promise(r=>{saw=r});delivered=new Promise(r=>{done=r});const hold=new Promise(r=>{release=r})
  await page.route('**'+path+'?*',async route=>{
   const url=new URL(route.request().url());if(!Object.keys(fields).some(k=>url.searchParams.has(k)))return route.continue()
   if(result.Case==='SourceFailure')return route.fulfill({status:503,headers:{'content-type':'application/json','cache-control':'no-store'},body:'{}'})
   if(result.Case==='LatePage'&&!url.searchParams.has('cursor')||held)return route.continue()
   const response=await route.fetch(),value=await response.json()
   if(result.Case==='Malformed'){value.criteria.productionStationId='FOREIGN';return route.fulfill({response,body:JSON.stringify(value)})}
   held=true;saw();await hold;try{await route.fulfill({response,body:JSON.stringify(value)})}catch{/* Superseded query requests are cancelled. */}finally{done()}
  })
 }
 result.Phase='orders';const before=fingerprint(),writeCount=writes.length
 await button('ประวัติธุรกรรม').click();await button('ดูบิลยกเลิก '+id).click();await panel().waitFor()
 const waitCount=async n=>{await page.waitForFunction(expected=>{const root=document.querySelector('section[aria-label="ออร์เดอร์ต้นฉบับของบิลยกเลิก"]');return root?.querySelector('div[aria-busy="false"]')&&!root.querySelector('[role="alert"]')&&root.querySelectorAll('.cancelled-bill-orders-list > li').length===expected},n);check(await entries().count()===n,'expected-original-order-membership')}
 await waitCount(Math.min(normal,20))
 const apply=async q=>{for(const [key,label]of Object.entries(labels))await panel().getByLabel(label,{exact:true}).fill(q[key]||'');await panel().getByRole('button',{name:'ค้นหาออร์เดอร์บิลยกเลิก',exact:true}).click()}
 if(result.Case==='Batch'){await apply({orderBatchId:fields.orderBatchId});await waitCount(1)}
 else if(result.Case==='Line'){
  await apply({orderLineId:fields.orderLineId});await waitCount(1)
  await panel().getByRole('button',{name:'ล้างตัวกรองออร์เดอร์บิลยกเลิก',exact:true}).click()
  await waitCount(3)
  const detail=page.getByRole('region',{name:'รายละเอียดบิลยกเลิก',exact:true})
  const origin=detail.getByText('รหัส '+fields.orderLineId+' ·').locator('..').getByRole('button',{name:'ดูข้อมูลตอนส่งรายการนี้',exact:true})
  const count=reads.length
  await panel().getByLabel(labels.productionStationId).fill('DRAFT')
  await origin.press('Enter')
  await waitCount(1)
  const params=new URL(reads.at(-1).url()).searchParams
  check(reads.length===count+1&&params.get('orderLineId')===fields.orderLineId&&!params.has('productionStationId')&&!params.has('orderBatchId'),'exact-recorded-line-only')
  check(await panel().locator('h4').first().evaluate(el=>document.activeElement===el),'linked-cancelled-order-focus')
  await entries().first().getByRole('button').press('Enter')
  const order=panel().getByRole('region',{name:'รายละเอียดออร์เดอร์บิลยกเลิก',exact:true})
  const jump=order.getByRole('button',{name:'ไปยังรายการที่ค้นหา',exact:true})
  await jump.waitFor()
  await require('./history-navigation-checks.cjs').checkLongHistoryFilter({
    input: panel().getByLabel(labels.orderLineId), value: 'L'.repeat(257),
    submit: panel().getByRole('button', { name: 'ค้นหาออร์เดอร์บิลยกเลิก', exact: true }), check, name: 'cancelled-order-line',
  })
  await panel().getByLabel(labels.orderLineId).fill('NOT-APPLIED')
  await jump.press('Enter')
  const mark=order.getByText('ตรงกับรหัสรายการที่ค้นหา',{exact:true}).locator('..')
  check(await mark.evaluate(el=>document.activeElement===el)&&
   (await mark.innerText()).includes('รหัสรายการ '+fields.orderLineId+' ·'),'linked-order-retains-applied-line')
  await findBillItems({ page, detail, check, line: fields.orderLineId, cancelled: true })
  await traceBillLine({ page, root: mark, line: fields.orderLineId, source: 'order', check, cancelled: true })
  check(await detail.getByRole('searchbox', { name: 'ค้นหารายการในบิลยกเลิก' }).inputValue() === 'NO-MATCH', 'bill-finder-retains-no-match-during-link')
  check(await panel().getByLabel(labels.orderLineId).inputValue()==='NOT-APPLIED','bill-link-keeps-unapplied-filter')
  await mark.getByRole('button',{name:'กลับไปยังตัวเลือกรายการ'}).press('Enter')
  check(await jump.evaluate(el=>document.activeElement===el),'cancelled-order-return-to-controls')
  check(await order.locator(':scope > ol > li').count()===payload.lines.length,'whole-original-remains-visible')
  await panel().getByRole('button',{name:'คืนค่าตัวกรองออร์เดอร์บิลยกเลิกที่ใช้ค้นหา'}).press('Enter')
  check(await panel().getByLabel(labels.orderLineId).inputValue()===fields.orderLineId,'restored-line')
  await panel().getByRole('button',{name:'กลับไปยังรายการต้นทาง'}).press('Enter')
  check(await origin.evaluate(el=>document.activeElement===el)&&reads.length===count+1,'return-to-cancelled-item-without-search')
 }
 else if(result.Case==='Combined'){await apply(fields);await waitCount(1)}
 else if(result.Case==='Clear'){await apply(fields);await waitCount(1);await panel().getByRole('button',{name:'ล้างตัวกรองออร์เดอร์บิลยกเลิก',exact:true}).click();await waitCount(3);for(const label of Object.values(labels))check(await panel().getByLabel(label,{exact:true}).inputValue()==='','clear-removes-every-filter')}
 else if(result.Case==='Empty'){await apply({orderLineId:'MISSING'});await waitCount(0)}
 else{
  await apply({productionStationId:fields.productionStationId})
  if(['Malformed','SourceFailure'].includes(result.Case)){await panel().getByRole('alert').waitFor();check(await entries().count()===0,'unconfirmed-filter-source-never-broadens');await page.unroute('**'+path+'?*');await panel().getByRole('button',{name:'อ่านออร์เดอร์เดิมใหม่',exact:true}).click();await waitCount(3)}
  else if(result.Case==='LateRead'){await observed;await apply({orderBatchId:fields.orderBatchId});await waitCount(1);release();await delivered;await waitCount(1)}
  else{
   await waitCount(Math.min(normal,20))
   if(['Paging','LatePage'].includes(result.Case)){
    await panel().getByRole('button',{name:'อ่านออร์เดอร์เพิ่มเติม',exact:true}).click()
    if(result.Case==='LatePage'){await observed;await apply({orderBatchId:fields.orderBatchId});await waitCount(1);release();await delivered;await waitCount(1)}
    else{await waitCount(23);check(new URL(reads.find(r=>new URL(r.url()).searchParams.has('cursor')).url()).searchParams.get('productionStationId')===fields.productionStationId,'continuation-keeps-original-filter')}
   }
  }
 }
 const legacy=await api('GET',path+'?limit=1');check(legacy.status===200&&legacy.cache==='no-store'&&!Object.hasOwn(legacy.body,'criteria'),'legacy-unfiltered-root-shape')
 if(result.Case==='QueryIsolation'){
  const params=new URLSearchParams({limit:'1',productionStationId:fields.productionStationId}),first=await api('GET',path+'?'+params);check(first.status===200&&first.body.nextCursor&&first.body.criteria.productionStationId===fields.productionStationId,'filtered-cursor-source')
  const changed=await api('GET',path+'?'+params+'&orderBatchId=MISSING&cursor='+first.body.nextCursor);check(changed.status===400,'changed-query-cannot-continue')
  const duplicate=await api('GET',path+'?orderBatchId=A&orderBatchId=B');check(duplicate.status===400,'duplicate-query-rejected')
 }
 check(reads.every(r=>r.method()==='GET'&&r.postData()===null&&!new URL(r.url()).searchParams.has('pin'))&&!cache.length&&await page.locator('input[type=password]').count()===0,'get-only-no-body-pin-no-store')
 check(fingerprint()===before&&writes.length===writeCount&&rows('print_attempts').length===0&&rows('manual_drawer_events').length===0,'search-does-not-write-or-dispatch')
 result.State='Passed';result.Phase='completed';result.CancelledOrderSearchInvariantsPreserved=true;result.HardwareFree=true
}
module.exports={execute}

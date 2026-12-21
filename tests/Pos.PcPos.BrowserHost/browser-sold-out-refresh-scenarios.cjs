async function execute({page,setup,login,api,button,check,rows,result,panel,command,writes,writeCount,auditCount}) {
 const path='/api/v1/ordering/sold-out',matcher=url=>url.pathname===path,reads=[]
 page.on('request',r=>{if(new URL(r.url()).pathname===path&&r.method()==='GET')reads.push(r)})
 const expected={delta:0,commands:0,revokes:0,finalSoldOut:1}
 async function settled(){await page.waitForFunction(()=>{
  const p=document.getElementById('home-sold-out-title')?.closest('section'),b=[...document.querySelectorAll('button')].find(n=>n.textContent==='อ่านสรุปหน้าหลักใหม่')
  return p&&b&&!b.disabled&&!p.textContent.includes('กำลังอ่านรายการ Sold Out')
 })}
 async function refresh(){await button('อ่านสรุปหน้าหลักใหม่').click();await settled();check(reads.length>0,'primary-home-rereads-sold-out')}
 await settled();result.Phase='home-sold-out-refresh'
 if(result.Case==='HomeRefresh'){
  const changed=await api('POST',command,{operationId:require('node:crypto').randomUUID(),sellableItemId:'ITEM-1',expectedSoldOut:true,soldOut:false});check(changed?.status===200&&changed.body.outcome==='Applied','real-other-branch-action-clears-override');expected.delta=1;expected.commands=1;expected.finalSoldOut=0
  check((await panel().textContent()).includes('ทั้งหมด 1 รายการ'),'old-page-remains-until-explicit-refresh');await refresh();await panel().getByText('ทั้งหมด 0 รายการ',{exact:true}).waitFor();check(await panel().getByRole('button',{name:/^ยกเลิก Sold Out /}).count()===0,'home-refresh-observes-real-cleared-override')
 }else if(result.Case==='HomeFailure'||result.Case==='HomeTableFailure'){
  const target=result.Case==='HomeFailure'?matcher:url=>url.pathname==='/api/v1/ordering/table-sessions'
  await page.route(target,route=>route.fulfill({status:503,headers:{'cache-control':'no-store','content-type':'application/json'},body:'{}'}));await refresh()
  if(result.Case==='HomeFailure')check((await panel().textContent()).includes('อ่านรายการ Sold Out ไม่ได้')&&!(await panel().textContent()).includes('ทั้งหมด 0 รายการ'),'failed-refresh-is-unknown-not-old-or-zero')
  else {await panel().getByText('ทั้งหมด 1 รายการ',{exact:true}).waitFor();check(await page.getByText('อ่านงานชำระเงินไม่ได้ จำนวนยังไม่ทราบ',{exact:true}).count()===1,'table-failure-does-not-block-sold-out-observation')}
 }else if(result.Case==='HomeDraft'){
  const search=panel().getByLabel('ชื่อเมนูหรือรหัสสินค้า'),draft=panel().getByLabel('รหัสสินค้าที่จะตั้ง Sold Out')
  await search.fill('ITEM-1');await panel().getByRole('button',{name:'ค้นหา Sold Out',exact:true}).click();await panel().getByText('พบ 1 รายการ',{exact:true}).waitFor();await search.fill('UNSUBMITTED SEARCH');await draft.fill('UNSENT ITEM');await refresh()
  check(await search.inputValue()==='UNSUBMITTED SEARCH'&&await draft.inputValue()==='UNSENT ITEM','home-refresh-preserves-unsubmitted-drafts');check(reads.every(r=>new URL(r.url()).searchParams.get('search')==='ITEM-1'),'refresh-keeps-applied-search-not-draft');check(await panel().getByRole('button',{name:/^ยกเลิก Sold Out /}).count()===1,'expanded-adjustment-controls-retained')
 }else if(result.Case==='HomeLate'){
  let first=true,release,saw,done;const hold=new Promise(r=>{release=r}),seen=new Promise(r=>{saw=r}),delivered=new Promise(r=>{done=r})
  await page.route(matcher,async route=>{if(!first)return route.continue();first=false;const response=await route.fetch(),body=await response.json();body.items[0].displayName='STALE-HOME-SOLD-OUT';saw();await hold;try{await route.fulfill({response,body:JSON.stringify(body)})}catch{/* Superseded read was aborted. */}finally{done()}})
  await panel().getByRole('button',{name:'อ่านรายการ Sold Out ใหม่',exact:true}).click();await seen;try{await refresh()}finally{release();await delivered}check(!(await panel().textContent()).includes('STALE-HOME-SOLD-OUT'),'same-reader-old-observation-cannot-restore-page')
 }else if(result.Case==='HomeBusy'||result.Case==='HomeUnknown'){
  let first=true,release=()=>{},saw,done;const hold=new Promise(r=>{release=r}),seen=new Promise(r=>{saw=r}),delivered=new Promise(r=>{done=r})
  await page.route('**'+command,async route=>{if(!first)return route.continue();first=false;const response=await route.fetch();saw();if(result.Case==='HomeBusy'){await hold;try{await route.fulfill({response})}finally{done()}}else return route.fulfill({status:503,headers:{'cache-control':'no-store','content-type':'application/json'},body:'{}'})})
  await panel().getByLabel('รหัสสินค้าที่จะตั้ง Sold Out').fill('ITEM-1');await panel().getByRole('button',{name:'ตั้ง Sold Out',exact:true}).click();await seen;expected.delta=1;expected.commands=result.Case==='HomeUnknown'?2:1
  if(result.Case==='HomeUnknown')await panel().getByRole('button',{name:'ลองคำขอเดิมอีกครั้ง',exact:true}).waitFor()
  try{await refresh();check(rows('branch_sold_out_audit').length===auditCount+1,'committed-adjustment-once-before-refresh');check(writes.slice(writeCount).filter(r=>new URL(r.url()).pathname===command).length===1,'home-refresh-does-not-resubmit-adjustment');check(await panel().getByRole('button',{name:'ตั้ง Sold Out',exact:true}).isDisabled(),'read-refresh-retains-adjustment-mutex')}finally{if(result.Case==='HomeBusy'){release();await delivered}}
  if(result.Case==='HomeBusy')await panel().getByText('บันทึก Sold Out แล้ว',{exact:true}).waitFor()
  else {await panel().getByRole('button',{name:'ลองคำขอเดิมอีกครั้ง',exact:true}).click();await panel().getByText('ระบบเคยบันทึกคำขอนี้แล้ว',{exact:true}).waitFor()}
 }else if(result.Case==='HomeOwner'){
  await panel().getByLabel('รหัสสินค้าที่จะตั้ง Sold Out').fill('OLD-DRAFT');await refresh();await button('ล็อกหน้าจอ').click();await button('เข้าสู่ระบบ').waitFor();check(await panel().count()===0,'lock-removes-refreshed-old-owner');await login({...setup,pin:'000001'},false);await button('หน้าหลัก').click();await panel().getByText('ทั้งหมด 1 รายการ',{exact:true}).waitFor();check(await panel().getByLabel('รหัสสินค้าที่จะตั้ง Sold Out').count()===0,'new-owner-has-no-old-expanded-draft');expected.revokes=1
 }else throw new Error('Unknown Home Sold Out scenario.')
 return expected
}
module.exports={execute}

async function execute({page,setup,login,api,button,check,rows,fingerprint,result,startHost,stopHost}) {
 const path='/api/v1/ordering/sold-out',command=path+'/adjustments',writes=[]
 page.on('request',r=>{if(new URL(r.url()).pathname.startsWith('/api/v1/ordering/')&&r.method()!=='GET')writes.push(r)})
 result.Phase='login';await login(setup,true)
 const empty=['Set','UnknownRetry','HomeBusy','HomeUnknown'].includes(result.Case)
 if(!empty){const seed=await api('POST',command,{operationId:require('node:crypto').randomUUID(),sellableItemId:'ITEM-1',expectedSoldOut:false,soldOut:true});check(seed?.status===200&&seed.body.outcome==='Applied','real-branch-sold-out-setup')}
 if(result.Case==='BranchRestart'){await stopHost();setup=await startHost();check(!!setup,'host-restarted');await page.reload();await login(setup,false)}
 const source=await api('GET',path+'?search=&offset=0');check(source?.status===200&&source.cache==='no-store'&&source.body.totalCount===(empty?0:1),'original-branch-page')
 const before=fingerprint(),writeCount=writes.length,auditCount=rows('branch_sold_out_audit').length,soldBefore=JSON.stringify([rows('branch_sold_out_overrides'),rows('branch_sold_out_audit')])
 const panel=()=>page.getByRole('region',{name:'รายการ Sold Out ของสาขา',exact:true}),expand=()=>panel().getByRole('button',{name:'ดูรายการ Sold Out ทั้งหมด',exact:true}).click()
 const clear=()=>panel().getByRole('button',{name:/^ยกเลิก Sold Out /}),confirm=()=>page.getByRole('dialog',{name:'ยืนยันการยกเลิก Sold Out',exact:true})
 const matcher=url=>url.pathname===path;let release=()=>{},seen,delivered
 if(['Malformed','SourceFailure','LateRead'].includes(result.Case)){
  let first=true,saw,done;seen=new Promise(r=>{saw=r});delivered=new Promise(r=>{done=r});const hold=new Promise(r=>{release=r})
  await page.route(matcher,async route=>{
   if(result.Case==='LateRead'&&!first)return route.continue();first=false
   if(result.Case==='SourceFailure')return route.fulfill({status:503,headers:{'cache-control':'no-store','content-type':'application/json'},body:'{}'})
   const response=await route.fetch(),body=await response.json()
   if(result.Case==='Malformed')body.items[0].changedByEmployeeId=''
   if(result.Case==='LateRead'){body.items[0].displayName='STALE';saw();await hold;try{await route.fulfill({response,body:JSON.stringify(body)})}catch{/* Superseded owner read is aborted. */}finally{done()}return}
   return route.fulfill({response,body:JSON.stringify(body)})
  })
 }
 result.Phase='home';await button('หน้าหลัก').click()
 if(['Malformed','SourceFailure'].includes(result.Case)){await panel().getByText('อ่านรายการ Sold Out ไม่ได้',{exact:true}).waitFor();check(await panel().getByText('ทั้งหมด 0 รายการ',{exact:true}).count()===0,'invalid-source-not-zero');await page.unroute(matcher);await panel().getByRole('button',{name:'อ่านรายการ Sold Out ใหม่',exact:true}).click()}
 if(result.Case==='LateRead'){await seen;await button('โต๊ะ').click();await button('หน้าหลัก').click();await panel().getByText('ทั้งหมด 1 รายการ',{exact:true}).waitFor();release();await delivered;check(!(await panel().textContent()).includes('STALE'),'late-old-owner-page-discarded')}
 await panel().getByText('ทั้งหมด '+(empty?0:1)+' รายการ',{exact:true}).waitFor();await expand()
 if(!empty)await clear().waitFor()
 let expectedDelta=0,expectedEmployee='TEST-EMPLOYEE'
 async function set(){await panel().getByLabel('รหัสสินค้าที่จะตั้ง Sold Out').fill('ITEM-1');await panel().getByRole('button',{name:'ตั้ง Sold Out',exact:true}).click()}
 if(['Set','Conflict','UnknownRetry'].includes(result.Case)){
  if(result.Case==='UnknownRetry'){let first=true;await page.route('**'+command,async route=>{if(!first)return route.continue();first=false;await route.fetch();return route.fulfill({status:503,headers:{'cache-control':'no-store','content-type':'application/json'},body:'{}'})})}
  result.Phase='set';await set()
  if(result.Case==='Conflict')await panel().getByText('สถานะเปลี่ยนแล้ว กรุณาตรวจสอบรายการล่าสุด',{exact:true}).waitFor()
  else if(result.Case==='Set'){await panel().getByText('บันทึก Sold Out แล้ว',{exact:true}).waitFor();expectedDelta=1}
  else {await panel().getByRole('button',{name:'ลองคำขอเดิมอีกครั้ง',exact:true}).waitFor();check(writes.slice(writeCount).filter(r=>new URL(r.url()).pathname===command).length===1,'no-automatic-uncertain-retry');check(rows('branch_sold_out_audit').length===auditCount+1,'first-uncertain-request-committed-once');await panel().getByRole('button',{name:'ลองคำขอเดิมอีกครั้ง',exact:true}).click();await panel().getByText('ระบบเคยบันทึกคำขอนี้แล้ว',{exact:true}).waitFor();expectedDelta=1}
 }
 if(['Clear','Cancel','Lock','OtherEmployee'].includes(result.Case)){
  result.Phase='confirmation';await clear().click();await confirm().waitFor();check(rows('branch_sold_out_audit').length===auditCount,'opening-confirmation-does-not-mutate')
  if(result.Case==='Cancel'){await confirm().getByRole('button',{name:'กลับ',exact:true}).click();check(await confirm().count()===0,'cancelled-confirmation-closed')}
  else if(['Lock','OtherEmployee'].includes(result.Case)){
   result.Phase='lock-from-confirmation';await confirm().getByRole('button',{name:'ล็อกหน้าจอจากหน้าต่างยืนยัน',exact:true}).click();result.Phase='locked';await button('เข้าสู่ระบบ').waitFor();check(await panel().count()===0,'lock-removes-previous-sold-out-view');await login({...setup,pin:'000001'},false);await button('หน้าหลัก').click();await panel().getByText('ทั้งหมด 1 รายการ',{exact:true}).waitFor()
   check(await confirm().count()===0,'new-employee-has-no-old-confirmation');await expand();await clear().waitFor();check(await panel().getByLabel('รหัสสินค้าที่จะตั้ง Sold Out').inputValue()==='','new-employee-has-no-old-draft');check((await panel().textContent()).includes('TEST-EMPLOYEE'),'original-setting-actor-preserved');check(rows('branch_sold_out_audit').length===auditCount,'switch-does-not-clear-or-retry')
   if(result.Case==='OtherEmployee'){await clear().click();await confirm().getByRole('button',{name:'ยืนยันยกเลิก Sold Out',exact:true}).click();await panel().getByText('บันทึก Sold Out แล้ว',{exact:true}).waitFor();expectedDelta=1;expectedEmployee='TEST-EMPLOYEE-B'}
  }else {await confirm().getByRole('button',{name:'ยืนยันยกเลิก Sold Out',exact:true}).click();await panel().getByText('บันทึก Sold Out แล้ว',{exact:true}).waitFor();expectedDelta=1}
 }
 if(result.Case==='Search'){const field=panel().getByLabel('ชื่อเมนูหรือรหัสสินค้า');await field.fill('%_');await panel().getByRole('button',{name:'ค้นหา Sold Out',exact:true}).click();await panel().getByText('พบ 0 รายการ',{exact:true}).waitFor();await field.fill('ITEM-1');await panel().getByRole('button',{name:'ค้นหา Sold Out',exact:true}).click();await panel().getByText('พบ 1 รายการ',{exact:true}).waitFor();check(await clear().count()===1,'literal-complete-branch-search')}
 if(result.Case==='Refresh'){await panel().getByRole('button',{name:'อ่านรายการ Sold Out ใหม่',exact:true}).click();await panel().getByText('ทั้งหมด 1 รายการ',{exact:true}).waitFor();check(await clear().count()===1,'same-owner-refresh-retains-expanded-controls')}
 let refreshExpectation
 if(result.Case.startsWith('Home')){
  refreshExpectation=await require('./browser-sold-out-refresh-scenarios.cjs').execute({page,setup,login,api,button,check,rows,result,panel,command,writes,writeCount,auditCount})
  expectedDelta=refreshExpectation.delta
 }
 const changed=rows('branch_sold_out_audit');check(changed.length===auditCount+expectedDelta,'exact-audit-count-no-duplicate-command')
 if(expectedDelta){const last=changed.at(-1);check(last.employee_id===expectedEmployee&&last.branch_id==='BROWSER-TEST'&&last.sellable_item_id==='ITEM-1'&&!!last.device_id&&Number.isFinite(Date.parse(last.occurred_at)),'original-authenticated-command-audit');check(rows('branch_sold_out_overrides')[0].is_sold_out===(refreshExpectation?.finalSoldOut??(['Clear','OtherEmployee'].includes(result.Case)?0:1)),'exact-committed-override')}
 else check(JSON.stringify([rows('branch_sold_out_overrides'),changed])===soldBefore,'read-cancel-conflict-preserve-sold-out-data')
 const after=writes.slice(writeCount),commands=after.filter(r=>new URL(r.url()).pathname===command),revokes=after.filter(r=>new URL(r.url()).pathname==='/api/v1/ordering/session/end'),expectedCommands=refreshExpectation?.commands??(result.Case==='UnknownRetry'?2:['Set','Clear','OtherEmployee','Conflict'].includes(result.Case)?1:0)
 check(commands.length===expectedCommands&&revokes.length===(refreshExpectation?.revokes??(['Lock','OtherEmployee'].includes(result.Case)?1:0))&&after.length===commands.length+revokes.length,'only-explicit-sold-out-and-session-end-commands')
 check(commands.every(r=>r.method()==='POST'&&Object.keys(r.postDataJSON()).sort().join(',')==='expectedSoldOut,operationId,sellableItemId,soldOut'),'no-pin-or-caller-identity-in-command')
 if(['UnknownRetry','HomeUnknown'].includes(result.Case))check(commands[0].postData()===commands[1].postData(),'manual-retry-uses-original-operation-and-body')
 check(await panel().getByLabel('PIN',{exact:true}).count()===0&&fingerprint()===before,'no-extra-pin-and-all-other-business-receipt-registry-unchanged')
 result.State='Passed';result.Phase='completed';result.SoldOutIsolationInvariantsPreserved=true;result.HardwareFree=true
}
module.exports={execute}

async function execute({page,setup,login,api,button,check,fingerprint,result,startHost,stopHost}) {
 const active='/api/v1/ordering/table-sessions',workspace='/api/v1/ordering/store-lifecycle/workspace',writes=[]
 page.on('request',r=>{if(new URL(r.url()).pathname.startsWith('/api/v1/ordering/')&&r.method()!=='GET')writes.push(r)})
 result.Phase='login';await login(setup,true)
 if(result.Case==='BranchRestart'){await stopHost();setup=await startHost();check(!!setup,'host-restarted');await page.reload();await login(setup,false)}
 const source=await api('GET',workspace);check(source?.status===200&&source.cache==='no-store','original-store-observation')
 const openers=value=>JSON.stringify(value.stores.map(s=>[s.storeSessionId,s.opened.employeeId,s.shifts.map(h=>[h.shiftId,h.opened.employeeId])]))
 const originalOpeners=openers(source.body),before=fingerprint(),writeCount=writes.length
 const top=()=>page.getByLabel('พนักงานบนแถบหลัก',{exact:true}),card=()=>page.getByRole('region',{name:'พนักงานปัจจุบัน',exact:true})
 async function identity(expected){await top().getByText(expected,{exact:true}).waitFor();check(await top().isVisible(),'current-identity-visible');check(await top().getByText(expected,{exact:true}).count()===1,'exact-current-employee')}
 await identity('TEST-EMPLOYEE')
 if(['ReadFailure','Privacy'].includes(result.Case))await page.route('**'+active,async route=>{
  if(result.Case==='ReadFailure')return route.fulfill({status:503,headers:{'cache-control':'no-store','content-type':'application/json'},body:'{}'})
  const response=await route.fetch(),body=await response.json();Object.assign(body,{employeeId:'WRONG-OPERATOR',branchId:'WRONG-BRANCH',deviceCredential:'CREDENTIAL-CANARY',employeeSessionToken:'TOKEN-CANARY'});return route.fulfill({response,body:JSON.stringify(body)})
 })
 result.Phase='home';await button('หน้าหลัก').click();await card().getByText('TEST-EMPLOYEE',{exact:true}).waitFor()
 check((await card().textContent()).includes('BROWSER-TEST'),'authenticated-branch-context')
 if(['ReadFailure','Privacy'].includes(result.Case)){await button('อ่านสรุปหน้าหลักใหม่').click();if(result.Case==='ReadFailure')await page.getByText('อ่านงานชำระเงินไม่ได้ จำนวนยังไม่ทราบ',{exact:true}).waitFor();else await page.getByRole('button',{name:'ตรวจโต๊ะ A01',exact:true}).waitFor();await identity('TEST-EMPLOYEE')}
 if(result.Case==='Narrow'){await page.setViewportSize({width:375,height:800});await identity('TEST-EMPLOYEE');const box=await top().boundingBox();check(box&&box.x>=0&&box.x+box.width<=375,'narrow-identity-inside-viewport')}
 const pages={Tables:'โต๊ะ',History:'ประวัติธุรกรรม',Store:'ร้านและกะ',Reports:'รายงานปิด',System:'สถานะระบบ'}
 if(pages[result.Case]){await button(pages[result.Case]).click();await identity('TEST-EMPLOYEE');check(await page.getByRole('main',{name:pages[result.Case],exact:true}).count()===1,'target-shell-page')}
 if(result.Case==='Navigation')for(const name of Object.values(pages)){await button(name).click();await identity('TEST-EMPLOYEE');check(await page.getByRole('main',{name,exact:true}).evaluate(n=>n===document.activeElement||n.contains(document.activeElement)),'existing-shell-focus')}
 if(['Lock','SameEmployee','OtherEmployee'].includes(result.Case)){
  result.Phase='lock';await button('ล็อกหน้าจอ').click();await button('เข้าสู่ระบบ').waitFor()
  check(await top().count()===0&&await card().count()===0,'lock-removes-operator-and-home')
  check(await page.getByRole('button',{name:'โต๊ะ',exact:true}).count()===0&&!(await page.locator('body').textContent()).includes('HOME-PAYMENT-SESSION'),'lock-hides-table-payment-details')
  if(result.Case!=='Lock'){result.Phase='unlock';await login(result.Case==='OtherEmployee'?{...setup,pin:'000001'}:setup,false);const expected=result.Case==='OtherEmployee'?'TEST-EMPLOYEE-B':'TEST-EMPLOYEE';await identity(expected);await button('หน้าหลัก').click();await card().getByText(expected,{exact:true}).waitFor();if(result.Case==='OtherEmployee')check(await card().getByText('TEST-EMPLOYEE',{exact:true}).count()===0,'home-replaces-previous-current-operator')}
 }
 if(result.Case!=='Lock'){
  const after=await api('GET',workspace);check(after?.status===200&&openers(after.body)===originalOpeners,'original-store-and-shift-openers-preserved')
  const visible=(await top().textContent())+(await card().count()?await card().textContent():'')
  check(!['WRONG-OPERATOR','WRONG-BRANCH','CREDENTIAL-CANARY','TOKEN-CANARY','HISTORY-DEVICE','https://127.0.0.1'].some(v=>visible.includes(v)),'no-data-derived-identity-or-private-client-fields')
 }
 const after=writes.slice(writeCount),switches=['Lock','SameEmployee','OtherEmployee'].includes(result.Case)
 check(switches?after.length===1&&new URL(after[0].url()).pathname==='/api/v1/ordering/session/end'&&after[0].method()==='POST':after.length===0,'only-explicit-existing-session-revocation-no-business-command')
 check(fingerprint()===before,'all-business-receipt-registry-fingerprints-unchanged')
 result.State='Passed';result.Phase='completed';result.CurrentOperatorInvariantsPreserved=true;result.HardwareFree=true
}
module.exports={execute}

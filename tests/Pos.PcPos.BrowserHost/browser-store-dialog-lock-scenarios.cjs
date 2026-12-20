async function execute(args) {
 let{page,setup,login,api,button,check,fingerprint,result,startHost,stopHost}=args
 const writes=[],reads=[];page.on('request',r=>{if(new URL(r.url()).pathname.startsWith('/api/v1/ordering/'))(r.method()==='GET'?reads:writes).push(r)})
 result.Phase='login';await login(setup,true)
 if(result.Case==='BranchRestart'){await stopHost();setup=await startHost();check(!!setup,'host-restarted');await page.reload();await login(setup,false)}
 const h=require('./store-dialog-lock-helpers.cjs').tools({...args,setup});await h.enter()
 const recorded=['Recorded','RecordedLoading'].includes(result.Case),initial=['OpenStore','BranchRestart'].includes(result.Case)
 result.Phase='setup';if(!initial)await h.execute('เปิดร้าน',500)
 let recordedShift;if(recorded){const state=await api('GET',h.path+'/current');check(state?.status===200,'real-guid-store-before-recording');recordedShift=state.body.activeShiftId;await h.execute('ปิดกะ')}
 if(result.Case==='OpenShift')await h.execute('ปิดกะ')
 const pendingCase=['PendingRetry','Retire','BusyRetire'].includes(result.Case);if(pendingCase){const value=await h.unsent();check(value.length===1,'real-unsent-command-saved')}
 let held,modal,lockName='ล็อกหน้าจอจากหน้าต่างร้านและกะ'
 result.Phase='dialog'
 if(recorded){if(result.Case==='RecordedLoading')held=await h.hold(url=>url.pathname.startsWith(h.path+'/')&&url.pathname.endsWith('/closing'));await h.main().locator('.store-shift-list > li').filter({hasText:recordedShift}).getByRole('button',{name:'ดูผลปิดกะ',exact:true}).click();modal=h.recorded();await modal.waitFor();lockName='ล็อกหน้าจอจากหน้าต่างผลปิดกะ';if(held){check(await held.seen===200,'real-closing-read-held');await modal.getByText('กำลังอ่านผลปิดกะ',{exact:true}).waitFor()}else await modal.getByText('TEST-EMPLOYEE',{exact:true}).waitFor()}
 else if(['Retire','BusyRetire'].includes(result.Case)){await h.main().getByRole('button',{name:'ยกเลิกคำขอที่ยังไม่บันทึก',exact:true}).click();modal=h.retirement();await modal.waitFor();lockName='ล็อกหน้าจอจากหน้าต่างยกเลิกคำขอ';if(result.Case==='Retire')await modal.getByLabel('ยืนยัน PIN',{exact:true}).fill('PIN-CANARY');if(result.Case==='BusyRetire'){held=await h.hold(url=>url.pathname===h.path+'/requests/retire');await modal.getByLabel('ยืนยัน PIN',{exact:true}).fill(setup.pin);await modal.getByRole('button',{name:'ยืนยันยกเลิกคำขอ',exact:true}).click();check(await held.seen===200,'real-retirement-committed-before-lock')}}
 else {const name=initial?'เปิดร้าน':result.Case==='OpenShift'?'เปิดกะ':['CloseStore','Privacy'].includes(result.Case)?'ปิดร้าน':'ปิดกะ';if(result.Case==='PendingRetry')await h.main().getByRole('button',{name:'ยืนยันคำขอเดิม',exact:true}).click();else await h.open(name);modal=h.operation();await modal.waitFor();if(result.Case==='BusyCommand'){held=await h.hold(h.command);await h.submit(name);check(await held.seen===200,'real-command-committed-before-lock')}else {await modal.getByLabel('ยืนยัน PIN',{exact:true}).fill('PIN-CANARY');if(result.Case==='PendingRetry')check(!(await modal.getByRole('spinbutton').isEditable()),'original-pending-cash-read-only');else await modal.getByRole('spinbutton').fill('12.34')}}
 const saved=await h.pending(),before=fingerprint(),writeCount=writes.length,closingCount=reads.filter(r=>new URL(r.url()).pathname.endsWith('/closing')).length
 check(saved.length===(pendingCase||result.Case==='BusyCommand'?1:0),'only-actual-pending-envelope-exists')
 if(saved.length){const value=JSON.parse(saved[0].value);check(Object.keys(value).sort().join(',')==='cashAmount,operation,requestId,shiftId,storeSessionId','pending-envelope-has-no-pin-or-caller-identity')}
 const statusCount=reads.filter(r=>new URL(r.url()).pathname.startsWith(h.path+'/requests/')).length
 const old=await api('GET',h.path+'/current');check(old?.status===200,'real-current-state-before-lock')
 result.Phase='lock';const lock=modal.getByRole('button',{name:lockName,exact:true});check(await lock.isEnabled(),'lock-enabled-during-idle-busy-or-read');await lock.click();await button('เข้าสู่ระบบ').waitFor()
 check(await page.getByRole('dialog').count()===0&&await page.getByLabel('พนักงานบนแถบหลัก',{exact:true}).count()===0,'lock-removes-dialog-and-operator')
 check(await page.getByRole('button',{name:'ร้านและกะ',exact:true}).count()===0&&!(await page.locator('body').textContent()).includes(old.body.storeSessionId),'lock-hides-store-and-operational-content')
 check(await page.getByLabel('PIN',{exact:true}).inputValue()===''&&await page.getByLabel('ยืนยัน PIN',{exact:true}).count()===0,'lock-clears-private-pin-dom')
 if(held){held.release();await held.delivered;await page.unroute(held.matcher)}
 check(JSON.stringify(await h.pending())===JSON.stringify(saved),'lock-and-late-response-preserve-pending')
 const other=['OtherEmployee','BusyCommand','BusyRetire'].includes(result.Case);result.Phase='unlock';await login(other?{...setup,pin:'000001'}:setup,false);await h.enter()
 check(await page.getByLabel('พนักงานบนแถบหลัก',{exact:true}).getByText(other?'TEST-EMPLOYEE-B':'TEST-EMPLOYEE',{exact:true}).count()===1,'current-operator-after-unlock')
 check(await page.getByRole('dialog').count()===0&&JSON.stringify(await h.pending())===JSON.stringify(saved),'new-view-has-no-old-dialog-and-no-automatic-recovery')
 check(reads.filter(r=>new URL(r.url()).pathname.endsWith('/closing')).length===closingCount,'no-automatic-recorded-detail-replay')
 check(reads.filter(r=>new URL(r.url()).pathname.startsWith(h.path+'/requests/')).length===statusCount,'no-automatic-pending-status-read')
 if(['BusyCommand','BusyRetire'].includes(result.Case)){result.Phase='explicit-recovery';await h.main().getByRole('button',{name:'ตรวจสอบผลคำขอ',exact:true}).click();await h.main().getByText(result.Case==='BusyCommand'?/สาขาบันทึกคำขอเดิมแล้ว/:/สาขายืนยันยกเลิกคำขอที่ยังไม่บันทึกแล้ว/).waitFor();check((await h.pending()).length===0,'only-explicit-get-clears-verified-pending')}
 const after=await api('GET',h.path+'/current');check(after?.status===200&&JSON.stringify(after.body)===JSON.stringify(old.body),'committed-state-and-original-attribution-unchanged')
 if(result.Case==='BusyCommand')check(after.body.closing?.context.employeeId==='TEST-EMPLOYEE','old-confirming-actor-not-replaced-by-new-viewer')
 const requests=writes.slice(writeCount);check(requests.length===1&&new URL(requests[0].url()).pathname==='/api/v1/ordering/session/end'&&requests[0].method()==='POST','only-existing-session-revocation-after-lock-no-retry-or-retire')
 check(fingerprint()===before,'all-committed-business-receipt-registry-fingerprints-preserved')
 result.State='Passed';result.Phase='completed';result.StoreDialogLockInvariantsPreserved=true;result.HardwareFree=true
}
module.exports={execute}

async function execute({page,setup,login,api,button,check,rows,fingerprint,result}) {
 const root='/api/v1/ordering/store-lifecycle/',listPath=root+'closing-reports',mode=result.Case,kind=mode.startsWith('Detail')?'Detail':mode.startsWith('Closing')?'Closing':mode.startsWith('Timeline')?'Timeline':'List',store=kind==='Closing'||kind==='Timeline',paths={List:listPath,Timeline:root+'workspace'},writes=[],reads=[]
 page.on('request',r=>{if(new URL(r.url()).pathname.startsWith('/api/v1/ordering/'))(r.method()==='GET'?reads:writes).push(r)})
 result.Phase='login';await login(setup,true);result.Phase='wait-table';await page.getByRole('button',{name:/A01/}).first().waitFor();result.Phase='source-report'
 const source=await api('GET',listPath+'?status=All&limit=20');check(source?.status===200&&source.cache==='no-store','real-report-list');check(source.body.items.length===20&&!!source.body.nextCursor,'real-report-pagination')
 const timeline=await api('GET',paths.Timeline);check(timeline?.status===200&&timeline.cache==='no-store','real-shift-timeline');check(timeline.body.stores[0].shifts.filter(s=>s.closing).length===23,'real-immutable-closings')
 const report=source.body.items[0],closed=timeline.body.stores[0].shifts.find(s=>s.closing)
 paths.Detail=listPath+'/'+report.requestId;paths.Closing=root+closed.storeSessionId+'/shifts/'+closed.shiftId+'/closing'
 for(const path of[paths.Detail,paths.Closing,root+'closing-outbox',listPath+'/delivery']){const response=await api('GET',path);check(response?.status===200&&response.cache==='no-store','real-report-source-get')}
 const list=()=>page.getByRole('region',{name:'ตรวจสอบรายงานปิดกะและปิดร้าน',exact:true}),detail=()=>page.getByRole('region',{name:'รายงานปิดที่บันทึกไว้',exact:true}),timelinePanel=()=>page.getByRole('region',{name:'กะในวันธุรกิจ',exact:true}),closing=()=>page.getByRole('dialog',{name:'ผลปิดกะที่บันทึกไว้',exact:true}),panel=()=>kind==='Detail'?detail():kind==='Closing'?closing():kind==='Timeline'?timelinePanel():list()
 const extras=['closing_report_outbox','closing_report_lifecycle_snapshots','closing_report_context_outbox','manual_drawer_events','manual_drawer_requests','manual_drawer_audit','manual_drawer_sync_outbox','manual_drawer_delivery','cancellation_requests','cancellation_request_lines','cancellation_confirmations','branch_sold_out_overrides','branch_sold_out_audit'],extra=()=>JSON.stringify(extras.map(n=>[n,rows(n)])),before=fingerprint(),extraBefore=extra(),writeCount=writes.length
 const matches=url=>kind==='Detail'?url.pathname.startsWith(listPath+'/')&&url.pathname!==listPath+'/delivery':kind==='Closing'?url.pathname.startsWith(root)&&url.pathname.endsWith('/closing'):url.pathname===paths[kind],later=mode==='ListPageTimeout',filter=mode==='ListFilter',refreshing=mode.endsWith('Refresh'),leave=mode.endsWith('Leave'),lock=mode==='ClosingLock'
 const unavailable={List:'ยังอ่านรายการรายงานไม่ได้ กรุณาตรวจสอบรายการอีกครั้ง',Detail:'ยังอ่านรายงานนี้ไม่ได้ กรุณาตรวจสอบรายการอีกครั้ง',Timeline:'ยังอ่านประวัติกะไม่ได้',Closing:'ยังอ่านผลปิดกะนี้ไม่ได้'},refresh={List:'ตรวจสอบรายการรายงานใหม่',Detail:'อ่านรายงานนี้อีกครั้ง',Timeline:'อ่านประวัติกะอีกครั้ง',Closing:'อ่านผลปิดกะอีกครั้ง'}
 let release=()=>{},seen,delivered,saw,done,held=false,requests=0
 if(mode!=='ReadOnly') {
  seen=new Promise(r=>{saw=r});delivered=new Promise(r=>{done=r});const hold=new Promise(r=>{release=r})
  await page.route(matches,async route=>{requests++;const url=new URL(route.request().url());if(held||later&&!url.searchParams.has('cursor')||refreshing&&requests===1)return route.continue();held=true
   const response=await route.fetch();check(response.status()===200&&response.headers()['cache-control']==='no-store','held-report-real-no-store');const body=await response.text();saw();await hold;try{await route.fulfill({status:200,headers:{'cache-control':'no-store','content-type':'application/json'},body})}catch{/* Disposed or timed-out read may discard its response. */}finally{done()}
  })
 }
 async function enter(){await button(store?'ร้านและกะ':'รายงานปิด').click();if(kind==='Detail'){await list().getByRole('button',{name:'ดูรายงานที่บันทึกไว้',exact:true}).first().click()}if(kind==='Closing'){await timelinePanel().getByRole('button',{name:'ดูผลปิดกะ',exact:true}).first().click()}}
 async function ready(){if(kind==='List')await list().getByRole('button',{name:'ดูรายงานที่บันทึกไว้',exact:true}).first().waitFor();else if(kind==='Detail')await detail().getByRole('article',{name:'รายละเอียดที่บันทึก ณ เวลาปิด',exact:true}).waitFor();else if(kind==='Timeline')await timelinePanel().getByRole('button',{name:'ดูผลปิดกะ',exact:true}).first().waitFor();else await closing().getByText(/กะ .*ปิดกะระหว่างวัน/).waitFor()}
 result.Phase='report-recovery';await enter()
 if(mode==='ReadOnly')await ready()
 else {
  if(later){await ready();await list().getByRole('button',{name:'อ่านรายงานเพิ่มเติม',exact:true}).click()}
  if(refreshing){await ready();await panel().getByRole('button',{name:refresh[kind],exact:true}).click()}
  await seen
  if(leave||lock){try{if(lock)await page.getByRole('button',{name:'ล็อกหน้าจอจากหน้าต่างผลปิดกะ',exact:true}).click();else await button('โต๊ะ').click();if(lock)await button('เข้าสู่ระบบ').waitFor();else await page.getByRole('button',{name:/A01/}).first().waitFor();check(await panel().count()===0,'report-disposed-view-hidden')}finally{release();await delivered}if(!lock){await enter();await ready()}}
  else if(filter){try{result.Phase='filter-select';await list().getByRole('combobox',{name:/^สถานะรายงานหลัก/}).selectOption('Pending');result.Phase='filter-apply';await list().getByRole('button',{name:'ใช้ตัวกรองรายงาน',exact:true}).click();result.Phase='filter-ready';await ready()}finally{release();await delivered}check(requests===2,'report-filter-one-replacement');check(await list().getByRole('combobox',{name:/^สถานะรายงานหลัก/}).inputValue()==='Pending','late-report-cannot-reset-criteria')}
  else {
   try{if(later)await list().getByText('ยังอ่านหน้าถัดไปไม่ได้ กรุณาลองใหม่',{exact:true}).waitFor();else await panel().getByText(unavailable[kind],{exact:true}).waitFor();check(requests===(later||refreshing?2:1),'report-deadline-no-retry')
    if(later){check(await list().getByRole('button',{name:'ดูรายงานที่บันทึกไว้',exact:true}).count()===20,'retained-report-page-labelled');check(await list().getByRole('button',{name:'อ่านรายงานเพิ่มเติม',exact:true}).isEnabled(),'report-continuation-busy-released')}
    else if(kind==='Detail')check(await detail().getByRole('article').count()===0,'timed-out-frozen-report-hidden')
   }finally{release();await delivered}
   const retry=later?'อ่านรายงานเพิ่มเติม':refresh[kind];await panel().getByRole('button',{name:retry,exact:true}).click();await ready()
   if(later){await page.waitForFunction(()=>document.querySelectorAll('.closing-report-list > li').length===23);const queries=reads.filter(r=>new URL(r.url()).pathname===listPath).map(r=>new URL(r.url()).searchParams.get('cursor')).filter(Boolean);check(queries.length===2&&queries[0]===queries[1],'exact-read-only-cursor-retry');check(await list().getByRole('alert').count()===0,'report-continuation-error-cleared')}
   check(requests===(later||refreshing?3:2),'one-explicit-report-recovery')
  }
 }
 if (mode === 'ClosingRefresh') {
  result.Phase = 'conflicting-shift-evidence'
  const retry = closing().getByRole('button', { name: refresh.Closing, exact: true })
  const exactReads = () => reads.filter(r => new URL(r.url()).pathname === paths.Closing)
  const beforeConflict = exactReads().length
  const original = await closing().innerText()
  await page.route(url => url.pathname === paths.Closing, async route => {
   const response = await route.fetch(), value = await response.json()
   const context = { ...value.closing.context, employeeId: 'DIFFERENT-CLOSER' }
   await route.fulfill({ response, json: { ...value, closing: { ...value.closing, context } } })
  }, { times: 1 })
  await retry.click()
  await closing().getByText(/^ผลปิดกะไม่ตรงกับประวัติกะ/).waitFor()
  check(await closing().locator('dl, time').count() === 0 && !(await closing().innerText()).includes('DIFFERENT-CLOSER'), 'conflicting-close-withheld')
  check(exactReads().length === beforeConflict + 1, 'conflict-no-automatic-retry')
  await retry.click()
  await ready()
  check(await closing().innerText() === original && exactReads().length === beforeConflict + 2, 'explicit-read-restores-exact-close')
  await closing().getByRole('button', { name: 'ปิดผลปิดกะ', exact: true }).click()
  const opener = timelinePanel().getByRole('button', { name: 'ดูผลปิดกะ', exact: true }).first()
  check(await opener.evaluate(el => document.activeElement === el), 'focus-first-closed-shift')
 }
 if (mode === 'TimelineRefresh') {
  result.Phase = 'last-closed-shift'
  const opener = timelinePanel().getByRole('button', { name: 'ดูผลปิดกะ', exact: true }).last()
  const last = timeline.body.stores[0].shifts.filter(s => s.closing).at(-1)
  await opener.click()
  await closing().getByText('ผู้ยืนยัน', { exact: true }).waitFor()
  check((await closing().innerText()).includes(last.shiftId), 'last-closing-identity')
  await page.keyboard.press('Escape')
  await closing().waitFor({ state: 'detached' })
  check(await opener.evaluate(el => document.activeElement === el), 'escape-focus-last-closed-shift')
  check(requests === 3, 'return-keeps-recovered-timeline')
  result.Phase = 'timeline-report-link'
  const link = timelinePanel().getByRole('button', { name: 'ดูการส่งรายงานของกะนี้', exact: true }).nth(1)
  const chosen = timeline.body.stores[0].shifts[1]
  await link.click()
  await list().getByText('ตรวจสอบรายงานจากประวัติกะที่เลือก', { exact: true }).waitFor()
  const openReport = list().getByRole('button', { name: 'ดูรายงานที่บันทึกไว้', exact: true })
  await openReport.waitFor()
  const query = reads.map(r => new URL(r.url())).filter(url => url.pathname === listPath).at(-1).searchParams
  check(query.get('businessDate') === timeline.body.businessDate && query.get('storeSessionId') === chosen.storeSessionId &&
   query.get('shiftId') === chosen.shiftId, 'timeline-report-exact-query')
  check(await openReport.count() === 1 && await list().getByRole('heading', { level: 3 }).evaluate(el => document.activeElement === el), 'unique-shift-report-and-focus')

  result.Phase = 'timeline-report-conflict'
  await page.route(url => url.pathname.startsWith(listPath + '/') && url.pathname !== listPath + '/delivery', async route => {
   const response = await route.fetch(), value = await response.json()
   value.snapshot.closing.context.employeeId = 'OTHER-CLOSER'
   if (value.lifecycle) value.lifecycle.shifts.at(-1).closing.context.employeeId = 'OTHER-CLOSER'
   await route.fulfill({ response, json: value })
  }, { times: 1 })
  await openReport.click()
  await detail().getByText(/^ข้อมูลรายงานไม่ตรงกับหลักฐานเดิม/).waitFor()
  check(await detail().getByRole('article').count() === 0 && await detail().getByRole('button', { name: /^ดูบิลเงินสด/ }).count() === 0, 'timeline-conflicting-report-hidden')
  await detail().getByRole('button', { name: refresh.Detail, exact: true }).click()
  await detail().getByRole('article').waitFor()
  check((await detail().innerText()).includes(chosen.shiftId), 'timeline-matching-report-restored')
  const readCount = reads.filter(r => new URL(r.url()).pathname.startsWith(root)).length
  await button('กลับไปยังกะที่เลือก').click()
  check(await link.evaluate(el => document.activeElement === el), 'timeline-return-focus-on-exact-link')
  check(reads.filter(r => new URL(r.url()).pathname.startsWith(root)).length === readCount, 'timeline-return-no-extra-reads')
 }
 if (mode === 'ListPageTimeout') {
  result.Phase = 'report-filter-recovery'
  const rows = list().getByRole('button', { name: 'ดูรายงานที่บันทึกไว้', exact: true })
  const row = rows.nth(22)
  const listCount = () => reads.filter(r => new URL(r.url()).pathname === listPath).length
  const count = listCount()
  await row.click()
  const heading = detail().getByRole('heading', { name: 'รายงานปิดที่บันทึกไว้', exact: true })
  await detail().getByRole('article').waitFor()
  check(await heading.evaluate(el => document.activeElement === el), 'focus-on-last-page-detail')
  await button('เปิดตัวอย่างเอกสารรายงาน').click()
  const preview = detail().getByRole('article', { name: 'ตัวอย่างเอกสารรายงานปิด', exact: true })
  await preview.waitFor()
  const initial = await preview.innerText()
  const storeFilter = list().getByLabel('รอบร้านที่ต้องการค้น', { exact: true })
  const statusFilter = list().getByRole('combobox', { name: /^สถานะรายงานหลัก/ })
  await storeFilter.fill('invalid')
  await statusFilter.selectOption('Pending')
  await button('ใช้ตัวกรองรายงาน').click()
  await list().getByText(/^ตรวจวันธุรกิจและรหัสรอบร้านหรือกะ/).waitFor()
  check(await rows.count() === 23 && await row.getAttribute('aria-pressed') === 'true', 'invalid-edit-keeps-loaded-pages')
  check(await preview.innerText() === initial && listCount() === count, 'invalid-edit-keeps-saved-preview')
  await button('คืนค่าตัวกรองรายงานที่ใช้ค้นหา').click()
  check(await statusFilter.inputValue() === 'All' && await storeFilter.inputValue() === '', 'restored-applied-report-search')
  check(await statusFilter.evaluate(el => document.activeElement === el), 'restore-focus-on-filter')
  await button('ปิดรายละเอียดรายงาน').click()
  check(await row.evaluate(el => document.activeElement === el) && await row.getAttribute('aria-pressed') === 'false', 'return-to-exact-report-row')
  check(listCount() === count && await rows.count() === 23, 'report-return-does-not-reload')
 }
 if (mode === 'ReadOnly') {
  result.Phase = 'report-cursor-recovery'
  const more = button('อ่านรายงานเพิ่มเติม')
  const rows = list().getByRole('button', { name: 'ดูรายงานที่บันทึกไว้', exact: true })
  await page.route(url => url.pathname === listPath && url.searchParams.has('cursor'), async route => {
   const response = await route.fetch(), value = await response.json()
   await route.fulfill({ response, json: { ...value, nextCursor: new URL(route.request().url()).searchParams.get('cursor') } })
  }, { times: 1 })
  await more.click()
  await list().getByText(/^หน้ารายงานไม่ต่อเนื่อง/).waitFor()
  check(await rows.count() === 20 && await more.isEnabled(), 'report-cyclic-page-rejected')
  await more.click()
  await rows.nth(22).waitFor()
  const cursors = reads.map(r => new URL(r.url())).filter(url => url.pathname === listPath && url.searchParams.has('cursor'))
  check(cursors.length === 2 && cursors[0].href === cursors[1].href, 'rejected-report-cursor-remains-retryable')
  check(await rows.count() === 23 && await list().getByRole('alert').count() === 0, 'verified-report-page-appended-once')
 }
 if (mode === 'ReadOnly' || mode === 'DetailRefresh') {
  result.Phase = 'report-cash-history'
  if (mode === 'ReadOnly') await list().getByRole('button', { name: 'ดูรายงานที่บันทึกไว้', exact: true }).first().click()
  const cashPath = '/api/v1/ordering/transaction-history/cash-sales'
  const cashReads = () => reads.filter(r => new URL(r.url()).pathname === cashPath)
  const link = detail().getByRole('button', { name: 'ดูบิลเงินสดของกะ', exact: true })
  await link.waitFor()
  check(report.operation === 'CloseShift' && cashReads().length === 0, 'no-speculative-cash-query')
  await button('เปิดตัวอย่างเอกสารรายงาน').click()
  check(await link.count() === 0, 'preview-excludes-history-actions')
  await button('กลับมุมมองรายละเอียดรายงาน').click()
  await link.click()
  const cash = page.getByRole('region', { name: 'ประวัติรายการชำระเงินสด', exact: true })
  await cash.getByText('ไม่พบธุรกรรมตามตัวกรองนี้', { exact: true }).waitFor()
  const origin = cash.getByRole('region', { name: 'เงื่อนไขจากรายงานปิด', exact: true })
  check((await origin.innerText()).includes(report.requestId), 'visible-report-source')
  check(cashReads().length === 1 && cashReads()[0].postData() === null, 'one-cash-list-get')
  const url = new URL(cashReads()[0].url())
  const keys = ['businessDate', 'storeSessionId', 'shiftId']
  check(keys.every(key => url.searchParams.get(key) === report[key]), 'report-scope-used-verbatim')
  check(!['employeeId', 'pin', 'requestId', 'receiptNumber', 'allDates'].some(key => url.searchParams.has(key)), 'no-unrelated-cash-criteria')
  check(await page.getByRole('region', { name: 'รายละเอียดธุรกรรมเงินสด', exact: true }).count() === 0, 'no-auto-selection')
  result.Phase = 'cash-history-closing-evidence'
  const reportReads = () => reads.filter(r => new URL(r.url()).pathname === paths.Detail).length
  const listReads = () => reads.filter(r => new URL(r.url()).pathname === listPath).length
  const initialDetail = reportReads(), initialList = listReads()
  const original = origin.getByRole('button', { name: 'ดูรายงานปิดต้นทาง', exact: true })
  const draft = cash.getByLabel('เลขใบเสร็จ', { exact: true })
  await draft.fill('UNAPPLIED')
  if (mode === 'DetailRefresh') {
   await page.route('**' + paths.Detail, route => route.fulfill({ status: 404, contentType: 'application/json', body: '{}' }), { times: 1 })
  }
  await original.click()
  if (mode === 'DetailRefresh') {
   await detail().getByText('ไม่พบรายงานนี้ในสาขา', { exact: true }).waitFor()
   check(reportReads() === initialDetail + 1 && await detail().getByRole('article').count() === 0, 'inline-missing-no-stale-report')
   await button('อ่านรายงานนี้อีกครั้ง').click()
  }
  await detail().getByRole('article', { name: 'รายละเอียดที่บันทึก ณ เวลาปิด' }).waitFor()
  check(reportReads() === initialDetail + (mode === 'DetailRefresh' ? 2 : 1), 'inline-exact-report-only')
  check((await detail().innerText()).includes(report.shiftId) && await link.count() === 0, 'inline-original-shift-no-recursive-navigation')
  await button('เปิดตัวอย่างเอกสารรายงาน').click()
  await detail().getByRole('article', { name: 'ตัวอย่างเอกสารรายงานปิด' }).waitFor()
  await button('ปิดรายละเอียดรายงาน').click()
  check(await original.evaluate(el => document.activeElement === el) && await original.getAttribute('aria-expanded') === 'false', 'inline-focus-restored')
  check(await draft.inputValue() === 'UNAPPLIED' && cashReads().length === 1 && listReads() === initialList, 'inline-search-and-draft-retained')
  await button('ล้างตัวกรองธุรกรรม').click()
  await cash.getByText('ไม่พบธุรกรรมตามตัวกรองนี้', { exact: true }).waitFor()
  check(await origin.count() === 0 && cashReads().length === 2 && keys.every(key => !new URL(cashReads()[1].url()).searchParams.has(key)), 'manual-reset-clears-report-context')
 }
 const commands=writes.slice(writeCount);check(commands.length===(lock?1:0)&&commands.every(r=>new URL(r.url()).pathname==='/api/v1/ordering/session/end'),'report-no-business-or-device-command');check(reads.filter(r=>new URL(r.url()).pathname.startsWith(root)).every(r=>r.postData()===null),'report-gets-no-body-or-pin');check(fingerprint()===before&&extra()===extraBefore,'frozen-report-business-delivery-audit-ledgers-unchanged')
 result.State='Passed';result.Phase='completed';result.ReportReadRecoveryInvariantsPreserved=true;result.HardwareFree=true
}
module.exports={execute}

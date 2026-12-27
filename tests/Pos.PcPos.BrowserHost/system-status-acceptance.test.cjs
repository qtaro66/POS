const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{spawnSync}=require('node:child_process')
const a=require('./system-status-acceptance.cjs'),{inspectReport}=require('./system-status-report.cjs'),commit='a'.repeat(40),provenance=()=>({commit,clean:true})
const evidence=e=>({Case:e.name,State:'Passed',EdgeVersion:'159.0.1.2',Phase:'completed',Assertions:5,[e.suite.invariant]:true,HardwareFree:true})
const run=e=>({status:0,stdout:e.suite.prefix+JSON.stringify(evidence(e)),stderr:''})
function fake(entries=a.plan(),overrides={}){const builds=[],attempted=[],checkpoints=[];const report=a.execute(entries,{provenance,write:r=>{a.assertReport(r);checkpoints.push(structuredClone(r))},build:s=>{builds.push(s);return true},run:e=>{attempted.push(e.id);return run(e)},...overrides});return{report,builds,attempted,checkpoints}}

test('System manifest pins eight exact source exports/wrappers and120 unique ordered IDs',()=>{
 assert.deepEqual(a.suites.map(s=>[s.name,s.cases.length]),[['Freshness',14],['SystemPages',18],['HomeRefresh',14],['PrintTarget',14],['PendingWork',18],['ReadRecovery',16],['DrawerRecovery',12],['ReportRecovery',14]])
 assert.equal(a.plan().length,120);assert.equal(new Set(a.plan().map(e=>e.id)).size,120);assert.equal(new Set(a.suites.map(s=>s.prefix)).size,8)
 for(const s of a.suites){assert.deepEqual([...require('./'+s.runner).cases],[...s.cases]);const text=fs.readFileSync(path.join(__dirname,s.wrapper),'utf8'),list=text.match(/\$allowed = @\(([^\r\n]+)\)/)[1];assert.deepEqual([...list.matchAll(/'([^']+)'/g)].map(m=>m[1]),[...s.cases]);assert(text.includes(s.prefix)&&text.includes(s.invariant)&&text.includes('HardwareFree'))}
})
test('System selection is immutable, canonical and ordered without silently changing coverage',()=>{
 assert(Object.isFrozen(a.suites)&&a.suites.every(s=>Object.isFrozen(s)&&Object.isFrozen(s.cases))&&Object.isFrozen(a.plan()));assert.deepEqual(a.plan(['PrintTarget','Freshness']).map(e=>e.id),a.plan(['Freshness','PrintTarget']).map(e=>e.id))
 for(const input of[[],null,['freshness'],['Freshness','Freshness'],['Freshness '],['Unknown']])assert.throws(()=>a.plan(input))
})
for(const s of a.suites){
 test(s.name+' requires its own exact completed hardware-free process evidence',()=>{
  const e=a.plan([s.name])[0],good=run(e),raw=evidence(e);assert.equal(a.decode(e,good,1).State,'Passed')
  for(const patch of[{[s.invariant]:false},{HardwareFree:false},{Case:'Foreign'},{Phase:'Running'},{Assertions:0},{EdgeVersion:null},{Private:true}])assert.equal(a.decode(e,{...good,stdout:s.prefix+JSON.stringify({...raw,...patch})},1).State,'Failed')
  for(const patch of[{status:1},{signal:'SIGTERM'},{error:Error('timeout')}])assert.equal(a.decode(e,{...good,...patch},1).State,'Failed')
  const foreign=a.plan().find(c=>c.suite!==s);assert.equal(a.decode(e,run(foreign),1).State,'Failed');for(const stdout of[good.stdout+'\n'+good.stdout,good.stdout+'\n'+run(foreign).stdout,s.prefix+'{"Case":"Foreign",'+JSON.stringify(raw).slice(1)])assert.equal(a.decode(e,{...good,stdout},1).State,'Failed')
 })
 test(s.name+' focused pass stays Partial and cannot claim full System acceptance',()=>{const{report}=fake(a.plan([s.name]));assert.equal(report.Passed,s.cases.length);assert.equal(report.Selection,'Partial');assert.equal(report.FullAcceptancePassed,false);assert.throws(()=>a.assertReport({...report,FullAcceptancePassed:true}))})
 test(s.name+' failure checkpoints exact remaining work and stops subsequent cases',()=>{
  const first=a.plan([s.name])[0].id,calls=[],{report,checkpoints}=fake(a.plan(),{run:e=>{calls.push(e.id);return{...run(e),status:e.id===first?1:0}}});assert.equal(report.State,'StoppedOnFailure');assert.equal(report.Failed,1);assert.equal(calls.at(-1),first);assert.equal(report.Cases.at(-1).Id,first);assert.equal(report.Unattempted,120-calls.length);assert.deepEqual(checkpoints.at(-1),report)
 })
}
test('complete System work builds once and checkpoints all120 cases',()=>{const{report,builds,attempted,checkpoints}=fake();assert.deepEqual(builds,['PosFixture','BrowserHost']);assert.deepEqual(attempted,a.plan().map(e=>e.id));assert(report.FullAcceptancePassed);assert.equal(report.Assertions,600);for(let i=0;i<=120;i++)assert(checkpoints.some(r=>r.Attempted===i))})
for(const step of['PosFixture','BrowserHost'])test(step+' failure cannot start System native cases',()=>{const{report}=fake(a.plan(),{build:s=>s!==step,run:()=>assert.fail('No run after failed build')});assert.equal(report.State,'BuildFailed');assert.equal(report.Attempted,0);assert.equal(report.BuildStep,step);assert.equal(report.FullAcceptancePassed,false)})
test('dirty entry or provenance drift invalidates complete System claims',()=>{
 assert.throws(()=>fake(a.plan(),{provenance:()=>({commit,clean:false}),write:()=>assert.fail('No dirty report')}))
 for(const when of['build','case']){let drift=false;const{report}=fake(a.plan(),{provenance:()=>drift?{commit:'b'.repeat(40),clean:true}:provenance(),build:()=>{if(when==='build')drift=true;return true},run:e=>{drift=true;return run(e)}});assert.equal(report.State,'ProvenanceChanged');assert.equal(report.FullAcceptancePassed,false)}
})
test('Home168 and other status manifests cannot substitute for System120',()=>{
 const home=require('./home-operations-acceptance.cjs'),system=fake().report,old=home.execute(home.plan(),{provenance,write:r=>home.assertReport(r),build:()=>true,run});assert(old.FullAcceptancePassed);assert.throws(()=>a.assertReport(old));assert.throws(()=>home.assertReport(system));for(const patch of[{Suite:'HomeOperationsAcceptance'},{ManifestVersion:2},{Passed:93},{Assertions:0},{FullAcceptancePassed:false}])assert.throws(()=>a.assertReport({...system,...patch}))
})
test('Node and PowerShell discovery agree on120 cases without fixtures or a report',()=>{
 for(const[file,args]of[[process.execPath,[path.join(__dirname,'system-status-acceptance.cjs'),'--list']],['pwsh',['-NoProfile','-NonInteractive','-File',path.join(__dirname,'Test-EdgeSystemStatusAcceptance.ps1'),'-ListCases']]]){const r=spawnSync(file,args,{encoding:'utf8',windowsHide:true,timeout:30000});assert.equal(r.status,0,r.stderr);assert.deepEqual(r.stdout.trim().split(/\r?\n/),a.plan().map(e=>e.id))}
})
test('report-check mode cannot combine with list, selection or execution arguments',()=>{
 for(const args of[['--check-report'],['--check-report','x','--list'],['--check-report','x','--suite','Freshness']]){const r=spawnSync(process.execPath,[path.join(__dirname,'system-status-acceptance.cjs'),...args],{encoding:'utf8',windowsHide:true,timeout:30000});assert.notEqual(r.status,0)}
 const r=spawnSync('pwsh',['-NoProfile','-NonInteractive','-File',path.join(__dirname,'Test-EdgeSystemStatusAcceptance.ps1'),'-CheckReport','x','-ListCases'],{encoding:'utf8',windowsHide:true,timeout:30000});assert.notEqual(r.status,0)
})

function temporary(t){const repository=fs.mkdtempSync(path.join(os.tmpdir(),'pos-system-report-')),root=path.join(repository,'.handoff');fs.mkdirSync(root);t.after(()=>{const actual=fs.realpathSync(repository),parent=fs.realpathSync(os.tmpdir());assert(!fs.lstatSync(repository).isSymbolicLink());assert.equal(path.dirname(actual).toLowerCase(),parent.toLowerCase());assert(path.basename(actual).startsWith('pos-system-report-'));fs.rmSync(actual,{recursive:true,force:true})});return{repository,root}}
function saved(t,report=fake().report){const location=temporary(t),file=path.join(location.root,'report.json');fs.writeFileSync(file,JSON.stringify(report,null,2)+'\n');return{...location,file,options:{repository:location.repository,provenance}}}
test('report inspector validates full provenance and summarizes families without modifying bytes',t=>{
 const{file,options}=saved(t),before=fs.readFileSync(file),summary=inspectReport(a,file,options);assert.equal(summary.Passed,120);assert.equal(summary.Assertions,600);assert.equal(summary.Commit,commit);assert(summary.FullAcceptancePassed);assert.deepEqual(summary.Suites.map(s=>[s.Name,s.Passed,s.Selected]),[['Freshness',14,14],['SystemPages',18,18],['HomeRefresh',14,14],['PrintTarget',14,14],['PendingWork',18,18],['ReadRecovery',16,16],['DrawerRecovery',12,12],['ReportRecovery',14,14]]);assert(Object.isFrozen(summary)&&Object.isFrozen(summary.Suites)&&summary.Suites.every(Object.isFrozen));assert(fs.readFileSync(file).equals(before))
})
test('report inspector rejects partial, failed and unfinished reports',t=>{
 for(const report of[fake(a.plan(['Freshness'])).report,fake(a.plan(),{run:e=>({...run(e),status:1})}).report,a.createReport(a.plan(),provenance())]){const{file,options}=saved(t,report);assert.throws(()=>inspectReport(a,file,options))}
})
test('report inspector rejects wrong source, dirty worktree and drift during inspection',t=>{
 const{file,options}=saved(t);for(const changed of[{commit:'b'.repeat(40),clean:true},{commit,clean:false}]){assert.throws(()=>inspectReport(a,file,{...options,provenance:()=>changed}));let calls=0;assert.throws(()=>inspectReport(a,file,{...options,provenance:()=>calls++?changed:provenance()}))}
})
test('report inspector rejects foreign suite, wrong version and inconsistent totals',t=>{
 for(const patch of[{Suite:'HomeOperationsAcceptance'},{ManifestVersion:2},{SchemaVersion:2},{Passed:93},{Private:true}]){const{file,options}=saved(t,{...fake().report,...patch});assert.throws(()=>inspectReport(a,file,options))}
})
test('report inspector rejects duplicate keys, noncanonical encoding and malformed JSON without echoing values',t=>{
 const{file,options}=saved(t),text=fs.readFileSync(file,'utf8');for(const value of['{"PRIVATE":', '\uFEFF'+text,text.replaceAll('\n','\r\n'),'{"SchemaVersion":9,'+text.slice(1),Buffer.from([255,254,0])]){fs.writeFileSync(file,value);assert.throws(()=>inspectReport(a,file,options),/Cannot read a canonical System status report/)}
})
test('report inspector accepts a nested canonical report but rejects outside/root/missing paths',t=>{
 const{repository,root,file,options}=saved(t);fs.mkdirSync(path.join(root,'nested'));const nested=path.join(root,'nested','copy.json');fs.copyFileSync(file,nested);assert.equal(inspectReport(a,nested,options).Passed,120)
 const outside=path.join(repository,'outside.json');fs.copyFileSync(file,outside);for(const p of[outside,root,path.join(root,'missing.json'),path.join(root,'CON.json'),path.join(root,'report.md')])assert.throws(()=>inspectReport(a,p,options))
})
test('report inspector does not follow linked parents or accept non-files and oversized input',t=>{
 const{repository,root,file,options}=saved(t),outside=path.join(repository,'outside');fs.mkdirSync(outside);fs.copyFileSync(file,path.join(outside,'report.json'));fs.symlinkSync(outside,path.join(root,'linked'),process.platform==='win32'?'junction':'dir');assert.throws(()=>inspectReport(a,path.join(root,'linked','report.json'),options));fs.mkdirSync(path.join(root,'directory.json'));assert.throws(()=>inspectReport(a,path.join(root,'directory.json'),options));fs.writeFileSync(file,Buffer.alloc(4*1024*1024+1));assert.throws(()=>inspectReport(a,file,options))
})
test('report inspector handles Windows path casing without changing root containment',t=>{
 const{file,options}=saved(t);assert.equal(inspectReport(a,process.platform==='win32'?file.toUpperCase().slice(0,-5)+'.json':file,options).Passed,120)
})

test('manifest1 full60 cannot replace manifest5 full120; original families remain a focused selection',()=>{
 const {createNativeHistoryAcceptance}=require('./native-history-acceptance.cjs'),legacy=createNativeHistoryAcceptance(a.suites.slice(0,4),{name:'SystemStatusAcceptance',manifestVersion:1,label:'Legacy System status'}),old=legacy.execute(legacy.plan(),{provenance,write:r=>legacy.assertReport(r),build:()=>true,run});assert.equal(old.Passed,60);assert(old.FullAcceptancePassed);assert.throws(()=>a.assertReport(old));const focused=fake(a.plan(a.suites.slice(0,4).map(s=>s.name))).report;assert.equal(focused.Passed,60);assert.equal(focused.Selection,'Partial');assert.equal(focused.FullAcceptancePassed,false);assert.throws(()=>legacy.assertReport(focused));assert.deepEqual(focused.PlannedCases,old.PlannedCases)
})

test('manifest2 full78 cannot replace manifest5 full120; retained five families are Partial78',()=>{
 const {createNativeHistoryAcceptance}=require('./native-history-acceptance.cjs'),legacy=createNativeHistoryAcceptance(a.suites.slice(0,5),{name:'SystemStatusAcceptance',manifestVersion:2,label:'Legacy System status'}),old=legacy.execute(legacy.plan(),{provenance,write:r=>legacy.assertReport(r),build:()=>true,run});assert.equal(old.Passed,78);assert(old.FullAcceptancePassed);assert.throws(()=>a.assertReport(old));const focused=fake(a.plan(a.suites.slice(0,5).map(s=>s.name))).report;assert.equal(focused.Passed,78);assert.equal(focused.Selection,'Partial');assert.equal(focused.FullAcceptancePassed,false);assert.deepEqual(focused.PlannedCases,old.PlannedCases);assert.throws(()=>legacy.assertReport(focused))
})

test('manifest3 full94 cannot replace manifest5 full120; retained six families remain Partial94',()=>{
 const {createNativeHistoryAcceptance}=require('./native-history-acceptance.cjs'),legacy=createNativeHistoryAcceptance(a.suites.slice(0,6),{name:'SystemStatusAcceptance',manifestVersion:3,label:'Legacy System status'}),old=legacy.execute(legacy.plan(),{provenance,write:r=>legacy.assertReport(r),build:()=>true,run});assert.equal(old.Passed,94);assert(old.FullAcceptancePassed);assert.throws(()=>a.assertReport(old));const focused=fake(a.plan(a.suites.slice(0,6).map(s=>s.name))).report;assert.equal(focused.Passed,94);assert.equal(focused.Selection,'Partial');assert.equal(focused.FullAcceptancePassed,false);assert.deepEqual(focused.PlannedCases,old.PlannedCases);assert.throws(()=>legacy.assertReport(focused))
})

test('manifest4 full106 cannot replace manifest5 full120; retained seven families remain Partial106',()=>{
 const {createNativeHistoryAcceptance}=require('./native-history-acceptance.cjs'),legacy=createNativeHistoryAcceptance(a.suites.slice(0,7),{name:'SystemStatusAcceptance',manifestVersion:4,label:'Legacy System status'}),old=legacy.execute(legacy.plan(),{provenance,write:r=>legacy.assertReport(r),build:()=>true,run});assert.equal(old.Passed,106);assert(old.FullAcceptancePassed);assert.throws(()=>a.assertReport(old));const focused=fake(a.plan(a.suites.slice(0,7).map(s=>s.name))).report;assert.equal(focused.Passed,106);assert.equal(focused.Selection,'Partial');assert.equal(focused.FullAcceptancePassed,false);assert.deepEqual(focused.PlannedCases,old.PlannedCases);assert.throws(()=>legacy.assertReport(focused))
})

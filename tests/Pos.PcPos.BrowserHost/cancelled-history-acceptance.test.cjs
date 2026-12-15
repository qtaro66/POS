const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), os = require('node:os')
const { spawnSync } = require('node:child_process')
const a = require('./cancelled-history-acceptance.cjs'), legacy = require('./cancelled-bill-acceptance.cjs')
const cash = require('./cash-history-search-acceptance.cjs'), movement = require('./movement-history-acceptance.cjs')
const commit = 'a'.repeat(40), provenance = () => ({ commit, clean: true })
const evidence = e => ({ Case: e.name, State: 'Passed', EdgeVersion: '159.0.1.2', Phase: 'completed', Assertions: 9, [e.suite.invariant]: true, HardwareFree: true })
const run = e => ({ status: 0, stdout: e.suite.prefix + JSON.stringify(evidence(e)), stderr: '' })
function fake(entries = a.plan(), overrides = {}) {
  const builds = [], cases = [], checkpoints = []
  const report = a.execute(entries, { provenance, write: r => { a.assertReport(r); checkpoints.push(structuredClone(r)) }, build: step => { builds.push(step); return true }, run: e => { cases.push(e.id); return run(e) }, ...overrides })
  return { report, builds, cases, checkpoints }
}

test('complete cancelled history binds all 112 exact native exports and ten direct wrapper protocols', () => {
  assert.equal(a.plan().length, 112); assert.equal(new Set(a.plan().map(e => e.id)).size, 112)
  assert.deepEqual(a.suites.map(s => [s.name, s.cases.length]), [['History',9], ['Events',8], ['Orders',11], ['Print',12], ['Transfers',9], ['Adjustments',11], ['DraftPrices',11], ['Dates',13], ['AuditSearch',14], ['OrderSearch',14]])
  assert.deepEqual(a.plan().slice(0,71).map(e => e.id), legacy.plan().map(e => e.id))
  for (const suite of a.suites) {
    assert.deepEqual([...require('./' + suite.runner).cases], [...suite.cases])
    const text = fs.readFileSync(path.join(__dirname, suite.wrapper), 'utf8'), allowed = text.match(/\$allowed = @\(([^\r\n]+)\)/)[1]
    assert.deepEqual([...allowed.matchAll(/'([^']+)'/g)].map(m => m[1]), [...suite.cases])
    assert(text.includes(suite.prefix)); assert(text.includes(suite.invariant)); assert(text.includes('HardwareFree'))
  }
})

test('overlapping case names remain qualified and canonical selections never repeat work', () => {
  assert.deepEqual(a.plan(['OrderSearch','Dates','History']).map(e => e.id), a.plan(['History','Dates','OrderSearch']).map(e => e.id))
  assert(a.plan().filter(e => e.name === 'Paging').length > 1)
  assert(Object.isFrozen(a.suites) && Object.isFrozen(a.suites[0]) && Object.isFrozen(a.suites[0].cases) && Object.isFrozen(a.plan()))
  for (const names of [[], ['dates'], ['Dates','Dates'], ['OrderSearch '], ['Unknown'], null]) assert.throws(() => a.plan(names))
})

for (const suite of a.suites) test(suite.name + ' requires exact source, completion, process and hardware-free evidence', () => {
  const e = a.plan([suite.name])[0], good = run(e), raw = evidence(e)
  assert.equal(a.decode(e, good, 1).State, 'Passed')
  for (const patch of [{ [suite.invariant]: false }, { [suite.invariant]: 'true' }, { HardwareFree: false }, { Phase: 'Running' }, { Assertions: 0 }, { EdgeVersion: null }, { Case: 'Foreign' }, { Private: true }]) assert.equal(a.decode(e, { ...good, stdout: suite.prefix + JSON.stringify({ ...raw, ...patch }) }, 1).State, 'Failed')
  for (const patch of [{ status: 9 }, { signal: 'SIGTERM' }, { error: new Error('timeout') }, { stdout: good.stdout + '\n' + good.stdout }]) assert.equal(a.decode(e, { ...good, ...patch }, 1).State, 'Failed')
  const foreign = a.plan().find(x => x.suite.name !== suite.name)
  assert.equal(a.decode(e, { ...good, stderr: run(foreign).stdout }, 1).State, 'Failed')
  // Construct a duplicate property explicitly rather than treating this as an escaping operation.
  const duplicate = suite.prefix + '{"Case":"Foreign",' + JSON.stringify(raw).slice(1)
  assert.equal(a.decode(e, { ...good, stdout: duplicate }, 1).State, 'Failed')
})

test('one full run builds once and checkpoints every existing and new case before claiming completion', () => {
  const { report, builds, cases, checkpoints } = fake()
  assert.deepEqual(builds, ['PosFixture','BrowserHost']); assert.deepEqual(cases, a.plan().map(e => e.id)); assert.equal(report.State, 'Completed'); assert.equal(report.FullAcceptancePassed, true); assert.equal(report.Assertions, 1008); assert.equal(report.Unattempted, 0)
  assert.equal(a.assertReport(report, provenance()), report)
  for (let i = 0; i <= 112; i++) assert(checkpoints.some(r => r.Attempted === i))
  for (const r of checkpoints.slice(0,-1)) assert.equal(r.FullAcceptancePassed, false)
})

for (const names of [legacy.suites.map(s => s.name), ['Dates'], ['AuditSearch'], ['OrderSearch'], ['Dates','AuditSearch','OrderSearch']]) test(names.join('+') + ' cannot claim complete cancelled history acceptance', () => {
  const { report } = fake(a.plan(names))
  assert.equal(report.State, 'Completed'); assert.equal(report.Selection, 'Partial'); assert.equal(report.FullAcceptancePassed, false)
  assert.throws(() => a.assertReport({ ...report, Selection: 'Full' })); assert.throws(() => a.assertReport({ ...report, FullAcceptancePassed: true }))
})

for (const name of ['History','Dates','AuditSearch','OrderSearch']) test('failure at ' + name + ' stops without certifying later families', () => {
  const target = a.plan([name])[0], expected = a.plan().findIndex(e => e.id === target.id) + 1, called = []
  const { report } = fake(a.plan(), { run: e => { called.push(e.id); return e.id === target.id ? { ...run(e), status: 1 } : run(e) } })
  assert.equal(report.State, 'StoppedOnFailure'); assert.equal(called.length, expected); assert.equal(called.at(-1), target.id); assert.equal(report.Unattempted, 112 - expected); assert.equal(report.Failed, 1); assert.equal(report.FullAcceptancePassed, false)
})

for (const step of ['PosFixture','BrowserHost']) test(step + ' build failure leaves all 112 cases unattempted', () => {
  const { report } = fake(a.plan(), { build: s => s !== step, run: () => assert.fail('No native after build failure') })
  assert.equal(report.State, 'BuildFailed'); assert.equal(report.BuildStep, step); assert.equal(report.Attempted, 0); assert.equal(report.Unattempted, 112); assert.equal(report.FullAcceptancePassed, false)
})

test('dirty entry and provenance drift during build, old sources or new search invalidate the run', () => {
  assert.throws(() => fake(a.plan(), { provenance: () => ({ commit, clean: false }), write: () => assert.fail('No dirty report') }))
  for (const when of ['build','History.Flow','Dates.Today','AuditSearch.Requester','OrderSearch.Batch']) {
    for (const changed of [{ commit: 'b'.repeat(40), clean: true }, { commit, clean: false }]) {
      let drift = false
      const { report } = fake(a.plan(), { provenance: () => drift ? changed : provenance(), build: () => { if (when === 'build') drift = true; return true }, run: e => { if (e.id === when) drift = true; return run(e) } })
      assert.equal(report.State, 'ProvenanceChanged'); assert.equal(report.FullAcceptancePassed, false)
      assert.equal(report.Attempted, when === 'build' ? 0 : a.plan().findIndex(e => e.id === when) + 1)
    }
  }
})

test('legacy 71, cash 42 and movement 97 evidence remain independent and cannot substitute for full 112', () => {
  const report = fake().report
  for (const [old,count] of [[legacy,71],[cash,42],[movement,97]]) {
    assert.equal(old.plan().length, count)
    const saved = old.execute(old.plan(), { provenance, write: r => old.assertReport(r), build: () => true, run })
    assert.equal(saved.FullAcceptancePassed, true); assert.throws(() => a.assertReport(saved)); assert.throws(() => old.assertReport(report))
    assert.throws(() => a.assertReport({ ...saved, Suite: report.Suite, ManifestVersion: report.ManifestVersion }))
  }
})

test('consumer rejects stale, truncated, reordered, relabeled and forged reports', () => {
  const original = fake().report
  for (const patch of [{ ManifestVersion: 2 }, { Suite: 'CancelledBillAcceptance' }, { Passed: 111 }, { Assertions: 0 }, { EndWorkingTreeClean: false }, { FullAcceptancePassed: false }, { Private: true }]) assert.throws(() => a.assertReport({ ...original, ...patch }))
  for (const edit of [r => r.PlannedCases.pop(), r => r.Cases.pop(), r => r.Cases.reverse(), r => { r.Cases[71] = r.Cases[0] }, r => { r.Cases[98].HardwareFree = false }, r => { r.Cases[84].InvariantsPreserved = false }]) {
    const altered = structuredClone(original); edit(altered); assert.throws(() => a.assertReport(altered))
  }
  assert.throws(() => a.assertReport(original, { commit: 'b'.repeat(40), clean: true })); assert.throws(() => a.assertReport(original, { commit, clean: false }))
})

test('Node and PowerShell discovery expose the same complete or explicitly partial canonical plan', () => {
  assert.equal(a.argumentsFor(['--list']).entries.length,112)
  for (const argv of [[], ['--report'], ['--list','--report','x'], ['--suite','dates','--list'], ['--suite','Dates','--suite','Dates','--list']]) assert.throws(() => a.argumentsFor(argv))
  const node = spawnSync(process.execPath, [path.join(__dirname,'cancelled-history-acceptance.cjs'),'--list'], { encoding:'utf8', windowsHide:true, timeout:30000 })
  assert.equal(node.status,0,node.stderr); assert.deepEqual(node.stdout.trim().split(/\r?\n/),a.plan().map(e=>e.id))
  const wrapper = path.join(__dirname,'Test-EdgeCancelledHistoryAcceptance.ps1')
  const pwsh = spawnSync('pwsh',['-NoProfile','-NonInteractive','-Command','& $env:POS_CANCELLED_ACCEPTANCE_TEST_WRAPPER -Suites @(\'OrderSearch\',\'Dates\') -ListCases'],{encoding:'utf8',windowsHide:true,timeout:30000,env:{...process.env,POS_CANCELLED_ACCEPTANCE_TEST_WRAPPER:wrapper}})
  assert.equal(pwsh.status,0,pwsh.stderr); assert.deepEqual(pwsh.stdout.trim().split(/\r?\n/),a.plan(['Dates','OrderSearch']).map(e=>e.id))
})

function temporary(t) {
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'pos-cancelled-complete-'))
  t.after(()=>{ const actual=fs.realpathSync(directory),parent=fs.realpathSync(os.tmpdir());assert(!fs.lstatSync(directory).isSymbolicLink());assert.equal(path.dirname(actual).toLowerCase(),parent.toLowerCase());assert(path.basename(actual).startsWith('pos-cancelled-complete-'));fs.rmSync(actual,{recursive:true,force:true}) })
  return {directory,root:path.join(directory,'.handoff')}
}

test('report checkpoints stay in fresh paths and refuse foreign replacement without erasing prior evidence', t => {
  const {directory,root}=temporary(t)
  for(const target of [root,root+'-other/out.json',path.join(directory,'out.json'),path.join(root,'NUL.json'),path.join(root,'report.md')]) assert.throws(()=>a.reportPath(root,target))
  const target=a.reportPath(root,path.join(root,'round1/report.json')),save=a.writer(root,target),report=fake().report
  save(report);save(report);const bytes=fs.readFileSync(target);assert(!bytes.includes(13));assert.notEqual(bytes[0],239);assert.deepEqual(JSON.parse(bytes),report)
  assert.throws(()=>a.reportPath(root,target));assert.throws(()=>a.writer(root,target)(report));fs.writeFileSync(target,'foreign');assert.throws(()=>save(report));assert.equal(fs.readFileSync(target,'utf8'),'foreign');assert.equal(fs.readdirSync(path.dirname(target)).filter(n=>n.endsWith('.tmp')).length,0)
})

test('linked report parents cannot publish cancelled history evidence outside the checkout', t => {
  const {directory,root}=temporary(t),outside=path.join(directory,'outside');fs.mkdirSync(root);fs.mkdirSync(outside);fs.symlinkSync(outside,path.join(root,'linked'),process.platform==='win32'?'junction':'dir');assert.throws(()=>a.reportPath(root,path.join(root,'linked/report.json')));assert.equal(fs.readdirSync(outside).length,0)
})

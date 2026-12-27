const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), os = require('node:os')
const { spawnSync } = require('node:child_process')
const a = require('./home-operations-acceptance.cjs')
const commit = 'a'.repeat(40), provenance = () => ({ commit, clean: true })
const evidence = entry => ({ Case: entry.name, State: 'Passed', EdgeVersion: '159.0.1.2', Phase: 'completed', Assertions: 9, [entry.suite.invariant]: true, HardwareFree: true })
const run = entry => ({ status: 0, stdout: entry.suite.prefix + JSON.stringify(evidence(entry)), stderr: '' })
function fake(entries = a.plan(), overrides = {}) {
  const builds = [], cases = [], checkpoints = []
  const report = a.execute(entries, { provenance, write: r => { a.assertReport(r); checkpoints.push(structuredClone(r)) }, build: step => { builds.push(step); return true }, run: entry => { cases.push(entry.id); return run(entry) }, ...overrides })
  return { report, builds, cases, checkpoints }
}

test('Home manifest pins all eleven source families and all 168 canonical cases', () => {
  assert.deepEqual(a.suites.map(s => [s.name, s.cases.length]), [['Floor',14], ['Cash',14], ['Store',14], ['Payment',14], ['Cancellation',14], ['CancellationTarget',14], ['PrintTarget',14], ['Refresh',14], ['Operational',14], ['SoldOut',22], ['ReadRecovery',20]])
  assert.equal(a.plan().length, 168); assert.equal(new Set(a.plan().map(e => e.id)).size, 168)
  assert.equal(new Set(a.suites.map(s => s.prefix)).size, 11); assert.equal(new Set(a.suites.map(s => s.invariant)).size, 11)
  for (const s of a.suites) {
    assert.deepEqual([...require('./' + s.runner).cases], [...s.cases])
    const wrapper = fs.readFileSync(path.join(__dirname, s.wrapper), 'utf8'), source = fs.readFileSync(path.join(__dirname, s.runner), 'utf8')
    assert.deepEqual([...wrapper.match(/\$allowed = @\(([^\r\n]+)\)/)[1].matchAll(/'([^']+)'/g)].map(m => m[1]), [...s.cases])
    for (const text of [wrapper, source]) { assert(text.includes(s.prefix)); assert(text.includes(s.invariant)); assert(text.includes('HardwareFree')) }
  }
})

test('Home selection stays immutable, canonical and ordered independently of caller order', () => {
  assert.deepEqual(a.plan(['Operational','Floor']).map(e => e.id), a.plan(['Floor','Operational']).map(e => e.id))
  assert(Object.isFrozen(a.suites) && a.suites.every(s => Object.isFrozen(s) && Object.isFrozen(s.cases)) && Object.isFrozen(a.plan()))
  for (const input of [[], ['floor'], ['Floor','Floor'], ['Floor '], ['Unknown'], null, ['Cash.Current']]) assert.throws(() => a.plan(input))
})

for (const suite of a.suites) {
  test(suite.name + ' requires exact completed hardware-free evidence from its own runner', () => {
    const entry = a.plan([suite.name])[0], good = run(entry), raw = evidence(entry)
    assert.equal(a.decode(entry, good, 1).State, 'Passed')
    for (const patch of [{ [suite.invariant]: false }, { HardwareFree: false }, { Phase: 'Running' }, { Assertions: 0 }, { EdgeVersion: null }, { Case: 'Foreign' }, { Private: true }]) assert.equal(a.decode(entry, { ...good, stdout: suite.prefix + JSON.stringify({ ...raw, ...patch }) }, 1).State, 'Failed')
    for (const patch of [{ status: 7 }, { signal: 'SIGTERM' }, { error: new Error('timeout') }]) assert.equal(a.decode(entry, { ...good, ...patch }, 1).State, 'Failed')
    const foreign = a.plan().find(e => e.suite !== suite && e.name === entry.name) ?? a.plan().find(e => e.suite !== suite)
    assert.equal(a.decode(entry, run(foreign), 1).State, 'Failed')
    const duplicate = suite.prefix + '{"Case":"Foreign",' + JSON.stringify(raw).slice(1)
    for (const stdout of [duplicate, good.stdout + '\n' + good.stdout, good.stdout + '\n' + run(foreign).stdout]) assert.equal(a.decode(entry, { ...good, stdout }, 1).State, 'Failed')
  })
  test(suite.name + ' focused pass cannot certify the complete Home manifest', () => {
    const { report } = fake(a.plan([suite.name])); assert.equal(report.Selection, 'Partial'); assert.equal(report.State, 'Completed'); assert.equal(report.Passed, suite.cases.length); assert.equal(report.FullAcceptancePassed, false)
    assert.throws(() => a.assertReport({ ...report, FullAcceptancePassed: true }))
  })
  test(suite.name + ' failure checkpoints exact remaining work and stops before subsequent cases', () => {
    const first = a.plan([suite.name])[0].id, attempted = []
    const { report, checkpoints } = fake(a.plan(), { run: e => { attempted.push(e.id); return { ...run(e), status: e.id === first ? 1 : 0 } } })
    assert.equal(report.State, 'StoppedOnFailure'); assert.equal(report.Failed, 1); assert.equal(report.Cases.at(-1).Id, first); assert.equal(attempted.at(-1), first); assert.equal(report.Unattempted, 168 - attempted.length); assert.equal(report.FullAcceptancePassed, false)
    assert.deepEqual(checkpoints.at(-1), report); assert.equal(a.assertReport(report, provenance()), report)
  })
}

test('complete Home acceptance builds once and checkpoints all 168 independent native cases', () => {
  const { report, builds, cases, checkpoints } = fake()
  assert.deepEqual(builds, ['PosFixture','BrowserHost']); assert.deepEqual(cases, a.plan().map(e => e.id)); assert.equal(report.State, 'Completed'); assert.equal(report.FullAcceptancePassed, true); assert.equal(report.Assertions, 168 * 9); assert.equal(a.assertReport(report, provenance()), report)
  for (let i = 0; i <= 168; i++) assert(checkpoints.some(r => r.Attempted === i))
})

for (const step of ['PosFixture','BrowserHost']) test(step + ' failure cannot start native Home scenarios', () => {
  const { report } = fake(a.plan(), { build: s => s !== step, run: () => assert.fail('No native run after failed build') })
  assert.equal(report.State, 'BuildFailed'); assert.equal(report.Attempted, 0); assert.equal(report.BuildStep, step); assert.equal(report.Unattempted, 168); assert.equal(report.FullAcceptancePassed, false)
})

test('dirty entry, commit changes or a dirty end invalidate Home provenance', () => {
  assert.throws(() => fake(a.plan(), { provenance: () => ({ commit, clean: false }), write: () => assert.fail('No dirty report') }))
  for (const when of ['build','case']) for (const changed of [{ commit: 'b'.repeat(40), clean: true }, { commit, clean: false }]) {
    let drift = false
    const { report } = fake(a.plan(), { provenance: () => drift ? changed : provenance(), build: () => { if (when === 'build') drift = true; return true }, run: e => { drift = true; return run(e) } })
    assert.equal(report.State, 'ProvenanceChanged'); assert.equal(report.Attempted, when === 'build' ? 0 : 1); assert.equal(report.FullAcceptancePassed, false); assert.throws(() => a.assertReport(report, provenance()))
  }
})

test('Home evidence cannot be replaced by history acceptance or forged accounting', () => {
  const original = fake().report
  for (const filename of ['cash-history-search-acceptance.cjs','movement-history-acceptance.cjs','cancelled-history-acceptance.cjs']) {
    const other = require('./' + filename), r = other.execute(other.plan(), { provenance, write: r => other.assertReport(r), build: () => true, run })
    assert.equal(r.FullAcceptancePassed, true); assert.throws(() => a.assertReport(r)); assert.throws(() => other.assertReport(original))
  }
  for (const patch of [{ Passed: 167 }, { ManifestVersion: 1 }, { Suite: 'CashHistorySearchAcceptance' }, { Selection: 'Partial' }, { Assertions: 0 }, { FullAcceptancePassed: false }, { Private: true }]) assert.throws(() => a.assertReport({ ...original, ...patch }))
  for (const change of [r => r.PlannedCases.pop(), r => r.Cases.reverse(), r => r.Cases.pop(), r => { r.Cases[0].HardwareFree = false }, r => { r.Cases[0].InvariantsPreserved = false }, r => { r.Cases[0].Suite = 'Cash' }]) { const edited = structuredClone(original); change(edited); assert.throws(() => a.assertReport(edited)) }
})

test('Node and PowerShell discovery list the same 168 cases without running fixtures', () => {
  assert.equal(a.argumentsFor(['--list']).entries.length, 168); assert.equal(a.argumentsFor(['--suite','Operational','--list']).entries.length, 14)
  for (const argv of [[], ['--report'], ['--list','--report','x'], ['--suite','cash','--list'], ['--suite','Cash','--suite','Cash','--list']]) assert.throws(() => a.argumentsFor(argv))
  for (const [file, args] of [[process.execPath, [path.join(__dirname,'home-operations-acceptance.cjs'),'--list']], ['pwsh', ['-NoProfile','-NonInteractive','-File',path.join(__dirname,'Test-EdgeHomeOperationsAcceptance.ps1'),'-ListCases']]]) {
    const r = spawnSync(file, args, { encoding:'utf8', windowsHide:true, timeout:30000 }); assert.equal(r.status, 0, r.stderr); assert.deepEqual(r.stdout.trim().split(/\r?\n/), a.plan().map(e => e.id))
  }
})

test('PowerShell direct array selection preserves both families; comma strings fail closed', () => {
  const r = spawnSync('pwsh', ['-NoProfile','-NonInteractive','-Command', "& ./tests/Pos.PcPos.BrowserHost/Test-EdgeHomeOperationsAcceptance.ps1 -Suites @('Cash','Operational') -ListCases; exit $LASTEXITCODE"], { cwd:path.resolve(__dirname,'../..'), encoding:'utf8', windowsHide:true, timeout:30000 })
  assert.equal(r.status, 0, r.stderr); assert.deepEqual(r.stdout.trim().split(/\r?\n/), a.plan(['Cash','Operational']).map(e => e.id))
  assert.throws(() => a.argumentsFor(['--suite','Cash,Operational','--list']))
})

test('manifest 3 preserves the complete ordered 126-case prefix and rejects legacy full reports', () => {
  const { createNativeHistoryAcceptance } = require('./native-history-acceptance.cjs')
  const old = createNativeHistoryAcceptance(a.suites.slice(0,9), { name:'HomeOperationsAcceptance', manifestVersion:1, label:'Legacy Home acceptance' })
  const report = old.execute(old.plan(), { provenance, write:r=>old.assertReport(r), build:()=>true, run })
  assert.equal(report.Passed,126); assert.equal(report.FullAcceptancePassed,true)
  assert.deepEqual(a.plan().slice(0,126).map(e=>e.id),old.plan().map(e=>e.id))
  assert.deepEqual(a.plan().slice(126,148).map(e=>e.id),a.plan(['SoldOut']).map(e=>e.id))
  assert.throws(()=>a.assertReport(report)); assert.throws(()=>a.assertReport({...report,ManifestVersion:3}))
})

test('all original nine families remain partial without the required Sold Out family', () => {
  const { report } = fake(a.plan(a.suites.slice(0,9).map(s=>s.name)))
  assert.equal(report.ManifestVersion,3); assert.equal(report.Passed,126); assert.equal(report.State,'Completed'); assert.equal(report.Selection,'Partial'); assert.equal(report.FullAcceptancePassed,false)
  assert.throws(()=>a.assertReport({...report,Selection:'Full',FullAcceptancePassed:true}))
})

test('Sold Out discovery lists all22 exact source cases and shared case names cannot substitute', () => {
  const r=spawnSync('pwsh',['-NoProfile','-NonInteractive','-File',path.join(__dirname,'Test-EdgeHomeOperationsAcceptance.ps1'),'-Suites','SoldOut','-ListCases'],{encoding:'utf8',windowsHide:true,timeout:30000})
  assert.equal(r.status,0,r.stderr); assert.deepEqual(r.stdout.trim().split(/\r?\n/),a.plan(['SoldOut']).map(e=>e.id)); assert.equal(a.plan(['SoldOut']).length,22)
  const current=a.plan(['SoldOut']).find(e=>e.name==='Current'),cash=a.plan(['Cash']).find(e=>e.name==='Current'); assert.equal(a.decode(current,run(cash),1).State,'Failed'); assert.equal(a.decode(cash,run(current),1).State,'Failed')
})

test('version downgrade or omitted Sold Out evidence cannot retain a full 168-case certificate', () => {
  const report=fake().report; assert.equal(report.ManifestVersion,3)
  for (const version of [1, 2, 4]) assert.throws(() => a.assertReport({ ...report, ManifestVersion: version }))
  const omitted=structuredClone(report); omitted.Cases=omitted.Cases.filter(c=>c.Suite!=='SoldOut'); omitted.Attempted=146; omitted.Passed=146; omitted.Unattempted=22; omitted.Assertions=146*9
  assert.throws(()=>a.assertReport(omitted))
})

test('full manifest 2 is historical even if relabelled, and the original 148 cases stay ordered', () => {
  const { createNativeHistoryAcceptance } = require('./native-history-acceptance.cjs')
  const legacy = createNativeHistoryAcceptance(a.suites.slice(0, 10), { name: 'HomeOperationsAcceptance', manifestVersion: 2, label: 'Legacy Home acceptance' })
  const report = legacy.execute(legacy.plan(), { provenance, write: r => legacy.assertReport(r), build: () => true, run })
  assert.equal(report.Passed, 148)
  assert.equal(report.FullAcceptancePassed, true)
  assert.deepEqual(a.plan().slice(0, 148).map(e => e.id), legacy.plan().map(e => e.id))
  assert.deepEqual(a.plan().slice(148).map(e => e.id), a.plan(['ReadRecovery']).map(e => e.id))
  for (const version of [2, 3]) assert.throws(() => a.assertReport({ ...report, ManifestVersion: version }))
  const partial = fake(a.plan(legacy.suites.map(s => s.name))).report
  assert.equal(partial.Passed, 148)
  assert.equal(partial.Selection, 'Partial')
  assert.equal(partial.FullAcceptancePassed, false)
  assert.throws(() => a.assertReport({ ...partial, Selection: 'Full', FullAcceptancePassed: true }))
})

test('the read-only inspector accepts current full Home proof and rejects incomplete recovery evidence', t => {
  const { inspectReport } = require('./system-status-report.cjs')
  const { directory, root } = temporary(t)
  fs.mkdirSync(root)
  const file = path.join(root, 'home.json'), options = { repository: directory, provenance }
  const report = fake().report
  const save = value => fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n')
  save(report)
  const before = fs.readFileSync(file)
  const summary = inspectReport(a, file, options)
  assert.equal(summary.Commit, commit)
  assert.equal(summary.ManifestVersion, 3)
  assert.equal(summary.Passed, 168)
  assert.deepEqual(summary.Suites.at(-1), { Name: 'ReadRecovery', Passed: 20, Selected: 20, Assertions: 180 })
  assert.deepEqual(fs.readFileSync(file), before)
  for (const bad of [fake(a.plan(['ReadRecovery'])).report, { ...report, ManifestVersion: 2 },
    { ...report, Cases: report.Cases.slice(0, 148) }, { ...report, Commit: 'b'.repeat(40) }]) {
    save(bad)
    assert.throws(() => inspectReport(a, file, options))
  }
})

function temporary(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),'pos-home-suite-'))
  t.after(() => { const actual = fs.realpathSync(directory), parent = fs.realpathSync(os.tmpdir()); assert(!fs.lstatSync(directory).isSymbolicLink()); assert.equal(path.dirname(actual).toLowerCase(), parent.toLowerCase()); assert(path.basename(actual).startsWith('pos-home-suite-')); fs.rmSync(actual, { recursive:true, force:true }) })
  return { directory, root:path.join(directory,'.handoff') }
}

test('Home checkpoints are UTF8 LF, fresh, atomic and reject external replacement', t => {
  const { directory, root } = temporary(t)
  for (const target of [root, root+'-other/out.json', path.join(directory,'out.json'), path.join(root,'CON.json'), path.join(root,'report.md')]) assert.throws(() => a.reportPath(root,target))
  const target = a.reportPath(root,path.join(root,'round1/report.json')), save = a.writer(root,target), report = fake().report
  save(report); save(report); const bytes = fs.readFileSync(target); assert(!bytes.includes(13)); assert.notEqual(bytes[0],239); assert.deepEqual(JSON.parse(bytes),report)
  assert.throws(() => a.reportPath(root,target)); assert.throws(() => a.writer(root,target)(report)); fs.writeFileSync(target,'foreign'); assert.throws(() => save(report)); assert.equal(fs.readFileSync(target,'utf8'),'foreign'); assert.equal(fs.readdirSync(path.dirname(target)).filter(n=>n.endsWith('.tmp')).length,0)
})

test('Home report parent links cannot redirect checkpoint writes outside the root', t => {
  const { directory, root } = temporary(t), outside = path.join(directory,'outside'); fs.mkdirSync(root); fs.mkdirSync(outside); fs.symlinkSync(outside,path.join(root,'linked'),process.platform==='win32'?'junction':'dir')
  assert.throws(() => a.reportPath(root,path.join(root,'linked/report.json'))); assert.equal(fs.readdirSync(outside).length,0)
})

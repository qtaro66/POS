const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), os = require('node:os')
const { spawnSync } = require('node:child_process')
const a = require('./cash-history-search-acceptance.cjs'), movement = require('./movement-history-acceptance.cjs'), cancelled = require('./cancelled-bill-acceptance.cjs')
const commit = 'a'.repeat(40), provenance = () => ({ commit, clean: true })
const evidence = entry => ({ Case: entry.name, State: 'Passed', EdgeVersion: '159.0.1.2', Phase: 'completed', Assertions: 9, [entry.suite.invariant]: true, HardwareFree: true })
const run = entry => ({ status: 0, stdout: entry.suite.prefix + JSON.stringify(evidence(entry)), stderr: '' })
function fake(entries = a.plan(), overrides = {}) {
 const builds = [], cases = [], checkpoints = []
 const report = a.execute(entries, { provenance, write: r => { a.assertReport(r); checkpoints.push(structuredClone(r)) }, build: step => { builds.push(step); return true }, run: entry => { cases.push(entry.id); return run(entry) }, ...overrides })
 return { report, builds, cases, checkpoints }
}
test('cash search manifest binds all42 exact source runner exports and wrapper protocols', () => {
 assert.equal(a.plan().length, 42); assert.equal(new Set(a.plan().map(e => e.id)).size, 42)
 assert.deepEqual(a.suites.map(s => [s.name, s.cases.length]), [['Dates',14], ['Attribution',14], ['Paging',7], ['History',7]])
 for (const suite of a.suites) {
  assert.deepEqual([...require('./' + suite.runner).cases], [...suite.cases])
  const wrapper = fs.readFileSync(path.join(__dirname, suite.wrapper), 'utf8'), source = suite.name === 'History' ? fs.readFileSync(path.join(__dirname, 'CashHistoryAcceptance.psm1'), 'utf8') : wrapper
  const list = source.match(suite.name === 'History' ? /\$script:HistoryCases = @\(([^\r\n]+)\)/ : /\$allowed = @\(([^\r\n]+)\)/)[1]
  assert.deepEqual([...list.matchAll(/'([^']+)'/g)].map(m => m[1]), [...suite.cases]); assert(source.includes(suite.prefix)); assert(source.includes(suite.invariant)); assert(source.includes('HardwareFree'))
 }
})
test('canonical suite selection is immutable and cannot omit, repeat or silently rename a family', () => {
 assert.deepEqual(a.plan(['History','Dates']).map(e => e.id), a.plan(['Dates','History']).map(e => e.id)); assert(Object.isFrozen(a.suites) && Object.isFrozen(a.suites[0].cases) && Object.isFrozen(a.plan()))
 for (const input of [[], ['dates'], ['Dates','Dates'], ['Dates '], ['Unknown'], null]) assert.throws(() => a.plan(input))
})
for (const suite of a.suites) test(suite.name + ' needs its own exact finished invariant/hardware-free/process evidence', () => {
 const entry = a.plan([suite.name])[0], raw = evidence(entry), good = run(entry); assert.equal(a.decode(entry, good, 1).State, 'Passed')
 for (const patch of [{ [suite.invariant]: false }, { HardwareFree: false }, { Phase: 'Running' }, { Assertions: 0 }, { EdgeVersion: null }, { Case: 'Foreign' }, { Private: true }]) assert.equal(a.decode(entry, { ...good, stdout: suite.prefix + JSON.stringify({ ...raw, ...patch }) }, 1).State, 'Failed')
 for (const patch of [{ status: 7 }, { signal: 'SIGTERM' }, { error: new Error('timeout') }]) assert.equal(a.decode(entry, { ...good, ...patch }, 1).State, 'Failed')
})
test('old six-field ReadOnly evidence cannot be promoted to explicit hardware-free proof', () => {
 for (const name of ['Paging','History']) {
  const entry = a.plan([name])[0], raw = { Case: entry.name, State: 'Passed', EdgeVersion: '159.0.1.2', Phase: 'completed', Assertions: 12, ReadOnly: true }
  assert.equal(a.decode(entry, { status: 0, stdout: entry.suite.prefix + JSON.stringify(raw) }, 1).State, 'Failed')
 }
})
test('foreign, duplicate or duplicate-key cash evidence cannot certify one case', () => {
 const e = a.plan()[0], other = a.plan(['History'])[0], good = run(e)
 // Inject a duplicate root property explicitly; this fixture is not an escaping operation.
 const duplicateKey = e.suite.prefix + '{"Case":"Foreign",' + JSON.stringify(evidence(e)).slice(1)
 for (const patch of [{ stdout: run(other).stdout }, { stderr: run(other).stdout }, { stdout: good.stdout + '\n' + good.stdout }, { stdout: duplicateKey }]) assert.equal(a.decode(e, { ...good, ...patch }, 1).State, 'Failed')
})
test('full cash acceptance builds once and checkpoints every one of42 cases', () => {
 const { report, builds, cases, checkpoints } = fake(); assert.deepEqual(builds, ['PosFixture','BrowserHost']); assert.equal(cases.length, 42); assert.equal(report.State, 'Completed'); assert.equal(report.FullAcceptancePassed, true); assert.equal(report.Assertions, 42 * 9); assert.equal(a.assertReport(report, provenance()), report)
 for (let i = 0; i <= 42; i++) assert(checkpoints.some(r => r.Attempted === i))
})
for (const name of ['Dates','Attribution','Paging','History']) test(name + ' focused pass cannot claim complete cash acceptance', () => {
 const { report } = fake(a.plan([name])); assert.equal(report.Selection, 'Partial'); assert.equal(report.State, 'Completed'); assert.equal(report.FullAcceptancePassed, false); assert.throws(() => a.assertReport({ ...report, FullAcceptancePassed: true }))
})
test('failed cash source stops before later families with the exact remaining plan', () => {
 let calls = 0; const { report } = fake(a.plan(), { run: e => { calls++; return { ...run(e), status: 1 } } }); assert.equal(calls, 1); assert.equal(report.State, 'StoppedOnFailure'); assert.equal(report.Attempted, 1); assert.equal(report.Unattempted, 41); assert.equal(report.FullAcceptancePassed, false)
})
for (const step of ['PosFixture','BrowserHost']) test(step + ' build failure cannot publish any passing cash case', () => {
 const { report } = fake(a.plan(), { build: s => s !== step, run: () => assert.fail('No native after failed build') }); assert.equal(report.State, 'BuildFailed'); assert.equal(report.Attempted, 0); assert.equal(report.BuildStep, step); assert.equal(report.Unattempted, 42)
})
test('dirty entry and commit drift during build or native work stop full acceptance', () => {
 assert.throws(() => fake(a.plan(), { provenance: () => ({ commit, clean: false }), write: () => assert.fail('No dirty report') }))
 for (const when of ['build','case']) {
  let drift = false; const { report } = fake(a.plan(), { provenance: () => drift ? { commit: 'b'.repeat(40), clean: true } : provenance(), build: () => { if (when === 'build') drift = true; return true }, run: e => { drift = true; return run(e) } }); assert.equal(report.State, 'ProvenanceChanged'); assert.equal(report.Attempted, when === 'build' ? 0 : 1); assert.equal(report.FullAcceptancePassed, false)
 }
})
test('cash, movement97 and cancelled71 reports cannot substitute for one another', () => {
 const report = fake().report
 for (const old of [movement,cancelled]) { const saved = old.execute(old.plan(), { provenance, write: r => old.assertReport(r), build: () => true, run }); assert.equal(saved.FullAcceptancePassed, true); assert.throws(() => old.assertReport(report)); assert.throws(() => a.assertReport(saved)) }
 assert.equal(movement.plan().length, 97); assert.equal(cancelled.plan().length, 71)
 assert.throws(() => a.assertReport(report, { commit: 'b'.repeat(40), clean: true })); assert.throws(() => a.assertReport(report, { commit, clean: false }))
})
test('forged totals, omitted or reordered work and false invariants invalidate the report', () => {
 const original = fake().report
 for (const patch of [{ Passed: 41 }, { ManifestVersion: 2 }, { Suite: 'MovementHistoryAcceptance' }, { Selection: 'Partial' }, { Assertions: 0 }, { EndWorkingTreeClean: false }, { FullAcceptancePassed: false }, { Private: true }]) assert.throws(() => a.assertReport({ ...original, ...patch }))
 for (const change of [r => r.PlannedCases.pop(), r => r.Cases.reverse(), r => r.Cases.pop(), r => { r.Cases[0].HardwareFree = false }, r => { r.Cases[0].InvariantsPreserved = false }]) { const edited = structuredClone(original); change(edited); assert.throws(() => a.assertReport(edited)) }
})
test('CLI discovery is read-only and full execution requires an explicit fresh report path', () => {
 assert.equal(a.argumentsFor(['--list']).entries.length, 42); assert.equal(a.argumentsFor(['--suite','History','--list']).entries.length, 7)
 for (const argv of [[], ['--report'], ['--list','--report','x'], ['--suite','dates','--list'], ['--suite','Dates','--suite','Dates','--list']]) assert.throws(() => a.argumentsFor(argv))
 const result = spawnSync(process.execPath, [path.join(__dirname,'cash-history-search-acceptance.cjs'), '--list'], { encoding: 'utf8', windowsHide: true }); assert.equal(result.status, 0); assert.deepEqual(result.stdout.trim().split(/\r?\n/), a.plan().map(e => e.id))
})
function temporary(t) {
 const directory = fs.mkdtempSync(path.join(os.tmpdir(),'pos-cash-search-suite-')); t.after(() => { const actual = fs.realpathSync(directory), parent = fs.realpathSync(os.tmpdir()); assert(!fs.lstatSync(directory).isSymbolicLink()); assert.equal(path.dirname(actual).toLowerCase(), parent.toLowerCase()); assert(path.basename(actual).startsWith('pos-cash-search-suite-')); fs.rmSync(actual,{ recursive:true, force:true }) }); return { directory, root:path.join(directory,'.handoff') }
}
test('cash checkpoints stay inside a fresh ignored report path and cannot overwrite foreign evidence', t => {
 const { directory, root } = temporary(t)
 for (const target of [root, root+'-other/out.json', path.join(directory,'out.json'), path.join(root,'CON.json'), path.join(root,'report.md')]) assert.throws(() => a.reportPath(root,target))
 const target = a.reportPath(root,path.join(root,'round1/report.json')), save = a.writer(root,target), report = fake().report; save(report); save(report); const bytes = fs.readFileSync(target); assert(!bytes.includes(13)); assert.notEqual(bytes[0],239); assert.deepEqual(JSON.parse(bytes),report); assert.throws(() => a.reportPath(root,target)); assert.throws(() => a.writer(root,target)(report)); fs.writeFileSync(target,'foreign'); assert.throws(() => save(report)); assert.equal(fs.readFileSync(target,'utf8'),'foreign'); assert.equal(fs.readdirSync(path.dirname(target)).filter(n=>n.endsWith('.tmp')).length,0)
})
test('cash evidence cannot escape through a linked report parent', t => {
 const { directory, root } = temporary(t), outside=path.join(directory,'outside'); fs.mkdirSync(root); fs.mkdirSync(outside); fs.symlinkSync(outside,path.join(root,'linked'),process.platform==='win32'?'junction':'dir'); assert.throws(()=>a.reportPath(root,path.join(root,'linked/report.json'))); assert.equal(fs.readdirSync(outside).length,0)
})
test('legacy PowerShell decoder self-tests require explicit hardware-free and completed evidence', () => {
 const result = spawnSync('pwsh',['-NoProfile','-NonInteractive','-File',path.join(__dirname,'Test-CashHistoryAcceptance.ps1')],{encoding:'utf8',windowsHide:true,timeout:30000}); assert.equal(result.status,0,result.stderr); assert.match(result.stdout,/37\/37 passed/)
})

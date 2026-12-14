const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path')
const a = require('./movement-history-acceptance.cjs'), legacy = require('./cancelled-bill-acceptance.cjs')
const { createNativeHistoryAcceptance } = require('./native-history-acceptance.cjs')
const commit = 'a'.repeat(40), provenance = () => ({ commit, clean: true })
const run = entry => ({ status: 0, stdout: entry.suite.prefix + JSON.stringify({ Case: entry.name, State: 'Passed', EdgeVersion: '143.0.1.2', Phase: 'completed', Assertions: 7, [entry.suite.invariant]: true, HardwareFree: true }), stderr: '' })
function fake(entries = a.plan(), overrides = {}) {
 const builds = [], cases = [], checkpoints = []
 const report = a.execute(entries, { provenance, write: r => { a.assertReport(r); checkpoints.push(structuredClone(r)) }, build: s => { builds.push(s); return true }, run: entry => { cases.push(entry.id); return run(entry) }, ...overrides })
 return { report, builds, cases, checkpoints }
}
test('full97-case manifest exactly matches every source wrapper and exported native list', () => {
 assert.equal(a.plan().length, 97); assert.equal(new Set(a.plan().map(e => e.id)).size, 97)
 for (const suite of a.suites) {
  const wrapper = fs.readFileSync(path.join(__dirname, suite.wrapper), 'utf8'), allowed = wrapper.match(/\$allowed = @\(([^\r\n]+)\)/)[1]
  assert.deepEqual([...allowed.matchAll(/'([^']+)'/g)].map(m => m[1]), [...suite.cases]); assert(wrapper.includes(suite.prefix)); assert(wrapper.includes(suite.invariant)); assert.deepEqual([...require('./' + suite.runner).cases], [...suite.cases])
 }
})
test('suite selection is canonical, immutable and cannot silently omit or repeat work', () => {
 assert.deepEqual(a.plan(['CashTransferCopies', 'TableChanges']).map(e => e.id), a.plan(['TableChanges', 'CashTransferCopies']).map(e => e.id))
 assert(Object.isFrozen(a.suites) && Object.isFrozen(a.suites[0].cases) && Object.isFrozen(a.plan()))
 for (const selection of [[], null, ['tablechanges'], ['TableChanges', 'TableChanges'], ['TableChanges '], ['Unknown']]) assert.throws(() => a.plan(selection))
})
for (const suite of a.suites) test(suite.name + ' requires its exact native prefix, invariant and successful process', () => {
 const entry = a.plan([suite.name])[0], evidence = run(entry); assert.equal(a.decode(entry, evidence, 1).State, 'Passed')
 const raw = JSON.parse(evidence.stdout.slice(suite.prefix.length)); raw[suite.invariant] = false
 assert.equal(a.decode(entry, { ...evidence, stdout: suite.prefix + JSON.stringify(raw) }, 1).State, 'Failed')
 for (const extra of [{ status: 1 }, { signal: 'SIGTERM' }, { error: new Error('timeout') }]) assert.equal(a.decode(entry, { ...evidence, ...extra }, 1).State, 'Failed')
})
test('cross-family duplicate or foreign native result records cannot certify a case', () => {
 const entry = a.plan(['TableChanges'])[0], other = a.plan(['CashTransferPrint'])[0], evidence = run(entry), foreign = run(other)
 assert.equal(a.decode(entry, foreign, 1).State, 'Failed'); assert.equal(a.decode(entry, { ...evidence, stderr: foreign.stdout }, 1).State, 'Failed')
 assert.equal(a.decode(entry, { ...evidence, stdout: evidence.stdout + '\n' + evidence.stdout }, 1).State, 'Failed')
})
test('full acceptance builds once and atomically checkpoints all97 ordered cases with native assertions', () => {
 const { report, builds, cases, checkpoints } = fake(); assert.deepEqual(builds, ['PosFixture', 'BrowserHost']); assert.equal(cases.length, 97); assert.equal(report.State, 'Completed'); assert.equal(report.FullAcceptancePassed, true); assert.equal(report.Assertions, 97 * 7); assert.equal(a.assertReport(report, provenance()), report)
 for (let i = 0; i <= 97; i++) assert(checkpoints.some(r => r.Attempted === i))
})
test('a passing focused run remains Partial and cannot claim full acceptance', () => {
 const { report } = fake(a.plan(['TableChangeCopies'])); assert.equal(report.Selection, 'Partial'); assert.equal(report.Passed, 21); assert.equal(report.FullAcceptancePassed, false); assert.throws(() => a.assertReport({ ...report, FullAcceptancePassed: true }))
})
test('failed native evidence stops before later sources and records the exact unattempted remainder', () => {
 let calls = 0; const { report } = fake(a.plan(), { run: entry => { calls++; return { ...run(entry), status: 1 } } }); assert.equal(calls, 1); assert.equal(report.State, 'StoppedOnFailure'); assert.equal(report.Attempted, 1); assert.equal(report.Unattempted, 96); assert.equal(report.FullAcceptancePassed, false)
})
test('movement and legacy reports cannot be substituted despite sharing the hardened engine', () => {
 const report = fake().report, oldEntries = legacy.plan(), oldReport = legacy.execute(oldEntries, { provenance, write: r => legacy.assertReport(r), build: () => true, run })
 assert.equal(oldReport.ManifestVersion, 2); assert.equal(oldReport.Suite, 'CancelledBillAcceptance'); assert.equal(oldReport.Selected, 71); assert.equal(oldReport.FullAcceptancePassed, true)
 assert.throws(() => legacy.assertReport(report)); assert.throws(() => a.assertReport(oldReport)); assert.throws(() => a.assertReport({ ...report, ManifestVersion: 2 })); assert.throws(() => a.assertReport(report, { commit: 'b'.repeat(40), clean: true }))
})
test('dirty or changed provenance invalidates the suite before another case', () => {
 assert.throws(() => fake(a.plan(), { provenance: () => ({ commit, clean: false }), write: () => assert.fail('No dirty publication') }))
 let changed = false; const { report } = fake(a.plan(), { provenance: () => changed ? { commit: 'b'.repeat(40), clean: true } : provenance(), run: entry => { changed = true; return run(entry) } }); assert.equal(report.State, 'ProvenanceChanged'); assert.equal(report.Attempted, 1); assert.equal(report.FullAcceptancePassed, false)
})
test('discovery and CLI use only explicit canonical suites and fresh report paths', () => {
 assert.equal(a.argumentsFor(['--list']).entries.length, 97); assert.equal(a.argumentsFor(['--suite', 'TableChangeCopies', '--list']).entries.length, 21)
 for (const argv of [[], ['--report'], ['--list', '--report', 'x'], ['--suite', 'tablechanges', '--list'], ['--suite', 'TableChanges', '--suite', 'TableChanges', '--list']]) assert.throws(() => a.argumentsFor(argv))
})
for (const fault of ['duplicateSuite', 'traversal', 'prefix', 'invariant', 'duplicateCase', 'manifest']) test('factory rejects ' + fault + ' instead of constructing an ambiguous acceptance source', () => {
 const suites = a.suites.map(s => ({ ...s, cases: [...s.cases] })), options = { name: 'MovementHistoryAcceptance', manifestVersion: 1, label: 'Movement history acceptance' }
 if (fault === 'duplicateSuite') suites.push(suites[0]); if (fault === 'traversal') suites[0].runner = '../outside.cjs'; if (fault === 'prefix') suites[0].prefix = 'OTHER'; if (fault === 'invariant') suites[0].invariant = 'other'; if (fault === 'duplicateCase') suites[0].cases.push(suites[0].cases[0]); if (fault === 'manifest') options.manifestVersion = 0
 assert.throws(() => createNativeHistoryAcceptance(suites, options))
})

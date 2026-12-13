const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const acceptance = require('./cancelled-bill-acceptance.cjs')
const { suites, plan, decode, assertReport, reportPath, writer, execute, argumentsFor } = acceptance
const commit = 'a'.repeat(40), provenance = () => ({ commit, clean: true })
const entry = plan(['History'])[0]
function evidence(item = entry, patch = {}) {
  return { Case: item.name, State: 'Passed', EdgeVersion: '143.0.1.2', Phase: 'completed', Assertions: 7,
    [item.suite.invariant]: true, HardwareFree: true, ...patch }
}
function runValue(item = entry, patch = {}, extra = {}) {
  return { status: 0, stdout: item.suite.prefix + JSON.stringify(evidence(item, patch)), stderr: '', ...extra }
}
function fake(entries = plan(), overrides = {}) {
  const checkpoints = [], builds = [], runs = []
  const report = execute(entries, { provenance, write: r => { assertReport(r); checkpoints.push(structuredClone(r)) },
    build: step => { builds.push(step); return true },
    run: item => { runs.push(item.id); return runValue(item) }, ...overrides })
  return { report, checkpoints, builds, runs }
}
test('the complete plan has 71 qualified cases and matches every existing Edge wrapper', () => {
  assert.equal(plan().length, 71); assert.equal(new Set(plan().map(c => c.id)).size, 71)
  for (const suite of suites) {
    const text = fs.readFileSync(path.join(__dirname, `Test-EdgeCancelledBill${suite.name}.ps1`), 'utf8')
    const allowed = text.match(/\$allowed = @\(([^\r\n]+)\)/)[1]
    assert.deepEqual([...allowed.matchAll(/'([^']+)'/g)].map(m => m[1]), [...suite.cases])
    assert(text.includes(suite.prefix)); assert(text.includes(suite.invariant))
    assert(fs.existsSync(path.join(__dirname, suite.runner)))
  }
})
test('suite selection is canonical and deterministic with no duplicate work', () => {
  assert.deepEqual(plan(['Adjustments', 'History']).map(c => c.id), plan(['History', 'Adjustments']).map(c => c.id))
  assert(Object.isFrozen(suites)); assert(Object.isFrozen(suites[0].cases)); assert(Object.isFrozen(plan()))
  for (const input of [[], ['history'], ['History', 'History'], ['Unknown'], ['History '], null]) assert.throws(() => plan(input))
})
test('CLI rejects ambiguous filters and invalid list/report combinations', () => {
  assert.equal(argumentsFor(['--list']).entries.length, 71)
  assert.equal(argumentsFor(['--suite', 'Orders', '--list']).entries.length, 11)
  for (const args of [[], ['--report'], ['--suite'], ['--unknown'], ['--list', '--list'], ['--list', '--report', 'x'],
    ['--suite', 'history', '--list'], ['--suite', 'Orders', '--suite', 'Orders', '--list'], ['--report', 'a', '--report', 'b']]) {
    assert.throws(() => argumentsFor(args))
  }
})
test('all seven runner protocols are accepted with native Edge and invariant evidence', () => {
  for (const suite of suites) {
    const item = plan([suite.name])[0], result = decode(item, runValue(item), 0.25)
    assert.equal(result.State, 'Passed'); assert.equal(result.Id, item.id); assert.equal(result.Assertions, 7)
  }
})
for (const [name, patch] of Object.entries({
  foreignCase: { Case: 'Other' }, wrongState: { State: 'passed' }, missingCompletion: { Phase: 'Running' },
  zeroAssertions: { Assertions: 0 }, fractionalAssertions: { Assertions: 1.2 }, booleanAssertions: { Assertions: true },
  hugeAssertions: { Assertions: 2147483648 }, falseInvariant: { CancelledHistoryInvariantsPreserved: false },
  typedInvariant: { CancelledHistoryInvariantsPreserved: 'true' }, hardware: { HardwareFree: false },
  missingEdge: { EdgeVersion: null }, invalidEdge: { EdgeVersion: '143' }, extraField: { Private: 'hidden' },
})) test(`runner cannot pass with ${name}`, () => {
  const result = decode(entry, runValue(entry, patch), 1)
  assert.equal(result.State, 'Failed'); assert.equal(result.Assertions, 0); assert.equal(result.EdgeVersion, null)
})
test('duplicate, missing, malformed or cross-source evidence cannot pass', () => {
  const good = runValue(), raw = JSON.stringify(evidence())
  for (const stdout of ['', entry.suite.prefix + '{', good.stdout + '\n' + good.stdout,
    entry.suite.prefix + raw.replace('"Assertions":7', '"Assertions":0,"Assertions":7'),
    entry.suite.prefix + raw.replace('"HardwareFree":true', '"HardwareFree":true,"HardwareFree":true'),
    'CANCELLED_EVENTS_RESULT_JSON: ' + raw, good.stdout + '\nCANCELLED_EVENTS_RESULT_JSON: ' + raw,
    entry.suite.prefix + raw.replace('"Case"', '"case"')]) {
    assert.equal(decode(entry, { ...good, stdout }, 0).State, 'Failed')
  }
  assert.equal(decode(entry, { ...good, stderr: good.stdout }, 0).State, 'Failed')
})
test('runner exit, signal, timeout and truncated output override claimed success', () => {
  for (const extra of [{ status: 1 }, { status: null, signal: 'SIGTERM' }, { error: new Error('timeout') },
    { status: null, error: new Error('buffer exceeded') }]) assert.equal(decode(entry, runValue(entry, {}, extra), 1).State, 'Failed')
})
test('complete execution builds once and persists per-case recovery checkpoints', () => {
  const { report, checkpoints, builds, runs } = fake()
  assert.deepEqual(builds, ['PosFixture', 'BrowserHost']); assert.equal(runs.length, 71)
  assert.equal(report.FullAcceptancePassed, true); assert.equal(report.Assertions, 497)
  assert.equal(report.Unattempted, 0); assert.equal(checkpoints[0].State, 'Running')
  assert.equal(checkpoints[0].Attempted, 0)
  for (let i = 1; i <= 71; i++) assert(checkpoints.some(r => r.Attempted === i))
})
test('a successful subset is explicitly Partial and never full acceptance', () => {
  const { report } = fake(plan(['Adjustments']))
  assert.equal(report.State, 'Completed'); assert.equal(report.Selection, 'Partial'); assert.equal(report.Passed, 11)
  assert.equal(report.FullAcceptancePassed, false)
  assert.throws(() => assertReport({ ...report, FullAcceptancePassed: true }))
  assert.throws(() => assertReport({ ...report, Selection: 'Full' }))
})
test('a failed case stops later sources and records all unattempted work', () => {
  let attempted = 0
  const { report } = fake(plan(), { run: item => { attempted++; return item.id === 'History.Filters' ? runValue(item, { HardwareFree: false }) : runValue(item) } })
  assert.equal(report.State, 'StoppedOnFailure'); assert.equal(report.Passed, 1); assert.equal(report.Failed, 1)
  assert.equal(report.Unattempted, 69); assert.equal(attempted, 2); assert.equal(report.FullAcceptancePassed, false)
})
test('both build failures preserve zero attempted cases and no invented pass', () => {
  for (const step of ['PosFixture', 'BrowserHost']) {
    const { report } = fake(plan(), { build: current => current !== step, run: () => assert.fail('No runner after build failure') })
    assert.equal(report.State, 'BuildFailed'); assert.equal(report.BuildStep, step); assert.equal(report.Attempted, 0)
    assert.equal(report.Unattempted, 71); assert.equal(report.FullAcceptancePassed, false)
  }
})
test('dirty worktrees are refused before build and report publication', () => {
  assert.throws(() => fake(plan(), { provenance: () => ({ commit, clean: false }), write: () => assert.fail('No dirty report') }))
})
for (const [name, next] of Object.entries({ commit: { commit: 'b'.repeat(40), clean: true }, dirty: { commit, clean: false } })) {
  test(`${name} drift after a case stops the run and invalidates provenance`, () => {
    let ran = false
    const { report } = fake(plan(), { provenance: () => ran ? next : provenance(), run: item => { ran = true; return runValue(item) } })
    assert.equal(report.State, 'ProvenanceChanged'); assert.equal(report.Attempted, 1); assert.equal(report.Unattempted, 70)
    assert.equal(report.FullAcceptancePassed, false)
  })
}
test('commit drift during build stops before any Edge fixture', () => {
  let built = false
  const { report } = fake(plan(), { build: () => { built = true; return true }, provenance: () => built ? { commit: 'b'.repeat(40), clean: true } : provenance(),
    run: () => assert.fail('No fixture after provenance change') })
  assert.equal(report.State, 'ProvenanceChanged'); assert.equal(report.Attempted, 0)
})
test('a failed build with simultaneous provenance drift remains an invalidated checkpoint', () => {
  let built = false
  const { report } = fake(plan(), { build: () => { built = true; return false }, provenance: () => built ? { commit, clean: false } : provenance() })
  assert.equal(report.State, 'ProvenanceChanged'); assert.equal(report.BuildStep, 'PosFixture'); assert.equal(report.FullAcceptancePassed, false)
})
test('report validation rejects forged totals, incomplete completion, omitted cases and hidden fields', () => {
  const original = fake().report
  for (const patch of [{ ManifestVersion: 1 }, { Passed: 70 }, { Failed: 1 }, { Unattempted: 1 }, { Assertions: 0 }, { Attempted: 0 }, { Private: true },
    { StartedUtc: '2026-02-30T00:00:00Z' }, { UpdatedUtc: '2000-01-01T00:00:00Z' }, { Commit: 'x' }, { WorkingTreeClean: false },
    { State: 'Running' }, { EndWorkingTreeClean: false }, { BuildStep: 'PosFixture' }, { FullAcceptancePassed: false }]) {
    assert.throws(() => assertReport({ ...original, ...patch }))
  }
  for (const change of [r => r.PlannedCases.pop(), r => r.Cases.pop(), r => r.Cases.reverse(), r => r.Cases.push(r.Cases[0]),
    r => { r.Cases[0].HardwareFree = false }, r => { r.Cases[0].Seconds = NaN }, r => { r.Cases[0].Assertions = 0 },
    r => { r.Cases[0].RunnerExitCode = 1 }, r => { r.Cases[0].EdgeVersion = null }, r => { r.Cases[0].Private = true }]) {
    const edited = structuredClone(original); change(edited); assert.throws(() => assertReport(edited))
  }
})
test('consuming a report binds it to the current clean commit, rejecting stale or dirty provenance', () => {
  const report = fake().report
  assert.equal(assertReport(report, provenance()), report)
  assert.throws(() => assertReport(report, { commit: 'b'.repeat(40), clean: true }))
  assert.throws(() => assertReport(report, { commit, clean: false }))
})
function temporary(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-cancelled-suite-'))
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
  return { directory, root: path.join(directory, '.handoff') }
}
test('report paths reject traversal, sibling prefixes, reserved names and existing evidence', t => {
  const { directory, root } = temporary(t)
  for (const target of [root, path.join(directory, 'out.json'), root + '-other/out.json', path.join(root, '../out.json'),
    path.join(root, 'bad.txt'), path.join(root, 'NUL.json'), path.join(root, 'COM1.test.json')]) assert.throws(() => reportPath(root, target))
  const target = reportPath(root, path.join(root, 'round-1/final.json')); fs.writeFileSync(target, 'existing')
  assert.throws(() => reportPath(root, target)); assert.equal(fs.readFileSync(target, 'utf8'), 'existing')
})
test('atomic checkpoints have UTF-8 LF and refuse external replacement or duplicate initial publication', t => {
  const { root } = temporary(t), target = reportPath(root, path.join(root, 'report.json'))
  const save = writer(root, target), original = fake().report
  save(original); save(original)
  const bytes = fs.readFileSync(target); assert(!bytes.includes(13)); assert.notEqual(bytes[0], 239)
  assert.deepEqual(JSON.parse(bytes), original)
  assert.throws(() => writer(root, target)(original))
  fs.writeFileSync(target, 'foreign evidence'); assert.throws(() => save(original))
  assert.equal(fs.readFileSync(target, 'utf8'), 'foreign evidence')
  assert.equal(fs.readdirSync(root).filter(name => name.endsWith('.tmp')).length, 0)
})
test('report parents cannot traverse symlinks/junctions', t => {
  const { directory, root } = temporary(t), outside = path.join(directory, 'outside')
  fs.mkdirSync(root); fs.mkdirSync(outside)
  fs.symlinkSync(outside, path.join(root, 'link'), process.platform === 'win32' ? 'junction' : 'dir')
  assert.throws(() => reportPath(root, path.join(root, 'link/report.json')))
  assert.equal(fs.readdirSync(outside).length, 0)
})

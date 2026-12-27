const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path'), os = require('node:os')
const { spawnSync } = require('node:child_process')
const all = require('./transaction-history-acceptance.cjs')
const cash = require('./cash-history-search-acceptance.cjs')
const cancelled = require('./cancelled-history-acceptance.cjs')
const movement = require('./movement-history-acceptance.cjs')
const { inspectReport } = require('./system-status-report.cjs')

const commit = 'a'.repeat(40), provenance = () => ({ commit, clean: true })
const recovery = all.plan(['ReadRecovery'])
function record(entry, patch = {}) {
  const proof = { Case: entry.name, State: 'Passed', Phase: 'completed', Assertions: 2, EdgeVersion: '159.0.1.2',
    HardwareFree: true, [entry.suite.invariant]: true, ...patch }
  return { status: 0, stdout: entry.suite.prefix + JSON.stringify(proof), stderr: '' }
}
function simulate(entries = all.plan(), overrides = {}) {
  return all.execute(entries, { provenance, build: () => true, run: entry => record(entry), write: () => {}, ...overrides })
}

test('all cash, cancelled and movement cases retain their runner, order and protocol in one unique plan', () => {
  const expected = [[cash, 'Cash', 42], [cancelled, 'Cancelled', 112], [movement, '', 97]]
  let start = 0
  for (const [group, prefix, size] of expected) {
    assert.equal(group.plan().length, size)
    const original = group.suites.map(s => ({ ...s, name: prefix + s.name }))
    assert.deepEqual(all.suites.slice(start, start + original.length), original)
    start += original.length
  }
  assert.equal(recovery.length, 24)
  assert.deepEqual(all.plan().slice(251), recovery)
  assert.equal(all.plan().length, 275)
  assert.equal(new Set(all.plan().map(e => e.id)).size, 275)
  for (const suite of all.suites) assert.deepEqual([...require('./' + suite.runner).cases], [...suite.cases])
})

test('the list command is canonical and never builds or runs a case', () => {
  const cli = spawnSync(process.execPath, [require.resolve('./transaction-history-acceptance.cjs'), '--list'], { encoding: 'utf8' })
  assert.equal(cli.status, 0)
  assert.deepEqual(cli.stdout.trim().split(/\r?\n/), all.plan().map(entry => entry.id))
  for (const choice of [['History'], ['Dates'], ['readrecovery'], ['ReadRecovery', 'ReadRecovery'], []]) {
    assert.throws(() => all.plan(choice))
  }
  assert.deepEqual(all.plan(['ReadRecovery', 'CashDates']), all.plan(['CashDates', 'ReadRecovery']))
})

test('the recovery runner requires a single matching record with a clean process exit and both invariants', () => {
  for (const entry of recovery) {
    const good = record(entry)
    assert.equal(all.decode(entry, good, 10).State, 'Passed')
    for (const bad of [record(entry, { HardwareFree: false }), record(entry, { Assertions: 0 }),
      record(entry, { HistoryReadRecoveryInvariantsPreserved: false }), record(entry, { Case: 'Other' }),
      record(entry, { Phase: 'running' }), record(entry, { EdgeVersion: null }),
      { ...good, status: 1 }, { ...good, signal: 'SIGTERM' }, { ...good, stderr: good.stdout }]) {
      assert.equal(all.decode(entry, bad, 10).State, 'Failed')
    }
  }
})

test('only the full ordered plan certifies a clean commit and both fixture builds happen once', () => {
  const builds = [], r = simulate(all.plan(), { build: name => { builds.push(name); return true } })
  assert.deepEqual(builds, ['PosFixture', 'BrowserHost'])
  all.assertReport(r, provenance())
  assert.equal(r.Suite, 'TransactionHistoryAcceptance')
  assert.equal(r.ManifestVersion, 1)
  assert.equal(r.Passed, 275)
  assert.equal(r.Assertions, 550)
  assert.equal(r.FullAcceptancePassed, true)
  assert.throws(() => all.assertReport({ ...r, Cases: [...r.Cases].reverse() }))
  assert.throws(() => all.assertReport({ ...r, Cases: r.Cases.slice(0, 251) }))
  for (const prior of [cash, cancelled, movement]) assert.throws(() => prior.assertReport(r))
  for (const selected of [all.plan().slice(0, 251), recovery]) {
    const partial = simulate(selected)
    all.assertReport(partial)
    assert.equal(partial.Selection, 'Partial')
    assert.equal(partial.FullAcceptancePassed, false)
    assert.throws(() => all.assertReport({ ...partial, Selection: 'Full', FullAcceptancePassed: true }))
  }
})

test('a failed recovery case and a checkout change each stop the run with an accurate remainder', () => {
  const stopped = simulate(all.plan(), { run: entry => record(entry, { HardwareFree: entry.id !== recovery[0].id }) })
  all.assertReport(stopped)
  assert.equal(stopped.State, 'StoppedOnFailure')
  assert.equal(stopped.Passed, 251)
  assert.equal(stopped.Failed, 1)
  assert.equal(stopped.Unattempted, 23)
  assert.equal(stopped.FullAcceptancePassed, false)
  let dirty = false
  const changed = simulate(all.plan(), {
    provenance: () => ({ commit, clean: !dirty }),
    run: entry => { dirty = true; return record(entry) },
  })
  all.assertReport(changed)
  assert.equal(changed.State, 'ProvenanceChanged')
  assert.equal(changed.Attempted, 1)
  assert.equal(changed.FullAcceptancePassed, false)
})

test('read-only inspection requires the same clean commit and rejects separate, focused or relabelled reports', t => {
  const repository = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-transaction-proof-'))
  const directory = path.join(repository, '.handoff'), file = path.join(directory, 'history.json')
  fs.mkdirSync(directory)
  t.after(() => { fs.unlinkSync(file); fs.rmdirSync(directory); fs.rmdirSync(repository) })
  const write = proof => fs.writeFileSync(file, JSON.stringify(proof, null, 2) + '\n')
  const full = simulate()
  write(full)
  const before = fs.readFileSync(file)
  const check = (get = provenance) => inspectReport(all, file, { repository, provenance: get })
  const summary = check()
  assert.equal(summary.Passed, 275)
  assert.equal(summary.Suites.length, 21)
  assert.equal(summary.Suites.at(-1).Name, 'ReadRecovery')
  assert.equal(summary.Suites.at(-1).Passed, 24)
  assert.deepEqual(fs.readFileSync(file), before)
  assert.throws(() => check(() => ({ commit: 'b'.repeat(40), clean: true })))
  assert.throws(() => check(() => ({ commit, clean: false })))
  for (const invalid of [simulate(recovery), simulate(all.plan().slice(0, 251)), { ...full, Suite: 'CashHistorySearchAcceptance' },
    { ...full, ManifestVersion: 2 }, { ...full, EndCommit: 'c'.repeat(40) }]) {
    write(invalid)
    assert.throws(() => check())
  }
})

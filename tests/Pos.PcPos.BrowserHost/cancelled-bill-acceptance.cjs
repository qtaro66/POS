const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const definitions = [
  ['History', 'history', 'HISTORY', ['Flow', 'Filters', 'Paging', 'BranchRestart', 'StaffIsolation', 'MalformedList', 'MalformedDetail', 'TransportFailure', 'Empty']],
  ['Events', 'events', 'EVENTS', ['Flow', 'D06', 'Paging', 'BranchRestart', 'StaffIsolation', 'Malformed', 'SourceFailure', 'LateRead']],
  ['Orders', 'orders', 'ORDERS', ['Flow', 'Paging', 'Empty', 'BranchRestart', 'StaffIsolation', 'MalformedList', 'MalformedDetail', 'SourceFailure', 'DetailFailure', 'LateDetail', 'LateRead']],
  ['Print', 'print', 'PRINT', ['Queued', 'Unknown', 'AttemptsPaging', 'MissingJob', 'BranchRestart', 'StaffIsolation', 'MalformedJob', 'MalformedAttempt', 'JobFailure', 'AttemptFailure', 'LateJob', 'LateAttempt']],
  ['Transfers', 'transfers', 'TRANSFERS', ['Outgoing', 'Incoming', 'Paging', 'Empty', 'BranchRestart', 'StaffIsolation', 'Malformed', 'SourceFailure', 'LateRead']],
  ['Adjustments', 'adjustments', 'ADJUSTMENTS', ['Discount', 'Price', 'PagingDiscount', 'PagingPrice', 'Removal', 'Empty', 'BranchRestart', 'StaffIsolation', 'Malformed', 'SourceFailure', 'LateRead']],
  ['DraftPrices', 'draft-prices', 'DRAFTPRICES', ['Flow', 'Replacement', 'Paging', 'Empty', 'Unsubmitted', 'LaterPrice', 'BranchRestart', 'StaffIsolation', 'Malformed', 'SourceFailure', 'LateRead']],
]
const suites = Object.freeze(definitions.map(([name, file, prefix, cases]) => Object.freeze({
  name, runner: `browser-cancelled-${file}.cjs`, prefix: `CANCELLED_${prefix}_RESULT_JSON: `,
  invariant: `Cancelled${name}InvariantsPreserved`, cases: Object.freeze(cases),
})))
const fail = message => { throw new Error(message) }
function plan(selected = suites.map(s => s.name)) {
  if (!Array.isArray(selected) || !selected.length || new Set(selected).size !== selected.length ||
      selected.some(name => !suites.some(s => s.name === name))) fail('Select unique canonical suite names.')
  return Object.freeze(suites.filter(s => selected.includes(s.name)).flatMap(s => s.cases.map(name =>
    Object.freeze({ id: `${s.name}.${name}`, suite: s, name }))))
}
const allIds = Object.freeze(plan().map(c => c.id))
const integer = n => Number.isSafeInteger(n) && n >= 0 && n <= 2147483647
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
const edgePattern = /^[1-9][0-9]{0,3}\.[0-9]{1,10}\.[0-9]{1,10}\.[0-9]{1,10}$/
const phasePattern = /^[A-Za-z][A-Za-z0-9._-]{0,63}$/

function decode(entry, run, seconds) {
  const result = { Id: entry.id, Suite: entry.suite.name, Case: entry.name, State: 'Failed', Phase: 'RunnerProtocol',
    Assertions: 0, EdgeVersion: null, InvariantsPreserved: false, HardwareFree: false,
    RunnerExitCode: Number.isSafeInteger(run.status) ? run.status : -1, Seconds: seconds }
  try {
    const lines = `${run.stdout || ''}\n${run.stderr || ''}`.split(/\r?\n/)
    const records = lines.filter(line => /^CANCELLED_[A-Z]+_RESULT_JSON: /.test(line))
    if (records.length !== 1 || !records[0].startsWith(entry.suite.prefix)) return result
    const text = records[0].slice(entry.suite.prefix.length), raw = JSON.parse(text)
    const keys = ['Case', 'State', 'EdgeVersion', 'Phase', 'Assertions', entry.suite.invariant, 'HardwareFree']
    // Native runners use JSON.stringify. Round-trip equality also rejects duplicate fields.
    if (JSON.stringify(raw) !== text || !exact(raw, keys) || raw.Case !== entry.name ||
        !['Passed', 'Failed'].includes(raw.State) || typeof raw.Phase !== 'string' || !phasePattern.test(raw.Phase) ||
        !integer(raw.Assertions) || typeof raw[entry.suite.invariant] !== 'boolean' || typeof raw.HardwareFree !== 'boolean' ||
        raw.EdgeVersion !== null && (typeof raw.EdgeVersion !== 'string' || !edgePattern.test(raw.EdgeVersion))) return result
    if (run.status === 0 && !run.error && !run.signal && raw.State === 'Passed' && raw.Phase === 'completed' &&
        raw.Assertions > 0 && raw[entry.suite.invariant] && raw.HardwareFree && raw.EdgeVersion !== null) {
      Object.assign(result, { State: 'Passed', Phase: 'completed', Assertions: raw.Assertions,
        EdgeVersion: raw.EdgeVersion, InvariantsPreserved: true, HardwareFree: true })
    } else if (run.status !== 0 && raw.State === 'Failed') result.Phase = raw.Phase
  } catch { /* A malformed runner cannot produce passing evidence. */ }
  return result
}

function utc() { return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z') }
function createReport(entries, provenance) {
  if (!/^[0-9a-f]{40}$/.test(provenance.commit) || provenance.clean !== true) fail('A clean committed worktree is required.')
  const ids = entries.map(c => c.id), stamp = utc()
  return { SchemaVersion: 1, ManifestVersion: 2, Suite: 'CancelledBillAcceptance', State: 'Running',
    Selection: ids.length === allIds.length ? 'Full' : 'Partial', Commit: provenance.commit, WorkingTreeClean: true,
    EndCommit: provenance.commit, EndWorkingTreeClean: true, StartedUtc: stamp, UpdatedUtc: stamp,
    PlannedCases: ids, Selected: ids.length, Attempted: 0, Passed: 0, Failed: 0, Unattempted: ids.length,
    Assertions: 0, FullAcceptancePassed: false, BuildStep: null, Cases: [] }
}
function refresh(report, provenance) {
  report.EndCommit = provenance.commit; report.EndWorkingTreeClean = provenance.clean; report.UpdatedUtc = utc()
  report.Attempted = report.Cases.length; report.Passed = report.Cases.filter(c => c.State === 'Passed').length
  report.Failed = report.Attempted - report.Passed; report.Unattempted = report.Selected - report.Attempted
  report.Assertions = report.Cases.reduce((sum, c) => sum + (c.State === 'Passed' ? c.Assertions : 0), 0)
  if (report.EndCommit !== report.Commit || !report.EndWorkingTreeClean) report.State = 'ProvenanceChanged'
  report.FullAcceptancePassed = report.State === 'Completed' && report.Selection === 'Full' &&
    report.WorkingTreeClean && report.EndWorkingTreeClean && report.Commit === report.EndCommit &&
    report.Passed === allIds.length && report.Failed === 0 && report.Unattempted === 0
  return report
}
function assertReport(r, expectedProvenance) {
  const keys = ['SchemaVersion', 'ManifestVersion', 'Suite', 'State', 'Selection', 'Commit', 'WorkingTreeClean', 'EndCommit',
    'EndWorkingTreeClean', 'StartedUtc', 'UpdatedUtc', 'PlannedCases', 'Selected', 'Attempted', 'Passed', 'Failed',
    'Unattempted', 'Assertions', 'FullAcceptancePassed', 'BuildStep', 'Cases']
  if (!exact(r, keys) || r.SchemaVersion !== 1 || r.ManifestVersion !== 2 || r.Suite !== 'CancelledBillAcceptance' ||
      !['Running', 'Completed', 'StoppedOnFailure', 'BuildFailed', 'ProvenanceChanged'].includes(r.State) ||
      !['Full', 'Partial'].includes(r.Selection) || !/^[0-9a-f]{40}$/.test(r.Commit) || !/^[0-9a-f]{40}$/.test(r.EndCommit) ||
      r.WorkingTreeClean !== true || typeof r.EndWorkingTreeClean !== 'boolean' || typeof r.FullAcceptancePassed !== 'boolean' ||
      ![null, 'PosFixture', 'BrowserHost'].includes(r.BuildStep)) fail('Invalid acceptance provenance.')
  for (const stamp of [r.StartedUtc, r.UpdatedUtc]) {
    if (typeof stamp !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(stamp) ||
        !Number.isFinite(Date.parse(stamp)) || new Date(stamp).toISOString().replace('.000Z', 'Z') !== stamp) fail('Invalid timestamp.')
  }
  if (r.UpdatedUtc < r.StartedUtc || !Array.isArray(r.PlannedCases) || !Array.isArray(r.Cases)) fail('Invalid acceptance arrays/time.')
  const selectedSuites = suites.filter(s => r.PlannedCases.some(id => typeof id === 'string' && id.startsWith(`${s.name}.`))).map(s => s.name)
  const expected = plan(selectedSuites).map(c => c.id)
  if (JSON.stringify(expected) !== JSON.stringify(r.PlannedCases) || r.Selection !== (expected.length === allIds.length ? 'Full' : 'Partial')) fail('Invalid acceptance plan.')
  for (const key of ['Selected', 'Attempted', 'Passed', 'Failed', 'Unattempted', 'Assertions']) if (!integer(r[key])) fail('Invalid acceptance total.')
  let passed = 0, assertions = 0
  const caseKeys = ['Id', 'Suite', 'Case', 'State', 'Phase', 'Assertions', 'EdgeVersion', 'InvariantsPreserved', 'HardwareFree', 'RunnerExitCode', 'Seconds']
  for (const [i, c] of r.Cases.entries()) {
    if (!exact(c, caseKeys) || c.Id !== expected[i] || c.Id !== `${c.Suite}.${c.Case}` ||
        !['Passed', 'Failed'].includes(c.State) || typeof c.Phase !== 'string' || !phasePattern.test(c.Phase) ||
        !integer(c.Assertions) || !Number.isSafeInteger(c.RunnerExitCode) ||
        typeof c.Seconds !== 'number' || !Number.isFinite(c.Seconds) || c.Seconds < 0 ||
        typeof c.InvariantsPreserved !== 'boolean' || typeof c.HardwareFree !== 'boolean') fail('Invalid acceptance case.')
    if (c.State === 'Passed') {
      if (c.RunnerExitCode !== 0 || c.Phase !== 'completed' || !c.InvariantsPreserved || !c.HardwareFree ||
          c.Assertions < 1 || typeof c.EdgeVersion !== 'string' || !edgePattern.test(c.EdgeVersion)) fail('Invalid passing case.')
      passed++; assertions += c.Assertions
    } else if (i !== r.Cases.length - 1 || c.Assertions !== 0 || c.EdgeVersion !== null || c.InvariantsPreserved || c.HardwareFree) fail('Invalid failed case.')
  }
  const unstable = r.Commit !== r.EndCommit || !r.EndWorkingTreeClean
  if (r.Selected !== expected.length || r.Attempted !== r.Cases.length || r.Attempted > r.Selected ||
      r.Passed !== passed || r.Failed !== r.Attempted - passed || r.Unattempted !== r.Selected - r.Attempted || r.Assertions !== assertions ||
      unstable !== (r.State === 'ProvenanceChanged') ||
      r.State === 'Completed' && (r.Failed !== 0 || r.Unattempted !== 0) ||
      r.State === 'Running' && (r.Failed !== 0 || r.Unattempted === 0) ||
      r.State === 'BuildFailed' && (r.Attempted !== 0 || r.BuildStep === null) ||
      r.State === 'StoppedOnFailure' && r.Failed !== 1 ||
      !['BuildFailed', 'ProvenanceChanged'].includes(r.State) && r.BuildStep !== null ||
      r.State === 'ProvenanceChanged' && r.BuildStep !== null && r.Attempted !== 0 ||
      r.FullAcceptancePassed !== (r.State === 'Completed' && r.Selection === 'Full' && !unstable)) fail('Invalid acceptance state/totals.')
  if (expectedProvenance && (expectedProvenance.clean !== true || r.Commit !== expectedProvenance.commit ||
      r.EndCommit !== expectedProvenance.commit || !r.EndWorkingTreeClean)) fail('Report does not match the current clean commit.')
  return r
}

function reportPath(root, requested) {
  const target = path.resolve(requested), relative = path.relative(root, target), name = path.basename(target)
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative) ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]*\.json$/.test(name) || /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(name)) fail('Report must be a new JSON file under .handoff.')
  safeParents(root, target)
  try { fs.lstatSync(target); fail('Report already exists.') } catch (error) { if (error.code !== 'ENOENT') throw error }
  fs.mkdirSync(path.dirname(target), { recursive: true })
  safeParents(root, target)
  return target
}
function safeParents(root, target) {
  let current = path.dirname(target)
  while (true) {
    try { const stat = fs.lstatSync(current); if (!stat.isDirectory() || stat.isSymbolicLink()) fail('Report directory must not traverse a file or link.') }
    catch (error) { if (error.code !== 'ENOENT') throw error }
    if (current === root) break
    const parent = path.dirname(current); if (parent === current) fail('Invalid report root.'); current = parent
  }
}
function writer(root, target) {
  let previous = null
  return report => {
    assertReport(report); safeParents(root, target)
    if (previous !== null && fs.readFileSync(target, 'utf8') !== previous) fail('Report changed outside this run.')
    const text = JSON.stringify(report, null, 2) + '\n', temp = `${target}.${require('node:crypto').randomUUID()}.tmp`
    let fd
    try {
      fd = fs.openSync(temp, 'wx'); fs.writeFileSync(fd, text); fs.fsyncSync(fd); fs.closeSync(fd); fd = undefined
      if (previous === null) { fs.linkSync(temp, target); fs.unlinkSync(temp) } else fs.renameSync(temp, target)
      previous = text
    } finally { if (fd !== undefined) fs.closeSync(fd); if (fs.existsSync(temp)) fs.unlinkSync(temp) }
  }
}

function execute(entries, options) {
  const report = createReport(entries, options.provenance())
  options.write(report)
  const persist = () => { refresh(report, options.provenance()); options.write(report) }
  for (const step of ['PosFixture', 'BrowserHost']) {
    if (report.State !== 'Running') break
    const built = options.build(step)
    if (!built) { report.State = 'BuildFailed'; report.BuildStep = step }
    persist()
  }
  if (report.State === 'Running') for (const entry of entries) {
    persist(); if (report.State !== 'Running') break
    const start = performance.now()
    const result = decode(entry, options.run(entry), Math.max(0, (performance.now() - start) / 1000))
    report.Cases.push(result)
    if (result.State === 'Failed') report.State = 'StoppedOnFailure'
    else if (report.Cases.length === entries.length) report.State = 'Completed'
    persist(); options.progress?.(result)
    if (report.State !== 'Running') break
  }
  return report
}
function argumentsFor(argv) {
  const selected = [], result = { list: false, report: null }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--list' && !result.list) result.list = true
    else if (argv[i] === '--suite' && i + 1 < argv.length) selected.push(argv[++i])
    else if (argv[i] === '--report' && result.report === null && i + 1 < argv.length) result.report = argv[++i]
    else fail('Invalid acceptance arguments.')
  }
  result.entries = plan(selected.length ? selected : undefined)
  if (result.list && result.report !== null || !result.list && !result.report) fail('Use --list or --report <new .handoff JSON path>.')
  return result
}
function main(argv) {
  const args = argumentsFor(argv)
  if (args.list) { console.log(args.entries.map(c => c.id).join('\n')); return 0 }
  const repo = path.resolve(__dirname, '../..'), root = path.join(repo, '.handoff')
  const capture = (file, input, timeout = 180000) => spawnSync(file, input, { cwd: repo, encoding: 'utf8', windowsHide: true, timeout, maxBuffer: 8 * 1024 * 1024 })
  const git = (...input) => { const r = capture('git', input); if (r.status !== 0) fail('Cannot verify repository state.'); return r.stdout.trim() }
  if (git('check-ignore', '.handoff/probe') !== '.handoff/probe') fail('Handoff reports must remain ignored.')
  const destination = reportPath(root, path.resolve(process.cwd(), args.report))
  const report = execute(args.entries, {
    provenance: () => ({ commit: git('rev-parse', 'HEAD'), clean: git('status', '--porcelain', '--untracked-files=all') === '' }),
    write: writer(root, destination),
    build: step => {
      const command = step === 'PosFixture'
        ? 'npm run build --workspace apps/pos-web -- --mode browser-fixture; exit $LASTEXITCODE'
        : 'dotnet build tests/Pos.PcPos.BrowserHost --verbosity quiet; exit $LASTEXITCODE'
      const result = capture('pwsh', ['-NoProfile', '-NonInteractive', '-Command', command])
      console.log(`Cancelled bill acceptance ${step}: ${result.status === 0 ? 'PASS' : 'FAIL'}`)
      return result.status === 0 && !result.error && !result.signal
    },
    run: entry => capture(process.execPath, [path.join(__dirname, entry.suite.runner), 'apps/pos-web/dist', entry.name]),
    progress: c => console.log(`${c.Id}: ${c.State} (${c.Phase})`),
  })
  console.log(`Cancelled bill acceptance: ${report.Selection}, ${report.State}, ${report.Passed}/${report.Selected}, ${report.Assertions} assertions`)
  console.log(`Full acceptance passed: ${report.FullAcceptancePassed}`)
  return report.State === 'Completed' ? 0 : 1
}
module.exports = { suites, plan, decode, createReport, refresh, assertReport, reportPath, writer, execute, argumentsFor, main }
if (require.main === module) {
  try { process.exitCode = main(process.argv.slice(2)) } catch (error) { console.error(error.message); process.exitCode = 1 }
}

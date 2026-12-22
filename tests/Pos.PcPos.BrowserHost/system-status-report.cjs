const fs = require('node:fs'), path = require('node:path'), { execFileSync } = require('node:child_process')

function inspectReport(acceptance, requested, options = {}) {
  const repository = path.resolve(options.repository ?? path.resolve(__dirname, '../..')), root = path.join(repository, '.handoff')
  const provenance = options.provenance ?? (() => {
    try {
      const git = args => execFileSync('git', args, { cwd: repository, encoding: 'utf8', windowsHide: true, stdio: ['ignore','pipe','pipe'] }).trim()
      if (git(['check-ignore', '.handoff/probe']) !== '.handoff/probe') throw new Error()
      return { commit: git(['rev-parse', 'HEAD']), clean: git(['status', '--porcelain', '--untracked-files=all']) === '' }
    } catch { throw new Error('Cannot verify the current repository provenance.') }
  })
  const before = provenance()
  if (!/^[0-9a-f]{40}$/.test(before.commit) || before.clean !== true) throw new Error('A clean committed worktree is required.')
  if (typeof requested !== 'string' || !requested.trim()) throw new Error('Select an existing .handoff JSON report.')
  const target = path.resolve(repository, requested), relative = path.relative(root, target), name = path.basename(target)
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative) ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]*\.json$/.test(name) || /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(name)) throw new Error('Report must be an existing JSON file under .handoff.')
  let report
  try {
    let current = path.dirname(target)
    while (true) {
      const stat = fs.lstatSync(current)
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error()
      if (path.relative(root, current) === '') break
      const parent = path.dirname(current)
      if (parent === current) throw new Error()
      current = parent
    }
    const info = fs.lstatSync(target)
    if (!info.isFile() || info.isSymbolicLink() || info.size > 4 * 1024 * 1024) throw new Error()
    const bytes = fs.readFileSync(target), text = bytes.toString('utf8')
    if (!Buffer.from(text, 'utf8').equals(bytes)) throw new Error()
    report = JSON.parse(text)
    if (JSON.stringify(report, null, 2) + '\n' !== text) throw new Error()
  } catch { throw new Error('Cannot read a canonical System status report.') }
  acceptance.assertReport(report, before)
  if (report.State !== 'Completed' || report.Selection !== 'Full' || report.FullAcceptancePassed !== true) throw new Error('Complete full System status acceptance is required.')
  const after = provenance()
  if (after.clean !== true || after.commit !== before.commit) throw new Error('Repository provenance changed during inspection.')
  return Object.freeze({ Suite: report.Suite, ManifestVersion: report.ManifestVersion, State: report.State,
    Commit: report.Commit, WorkingTreeClean: true, Passed: report.Passed, Selected: report.Selected,
    Assertions: report.Assertions, FullAcceptancePassed: true, Suites: Object.freeze(acceptance.suites.map(suite => {
      const cases = report.Cases.filter(c => c.Suite === suite.name)
      return Object.freeze({ Name: suite.name, Passed: cases.length, Selected: suite.cases.length, Assertions: cases.reduce((sum,c) => sum + c.Assertions,0) })
    })) })
}
module.exports = { inspectReport }

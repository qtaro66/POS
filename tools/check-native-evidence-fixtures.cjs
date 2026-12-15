// SPDX-License-Identifier: MPL-2.0
// Focused regression guard for CodeQL js/incomplete-sanitization in native evidence fixtures.
// This source policy supplements the required remote CodeQL check; it does not replace it.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process'), ts = require('typescript')
function inspect(source, file = 'fixture.cjs') {
 const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS), findings = []
 if (tree.parseDiagnostics.length) throw new Error('Cannot parse native evidence source: ' + file)
 function visit(node) {
  if (ts.isCallExpression(node)) {
   const callee = node.expression, member = ts.isPropertyAccessExpression(callee) ? callee.name.text : ts.isElementAccessExpression(callee) && ts.isStringLiteralLike(callee.argumentExpression) ? callee.argumentExpression.text : null
   const first = node.arguments[0]
   // Whole literal structural metacharacters only: ordinary key/timestamp replacements stay valid.
   if (member === 'replace' && first && ts.isStringLiteralLike(first) && /^[{}\[\]"'\\<>&]+$/.test(first.text)) {
    const location = tree.getLineAndCharacterOfPosition(node.getStart(tree)); findings.push({ file, line: location.line + 1 })
   }
  }
  ts.forEachChild(node, visit)
 }
 visit(tree); return findings
}
function selfTest() {
 const samples = [
  [`value.replace('{', '{"Case":"Foreign",')`, 1],
  [`value.replace("{{", "{{x")`, 1],
  [`value . replace (\n '{' , 'new')`, 1],
  [`value['replace']('{', 'new')`, 1],
  [String.raw`value.replace('\u007b', 'new')`, 1],
  [`value.replaceAll('{', 'new')`, 0],
  [`value.replace(/\\{/g, 'new')`, 0],
  [`value.replace('"Assertions":7', '"Assertions":0,"Assertions":7')`, 0],
  [`value.replace('.000Z', 'Z')`, 0],
  [`// value.replace('{', 'new')\nconst quoted = "value.replace('{', 'new')"`, 0],
  [`prefix + '{"Case":"Foreign",' + JSON.stringify(record).slice(1)`, 0],
 ]
 for (const [source, count] of samples) assert.equal(inspect(source).length, count)
 assert.throws(() => inspect('function broken('))
 return samples.length + 1
}
function main(args) {
 if (args.length && (args.length !== 1 || args[0] !== '--self-test')) throw new Error('Use no arguments or --self-test.')
 if (args.length) console.log('Native evidence source self-test: ' + selfTest() + '/12 passed')
 const repo = path.resolve(__dirname, '..'), files = [...new Set(execFileSync('git', ['-C', repo, 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', 'tests/Pos.PcPos.BrowserHost/*.cjs'], { encoding: 'utf8', windowsHide: true }).split('\0').filter(Boolean))].sort()
 if (!files.length) throw new Error('Native evidence source files are required.')
 const findings = files.flatMap(file => inspect(fs.readFileSync(path.join(repo, file), 'utf8'), file))
 for (const item of findings) console.error(item.file + ':' + item.line + ': first-only structural replacement; use explicit fixture construction or an appropriate global operation.')
 if (findings.length) return 1
 console.log('Native evidence source guard: PASS (' + files.length + ' files)'); return 0
}
module.exports = { inspect, selfTest, main }
if (require.main === module) { try { process.exitCode = main(process.argv.slice(2)) } catch (error) { console.error(error.message); process.exitCode = 1 } }

import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'

const ts = createRequire(path.resolve('web/package.json'))('typescript')
const [output, tool = 'gocyclo'] = process.argv.slice(2)
function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const name = path.join(dir, entry.name)
    return entry.isDirectory() ? walk(name) : [name]
  })
}
const go = [...walk('cmd'), ...walk('internal'), ...fs.readdirSync('web').map(f => path.join('web', f))]
  .filter(f => f.endsWith('.go') && !f.endsWith('_test.go'))
const scan = spawnSync(tool, ['-over', '15', ...go], { encoding: 'utf8' })
if (scan.error || ![0, 1].includes(scan.status) || scan.stderr.trim()) throw scan.error || new Error(scan.stderr)
const rows = scan.stdout.trim().split(/\r?\n/).filter(Boolean).map(line => {
  const m = /^(\d+) \S+ (\S+) (.+):(\d+):\d+$/.exec(line)
  if (!m) throw new Error(line)
  return { source: m[3].replaceAll('\\', '/'), line: +m[4], function: m[2], complexity: +m[1] }
})
const decisions = new Set([ts.SyntaxKind.IfStatement, ts.SyntaxKind.ForStatement, ts.SyntaxKind.ForOfStatement,
  ts.SyntaxKind.ForInStatement, ts.SyntaxKind.WhileStatement, ts.SyntaxKind.DoStatement, ts.SyntaxKind.CaseClause,
  ts.SyntaxKind.ConditionalExpression, ts.SyntaxKind.CatchClause])
const conditions = new Set([ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken])
function inspect(node, file, name) {
  if (ts.isFunctionLike(node) && node.body) {
    let complexity = 1
    function cost(part) {
      if (part !== node.body && ts.isFunctionLike(part)) return
      if (decisions.has(part.kind) || (ts.isBinaryExpression(part) && conditions.has(part.operatorToken.kind))) complexity++
      ts.forEachChild(part, cost)
    }
    cost(node.body)
    if (complexity > 15) rows.push({ source: name.replaceAll('\\','/'), line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1,
      function: node.name?.getText(file) ?? node.parent.name?.getText(file) ?? '(callback)', complexity })
  }
  ts.forEachChild(node, c => inspect(c, file, name))
}
for (const name of [...walk('web/src'), ...walk('web/public/assets')]) {
  if (!/\.(?:tsx?|js)$/.test(name) || /\.(?:test|spec)\.[jt]sx?$/.test(name)) continue
  const file = ts.createSourceFile(name, fs.readFileSync(name, 'utf8'), ts.ScriptTarget.Latest, true)
  inspect(file, file, name)
}
rows.sort((a,b) => b.complexity-a.complexity || a.source.localeCompare(b.source) || a.line-b.line)
fs.writeFileSync(output, JSON.stringify({ threshold: 15, functions: rows }, null, 2) + '\n')
console.log('Functions above 15: ' + rows.length)

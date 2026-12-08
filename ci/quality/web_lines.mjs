import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { createRequire, stripTypeScriptTypes } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const [dist, browserDir, unitDir, out] = process.argv.slice(2).map(v => path.resolve(v))
if (!out) throw new Error('web_lines.mjs <web/dist> <browser-v8> <node-v8> <output.json>')
const webRoot = path.resolve('web')
const app = createRequire(path.join(webRoot, 'package.json'))
const tools = process.env.SG_QUALITY_DEPENDENCIES
  ? createRequire(path.resolve(process.env.SG_QUALITY_DEPENDENCIES, 'package.json'))
  : createRequire(import.meta.url)
const { convert } = await import(pathToFileURL(tools.resolve('ast-v8-to-istanbul')))
const { mergeScriptCovs } = tools('@bcoe/v8-coverage')
const { parseAst } = app('rollup/parseAst')
const { transformSync } = app('esbuild')
const records = new Map()
const own = new Map()

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const name = path.join(dir, entry.name)
    return entry.isDirectory() ? walk(name) : [name]
  })
}
for (const file of [...walk(path.join(webRoot, 'src')), ...walk(path.join(webRoot, 'public', 'assets'))]) {
  if (!/\.(?:[cm]?[jt]sx?)$/.test(file) || /\.(?:test|spec)\.[cm]?[jt]sx?$|\.d\.[cm]?ts$/.test(file)) continue
  own.set(file, fs.readFileSync(file, 'utf8'))
  records.set(file, { lines: new Set(), hit: new Set() })
}
function empty(code) {
  return [{ functionName: '', isBlockCoverage: true, ranges: [{ startOffset: 0, endOffset: code.length, count: 0 }] }]
}
async function convertScript(file, code, functions, sourceMap, inventory = false) {
  const mapped = await convert({ ast: parseAst(code), code, wrapperLength: 0, sourceMap,
    coverage: { scriptId: '0', url: pathToFileURL(file).href, functions } })
  for (const [name, data] of Object.entries(mapped)) {
    const target = records.get(path.normalize(name))
    if (!target) continue
    for (const [id, loc] of Object.entries(data.statementMap)) {
      if (inventory) target.lines.add(loc.start.line)
      if (!inventory && target.lines.has(loc.start.line) && data.s[id] > 0) target.hit.add(loc.start.line)
    }
  }
}

// Даже файл, удалённый tree-shaking или ни разу не открытый, получает нулевой исходный профиль.
for (const [file, original] of own) {
  if (file.endsWith('.js')) {
    await convertScript(file, original, empty(original), undefined, true)
    continue
  }
  const loader = path.extname(file).slice(1)
  const result = transformSync(original, { loader, jsx: 'automatic', format: 'esm', target: 'esnext',
    sourcefile: path.basename(file), sourcemap: 'external' })
  await convertScript(file, result.code, empty(result.code), JSON.parse(result.map), true)
}

function jsonFiles(dir) {
  const paths = walk(dir).filter(name => name.endsWith('.json'))
  if (paths.length === 0) throw new Error('Пустой каталог V8: ' + dir)
  return paths.map(name => JSON.parse(fs.readFileSync(name, 'utf8')))
}
const grouped = new Map()
const development = new Map()
for (const entries of jsonFiles(browserDir)) {
  for (const { name, sha256, functions, module, source } of entries) {
    if (module) {
      const sourceFile = path.resolve(webRoot, module)
      if (!own.has(sourceFile)) throw new Error('Неизвестный модуль Vite: ' + module)
      const key = createHash('sha256').update(source).digest('hex') + ':' + module
      const observation = development.get(key) || { sourceFile, code: source, snapshots: [] }
      observation.snapshots.push({ scriptId: '0', url: module, functions })
      development.set(key, observation)
      continue
    }
    if (path.basename(name) !== name) throw new Error('Недопустимое имя JS')
    const observations = grouped.get(name) || { sha256, snapshots: [] }
    if (observations.sha256 !== sha256) throw new Error('В браузере смешаны сборки: ' + name)
    observations.snapshots.push({ scriptId: '0', url: name, functions })
    grouped.set(name, observations)
  }
}
if (![...grouped.keys()].some(s => s.startsWith('app-'))) throw new Error('Нет профиля приложения Chromium')
if (!development.size) throw new Error('Нет профиля браузерных тестов polling')
for (const { sourceFile, code, snapshots } of development.values()) {
  const inline = /sourceMappingURL=data:application\/json[^,]*;base64,([A-Za-z0-9+/=]+)/.exec(code)
  if (!inline) throw new Error('Модуль без исходной карты Vite: ' + path.basename(sourceFile))
  const map = JSON.parse(Buffer.from(inline[1], 'base64'))
  if (map.sources.length !== 1 || map.sourcesContent[0].replaceAll('\r\n', '\n') !== own.get(sourceFile).replaceAll('\r\n', '\n'))
    throw new Error('Карта Vite отличается от исходника: ' + path.basename(sourceFile))
  map.sources = [path.basename(sourceFile)]
  await convertScript(sourceFile, code, mergeScriptCovs(snapshots).functions, map)
}
for (const [name, { sha256, snapshots }] of grouped) {
  const file = path.join(dist, 'assets', name)
  const code = fs.readFileSync(file, 'utf8')
  if (createHash('sha256').update(code).digest('hex') !== sha256) throw new Error('Сборка и профиль Chromium различаются: ' + name)
  const functions = mergeScriptCovs(snapshots).functions
  const publicFile = path.join(webRoot, 'public/assets', name)
  if (own.has(publicFile)) {
    if (own.get(publicFile) !== code) throw new Error('Поставляемый JS отличается от исходника: ' + name)
    await convertScript(publicFile, code, functions)
    continue
  }
  const map = JSON.parse(fs.readFileSync(file + '.map', 'utf8'))
  for (const [i, source] of map.sources.entries()) {
    const src = path.resolve(path.dirname(file), source)
    if (own.has(src) && own.get(src).replaceAll('\r\n', '\n') !== map.sourcesContent[i]?.replaceAll('\r\n', '\n'))
      throw new Error('Карта сборки отличается от исходника: ' + source)
  }
  await convertScript(file, code, functions, map)
}
let unitModules = 0
for (const profile of jsonFiles(unitDir)) {
  for (const script of profile.result) {
    if (!script.url.startsWith('file:')) continue
    const file = fileURLToPath(script.url)
    if (!own.has(file)) continue
    const code = file.endsWith('.ts') ? stripTypeScriptTypes(own.get(file), { mode: 'strip', sourceUrl: script.url }) : own.get(file)
    if (script.functions[0].ranges[0].endOffset !== code.length) throw new Error('Не совпали позиции Node.js: ' + path.basename(file))
    await convertScript(file, code, script.functions)
    unitModules++
  }
}
if (unitModules === 0) throw new Error('Нет профиля запуска модульных тестов Node.js')
const byFile = {}
for (const [file, { lines, hit }] of records) {
  const name = path.relative('.', file).split(path.sep).join('/')
  byFile[name] = { Lines: [...lines].sort((a,b) => a-b), Covered: [...hit].sort((a,b) => a-b) }
}
fs.writeFileSync(out, JSON.stringify(byFile))

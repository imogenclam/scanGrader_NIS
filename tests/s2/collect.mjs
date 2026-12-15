import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const root = import.meta.dirname
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

async function checkInputs() {
  const checksums = await readFile(join(root, 'checksums.sha256'))
  const expected = new Map()
  for (const line of checksums.toString('utf8').trimEnd().split(/\r?\n/)) {
    const match = /^([a-f0-9]{64}) {2}(cases\/S2-\d\d\.(?:pdf|tex))$/.exec(line)
    if (!match || expected.has(match[2])) throw new Error('Повреждена опись checksums.sha256.')
    expected.set(match[2], match[1])
  }
  const manifest = await readFile(join(root, 'manifest.json'))
  const { cases } = JSON.parse(manifest.toString('utf8'))
  if (expected.size !== 40 || cases.length !== 20) throw new Error('Требуются 20 пар PDF и TeX.')
  const worklist = []
  for (let i = 1; i <= 20; i++) {
    const id = 'S2-' + String(i).padStart(2, '0')
    const item = cases.find(entry => entry.id === id)
    const pdf = 'cases/' + id + '.pdf'
    const reference = 'cases/' + id + '.tex'
    if (item?.pdf !== pdf || item.reference !== reference || !item.calculation?.trim() || !item.proof?.trim()) {
      throw new Error('Неполная запись в manifest.json для ' + id)
    }
    for (const path of [pdf, reference]) {
      if (sha256(await readFile(join(root, path))) !== expected.get(path)) throw new Error('Не совпал SHA-256 ' + path)
    }
    worklist.push({ id, pdf, reference, statement: item.calculation + '\n' + item.proof })
  }
  return { set_checksums_sha256: sha256(checksums), manifest_sha256: sha256(manifest), worklist }
}

function checkExpert(path, python) {
  const env = { PATH: process.env.PATH }
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot
  const result = spawnSync(python, ['-I', '-B', '-X', 'utf8', join(root, 'evaluate.py'), '--check-expert', '--expert', resolve(path)],
    { encoding: 'utf8', env, windowsHide: true })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(result.stderr.trim() || 'Не удалось проверить экспертную разметку.')
  return JSON.parse(result.stdout)
}

async function main() {
  const { values } = parseArgs({ options: {
    expert: { type: 'string' }, python: { type: 'string' }, 'prepare-paid-run': { type: 'string' },
  } })
  const destination = values['prepare-paid-run']
  if (values.expert === '') throw new Error('Укажите путь к файлу экспертной разметки.')
  if (destination !== undefined && (!destination || !values.expert)) {
    throw new Error('Для подготовки платной серии укажите новый файл журнала и --expert с утверждённой разметкой.')
  }
  const inputs = await checkInputs()
  const labels = values.expert && checkExpert(values.expert, values.python ?? (process.platform === 'win32' ? 'python' : 'python3'))
  console.log('Проверены 20 PDF и 20 эталонов TeX. Внешних запросов: 0.')
  if (labels) console.log('Версия экспертной разметки:', labels.expert_version)
  if (!destination) return
  const journal = { run_id: 's2-' + randomUUID(), started_at: new Date().toISOString(), finished_at: null,
    ...labels, ...inputs, attempts: [] }
  await writeFile(destination, JSON.stringify(journal, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
  console.log('Создан журнал с пустым массивом наблюдений:', destination)
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 2
})

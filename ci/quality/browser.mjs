import { createHash, randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

// Сбор включается только для специальной тестовой сборки с картами исходников.
export async function startBrowserCoverage(page) {
  if (process.env.SG_BROWSER_COVERAGE) {
    await page.coverage.startJSCoverage({ resetOnNavigation: false })
  }
}

export async function saveBrowserCoverage(page) {
  const out = process.env.SG_BROWSER_COVERAGE
  if (!out || page.isClosed()) return
  const scripts = []
  for (const { url, source, functions } of await page.coverage.stopJSCoverage()) {
    if (!url.startsWith('http:') || !source) continue
    const route = new URL(url).pathname
    if (route.startsWith('/src/') && /\.[cm]?[jt]sx?$/.test(route)) {
      scripts.push({ module: route.slice(1), source, functions })
      continue
    }
    if (!/^\/assets\/[\w.-]+\.js$/.test(route)) continue
    scripts.push({ name: path.basename(route), sha256: createHash('sha256').update(source).digest('hex'), functions })
  }
  await mkdir(out, { recursive: true })
  await writeFile(path.join(out, randomUUID() + '.json'), JSON.stringify(scripts))
}

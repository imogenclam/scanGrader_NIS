import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import path from 'node:path'

const chunks = []
for await (const chunk of process.stdin) chunks.push(chunk)
const fixture = JSON.parse(Buffer.concat(chunks).toString('utf8'))
assert.match(fixture.base, /^http:\/\/127\.0\.0\.1:\d+$/)
const require = createRequire(path.join(process.argv[2], 'web', 'package.json'))
const { chromium } = require('playwright-core')
const browser = await chromium.launch({ executablePath: process.argv[3], headless: true,
  args: ['--disable-background-networking', '--disable-sync', '--no-first-run'] })

async function exercise(role, user) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ru-RU', reducedMotion: 'reduce' })
  const offsite = []
  await ctx.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (['http:', 'https:'].includes(url.protocol) && url.origin !== fixture.base) {
      offsite.push(url.origin)
      await route.abort()
    } else await route.continue()
  })
  if (user.token) await ctx.addCookies([{ name: 'sg_session', value: user.token, url: fixture.base, httpOnly: true }])
  const page = await ctx.newPage()
  page.setDefaultTimeout(10000)
  const pages = {}, files = {}
  async function visit(key, route, allowed, visible) {
    try {
      await page.goto(fixture.base + route, { waitUntil: 'domcontentloaded' })
      if (allowed) {
        await visible()
        pages[key] = 'visible'
      } else if (!user.token) {
        await page.locator('#login').waitFor()
        assert.doesNotMatch(await page.locator('body').innerText(), /(DRAFT|FINAL)-MARK-|SEC assignment|SEC subject/)
        pages[key] = 'login'
      } else {
        await page.getByText(/Нет доступа к (предмету|работе)/).first().waitFor()
        assert.equal(await page.getByRole('button', { name: /Черновик ИИ/ }).count(), 0)
        assert.doesNotMatch(await page.locator('body').innerText(), /(DRAFT|FINAL)-MARK-/)
        pages[key] = 'denied'
      }
    } catch (err) {
      throw new Error(role + ' ' + key + ': ' + err.message)
    }
  }
  async function file(key, route, allowed, sha) {
    const actual = await page.evaluate(async url => {
      const res = await fetch(url, { credentials: 'same-origin', cache: 'no-store' })
      if (!res.ok) {
        const error = await res.json()
        return { status: res.status, keys: Object.keys(error), leaks: /DRAFT-MARK-|FINAL-MARK-|CTX-|SEC subject|SEC assignment|Reference for synthetic assignment/.test(error.error) }
      }
      const hash = await crypto.subtle.digest('SHA-256', await res.arrayBuffer())
      return { status: res.status, hash: [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2,'0')).join('') }
    }, route)
    assert.deepEqual(actual, allowed ? { status: 200, hash: sha } : { status: user.token ? 403 : 401, keys: ['error'], leaks: false },
      role + ' ' + key)
    files[key] = actual.status
  }
  try {
    await visit('subjects', '/classroom/subjects', !!user.token, async () => {
      await page.getByRole('heading', { name: 'Мои предметы' }).waitFor()
      for (const s of fixture.subjects) {
        const title = page.getByText(s.title, { exact: true })
        if (user.subjects.includes(s.id)) await title.first().waitFor()
        else assert.equal(await title.count(), 0)
      }
    })
    for (const s of fixture.subjects) {
      await visit('subject-' + s.id, '/classroom/subjects/' + s.id, user.subjects.includes(s.id), async () => {
        await page.getByText(s.title, { exact: true }).first().waitFor()
        for (const a of fixture.assignments.filter(a => a.subject === s.id)) {
          await page.getByText(a.title, { exact: true }).first().waitFor()
        }
      })
    }
    for (const a of fixture.assignments) {
      const allowed = user.subjects.includes(a.subject)
      await visit('assignment-' + a.id, '/classroom/assignments/' + a.id, allowed, async () => {
        await page.getByText(a.title, { exact: true }).first().waitFor()
        const link = page.locator('a[href="/api/assignments/' + a.id + '/reference"]')
        if (user.teacher) await link.first().waitFor()
        else assert.equal(await link.count(), 0)
      })
      await file('reference-' + a.id, '/api/assignments/' + a.id + '/reference', allowed && user.teacher, a.ref)
    }
    for (const w of fixture.works) {
      const allowed = user.subjects.includes(w.subject) && (user.teacher || user.user === w.owner)
      await visit('work-' + w.id, '/classroom/submissions/' + w.id + '/view', allowed, async () => {
        await page.getByRole('heading', { name: new RegExp(w.title) }).first().waitFor()
        await page.waitForFunction(() => [...document.querySelectorAll('canvas')].some(c => c.width > 100 && c.height > 100))
        if (w.state === 'approved') await page.getByText(w.final[0].comment, { exact: true }).first().waitFor()
        else if (!user.teacher) await page.getByText(/Баллы и комментарии появятся после утверждения/).first().waitFor()
        const draft = page.getByRole('button', { name: /Черновик ИИ/ })
        if (user.teacher) {
          await draft.click()
          await page.getByRole('dialog').getByText(w.draft[0].comment, { exact: true }).waitFor()
          await page.keyboard.press('Escape')
        } else {
          assert.equal(await draft.count(), 0)
          assert.doesNotMatch(await page.locator('body').innerText(), /DRAFT-MARK-/)
        }
      })
      await file('pdf-' + w.id, '/api/submissions/' + w.id + '/pdf', allowed, w.pdf)
    }
    for (const sid of [1, 2]) {
      const w = fixture.works.find(item => item.subject === sid && item.state === 'draft')
      const allowed = user.subjects.includes(sid) && (user.teacher || user.user === w.owner)
      await visit('annotate-' + w.id, '/classroom/submissions/' + w.id + '/annotate', allowed, async () => {
        await page.getByRole('heading', { name: new RegExp(w.title) }).first().waitFor()
        const inputs = page.locator('[data-grade-input]')
        if (user.teacher) {
          await inputs.first().waitFor()
          assert.equal(await page.locator('#comment-1').first().inputValue(), w.draft[0].comment)
        } else {
          await page.getByText(/Баллы и комментарии появятся после утверждения/).first().waitFor()
          assert.equal(await inputs.count(), 0)
          assert.equal(await page.getByRole('button', { name: /Черновик ИИ/ }).count(), 0)
        }
      })
    }
    assert.equal(offsite.length, 0)
    return [role, { pages, files }]
  } finally {
    await ctx.close()
  }
}
try {
  const results = await Promise.all(Object.entries(fixture.roles).map(([role, user]) => exercise(role, user)))
  process.stdout.write(JSON.stringify({ browser: browser.version(), roles: Object.fromEntries(results) }))
} finally {
  await browser.close()
}

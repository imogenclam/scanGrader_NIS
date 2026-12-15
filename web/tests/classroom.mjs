import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { chromium } from 'playwright-core'
import { examplePDF, withService } from '../../tests/fixture.mjs'
import { startBrowserCoverage, saveBrowserCoverage } from '../../ci/quality/browser.mjs'
import { checkAssignmentEditor, checkRejectedAssignmentDraft } from './editor-checks.mjs'

const binary = process.argv[2]
if (!binary) throw new Error('Передайте путь к исполняемому файлу Scan Grader.')
const screenshots = process.env.SG_SCREENSHOTS
if (screenshots) await mkdir(screenshots, { recursive: true })

async function screenshot(page, name) {
  if (screenshots) await page.screenshot({ path: path.join(screenshots, name + '.png'), animations: 'disabled' })
}

async function newestCode(dir, email) {
  const names = (await readdir(path.join(dir, 'mail'))).sort().reverse()
  for (const name of names) {
    const letter = await readFile(path.join(dir, 'mail', name), 'utf8')
    if (letter.includes(email)) {
      const code = /Код:\s*(\d{6})/u.exec(letter)?.[1]
      if (code) return code
    }
  }
  throw new Error('В тестовом ящике нет кода для указанного адреса.')
}

async function checkNarrowForm(page) {
  const viewport = page.viewportSize()
  await page.setViewportSize({ width: 320, height: 700 })
  const form = page.locator('form').first()
  await form.waitFor()
  const clipped = await form.evaluate(el => {
    const bounds = el.getBoundingClientRect()
    return [...el.querySelectorAll('input, textarea, button, a')].filter(control => {
      const rect = control.getBoundingClientRect()
      return rect.width && (rect.left < bounds.left - 1 || rect.right > bounds.right + 1)
    }).map(control => control.id || control.textContent.trim())
  })
  assert.deepEqual(clipped, [], 'Поля и действия должны помещаться в ширину формы на ' + new URL(page.url()).pathname)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.setViewportSize(viewport)
}

async function register(page, base, dataDir, name, role, byLink = false) {
  const password = randomBytes(16).toString('hex')
  const email = name + '@example.org'
  if (byLink) await page.getByRole('link', { name: 'Создать аккаунт', exact: true }).click()
  else await page.goto(base + '/register')
  if (role === 'teacher') {
    await page.getByRole('button', { name: /Преподаватель/ }).click()
    await page.locator('#teacher-note').fill('Учебная кафедра')
  }
  await checkNarrowForm(page)
  await page.locator('#last-name').fill('Тестов')
  await page.locator('#first-name').fill(role === 'teacher' ? 'Преподаватель' : 'Студент')
  await page.locator('#login').fill(name)
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(password)
  await page.locator('#password2').fill(password)
  if (role === 'teacher') {
    await page.locator('#password2').fill(password + 'x')
    await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
    await page.getByText('Пароли не совпадают', { exact: true }).waitFor()
    await page.locator('#password2').fill(password)
  }
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
  await page.locator('#code').waitFor()
  assert.ok((await page.locator('body').innerText()).includes('data/mail'))
  if (role === 'teacher') {
    const saved = await page.evaluate(() => JSON.parse(sessionStorage.getItem('sg_register_progress')))
    assert.equal(saved.pendingEmail, email)
    assert.equal(saved.role, 'teacher')
    assert.ok(!JSON.stringify(saved).includes(password))
    await page.reload()
    await page.locator('#code').waitFor()
  }
  await page.locator('#code').fill(await newestCode(dataDir, email))
  await page.getByRole('button', { name: 'Подтвердить', exact: true }).click()
  await page.locator('[data-app-shell]').waitFor()
  return { email, password }
}

async function login(page, base, login, password, tryWrong = false) {
  await page.goto(base + '/login')
  await page.locator('#login').fill(login)
  await page.getByRole('button', { name: 'Далее', exact: true }).click()
  if (tryWrong) {
    await page.locator('#password').fill('incorrect-demo-password')
    await page.getByRole('button', { name: 'Войти', exact: true }).click()
    await page.getByRole('alert').filter({ hasText: 'Неверный пароль' }).waitFor()
  }
  await page.locator('#password').fill(password)
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await page.locator('[data-app-shell]').waitFor()
}

async function checkPasswordLayout(page) {
  await page.locator('#login').fill('student@example.org')
  await page.getByRole('button', { name: 'Далее', exact: true }).click()
  await page.locator('#password').fill('test-password')
  await page.evaluate(() => document.fonts.ready)

  const session = await page.context().newCDPSession(page)
  try {
    await session.send('DOM.enable')
    await session.send('CSS.enable')
    const { root } = await session.send('DOM.getDocument')
    const { nodeId } = await session.send('DOM.querySelector', { nodeId: root.nodeId, selector: 'label[for="password"]' })
    const { fonts } = await session.send('CSS.getPlatformFontsForNode', { nodeId })
    assert.ok(fonts.length && fonts.every(font => font.isCustomFont && font.familyName === 'Golos Text'),
      'Русское слово «Пароль» должно быть отрисовано локальным Golos Text: ' + JSON.stringify(fonts))
  } finally {
    await session.detach()
  }

  for (const width of [320, 1360]) {
    await page.setViewportSize({ width, height: width === 320 ? 700 : 860 })
    const sizes = await page.evaluate(() => {
      const rect = selector => document.querySelector(selector).getBoundingClientRect()
      const label = rect('label[for="password"]')
      const field = rect('#password')
      const button = rect('button[type=submit]')
      const forgot = rect('a[href="/forgot"]')
      const signup = rect('a[href="/register"]')
      return {
        labelGap: field.top - label.bottom, buttonGap: button.top - field.bottom,
        footerGap: forgot.top - button.bottom, linkGap: signup.top - forgot.bottom,
        font: getComputedStyle(document.querySelector('#password')).fontSize,
        pageWidth: document.documentElement.scrollWidth,
      }
    })
    console.log('Форма входа, ширина', width, 'px, Golos Text', sizes)
    assert.ok(sizes.labelGap >= 0 && sizes.labelGap <= 8)
    assert.ok(sizes.buttonGap >= 0 && sizes.buttonGap <= 10)
    assert.ok(sizes.footerGap >= sizes.buttonGap + 8 && sizes.footerGap <= 28)
    assert.ok(sizes.linkGap >= 0 && sizes.linkGap <= 6)
    assert.ok(parseFloat(sizes.font) >= 16 && sizes.pageWidth <= width)
    await screenshot(page, width === 320 ? 'login-password-mobile' : 'login-password')
  }
}

async function pdfRendered(page) {
  await page.waitForFunction(() => [...document.querySelectorAll('canvas')].some(canvas => {
    if (canvas.width < 128 || canvas.height < 128) return false
    const ctx = canvas.getContext('2d')
    if (!ctx) return false
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
    let dark = false
    let white = false
    for (let i = 0; i < data.length; i += 16) {
      if (data[i + 3] < 250) continue
      if (data[i] < 120) dark = true
      if (data[i] > 240) white = true
      if (dark && white) return true
    }
    return false
  }))
}

async function checkClassroom(browser, { base, dataDir, teacherPassword }) {
  const errors = []
  const foreign = []
  const requests = []
  const contexts = []
  async function openUser() {
    const context = await browser.newContext({ viewport: { width: 1360, height: 860 }, locale: 'ru-RU', reducedMotion: 'reduce' })
    contexts.push(context)
    const page = await context.newPage()
    await startBrowserCoverage(page)
    page.setDefaultTimeout(15_000)
    page.on('pageerror', err => errors.push(err.message))
    page.on('response', response => {
      const url = new URL(response.url())
      if (url.pathname.startsWith('/api/')) requests.push([response.request().method(), url.pathname, response.status()])
    })
    page.on('request', req => {
      const url = new URL(req.url())
      if (/^https?:$/.test(url.protocol) && url.origin !== base) foreign.push(url.origin)
    })
    return page
  }
  try {
    const teacher = await openUser()
    await teacher.goto(base)
    await teacher.locator('#login').waitFor()
    await teacher.evaluate(() => document.fonts.ready)
    await screenshot(teacher, 'login')
    await checkPasswordLayout(teacher)
    const instructor = await register(teacher, base, dataDir, 'teacher-demo', 'teacher')
    execFileSync(path.resolve(binary), ['-data', dataDir, '-approve-teacher', 'teacher-demo'], { cwd: dataDir, windowsHide: true, stdio: 'pipe' })
    await login(teacher, base, instructor.email, instructor.password)
    await teacher.goto(base + '/classroom/subjects')
    await teacher.getByRole('heading', { name: 'Мои предметы', exact: true }).waitFor()
    await teacher.getByText('Создайте первый предмет', { exact: true }).waitFor()
    const sidebar = teacher.getByRole('complementary')
    await sidebar.getByRole('button', { name: 'Свернуть меню' }).click()
    await sidebar.getByRole('button', { name: 'Развернуть меню' }).click()
    const createSubject = teacher.getByRole('main').getByRole('link', { name: 'Создать предмет', exact: true })
    assert.equal(await createSubject.count(), 1)
    await screenshot(teacher, 'empty-subjects')
    await createSubject.click()
    await checkNarrowForm(teacher)
    await teacher.locator('#title').fill('Алгебра')
    await teacher.locator('#description').fill('Письменные работы по математике')
    await teacher.locator('form button[type=submit]').click()
    await teacher.waitForURL(/\/classroom\/subjects\/\d+$/)
    const subjectURL = teacher.url()
    const inviteButton = teacher.getByRole('button', { name: /Код:/ }).first()
    const code = (await inviteButton.innerText()).match(/[A-Z0-9]{6}/)?.[0]
    assert.ok(code)
    assert.equal(await teacher.getByRole('button', { name: /Код:/ }).count(), 1)
    await teacher.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base })
    await inviteButton.click()
    assert.equal(await teacher.evaluate(() => navigator.clipboard.readText()), code)
    await teacher.getByRole('button', { name: 'Скопировать приглашение', exact: true }).click()
    assert.ok((await teacher.evaluate(() => navigator.clipboard.readText())).includes('/classroom/join?code=' + code))
    await teacher.getByText(/^Заданий пока нет/).waitFor()
    await screenshot(teacher, 'empty-subject')
    await teacher.getByRole('link', { name: 'Создать задание', exact: true }).click()
    await teacher.locator('#title').fill('Уравнения')
    await checkAssignmentEditor(teacher)
    await teacher.locator('#statement').fill('Решите уравнение $2x=4$.')
    await checkNarrowForm(teacher)
    await checkRejectedAssignmentDraft(teacher)
    await teacher.locator('[name=reference]').setInputFiles({ name: 'solutions.tex', mimeType: 'text/plain', buffer: Buffer.from('\\section*{Задача 1} $x=2$.') })
    await teacher.getByRole('button', { name: 'Опубликовать задание', exact: true }).click()
    await teacher.waitForURL(/\/classroom\/assignments\/\d+$/)
    const assignmentURL = teacher.url()
    await teacher.getByText('Пока никто не сдал работу', { exact: true }).waitFor()
    await teacher.goto(base + '/classroom/subjects')
    await teacher.getByText('Алгебра', { exact: true }).first().waitFor()
    const subjectCard = teacher.getByRole('article').filter({ has: teacher.getByRole('link', { name: 'Алгебра', exact: true }) })
    const cardBounds = await subjectCard.boundingBox()
    const mainBounds = await teacher.getByRole('main').boundingBox()
    assert.ok(cardBounds && mainBounds && cardBounds.width < mainBounds.width / 2 && cardBounds.height >= 140)
    await screenshot(teacher, 'subjects')
    await teacher.getByRole('switch').click()
    assert.ok(await teacher.locator('html').evaluate(el => el.classList.contains('dark')))
    await screenshot(teacher, 'subjects-dark')
    await teacher.reload()
    assert.ok(await teacher.locator('html').evaluate(el => el.classList.contains('dark')))
    await teacher.getByRole('switch').click()
    await teacher.getByRole('button', { name: 'Выйти', exact: true }).click()
    await teacher.locator('#login').waitFor()
    await login(teacher, base, instructor.email, instructor.password, true)

    const student = await openUser()
    await student.goto(base + '/classroom/join?code=' + code)
    await student.locator('#login').waitFor()
    const account = await register(student, base, dataDir, 'student-demo', 'student', true)
    await student.waitForURL(/\/classroom\/join\?code=/)
    await student.getByRole('link', { name: 'Заполнить профиль' }).click()
    await student.locator('#groupNumber').fill('МАТ-01')
    await checkNarrowForm(student)
    await student.getByRole('button', { name: 'Сохранить', exact: true }).click()
    await student.getByText('Личные данные сохранены').waitFor()
    await student.waitForURL(/\/classroom\/join\?code=/)
    assert.equal(await student.locator('#code').inputValue(), code)
    await student.locator('#code').fill(code.toLowerCase())
    await checkNarrowForm(student)
    await student.locator('form button[type=submit]').click()
    await student.waitForURL(subjectURL)
    assert.equal(await student.getByRole('button', { name: /Код:/ }).count(), 0)
    await student.getByRole('link', { name: 'Открыть задание «Уравнения»', exact: true }).click()
    await student.waitForURL(assignmentURL)
    await student.getByRole('heading', { name: 'Уравнения', exact: true }).waitFor()
    await student.locator('section[aria-label="Условие и баллы"] mjx-container').first().waitFor()
    await screenshot(student, 'upload')
    await checkNarrowForm(student)
    const originalPDF = examplePDF(4)
    await student.locator('[name=file]').setInputFiles({ name: 'solution.pdf', mimeType: 'application/pdf', buffer: originalPDF })
    const repeatTab = await student.context().newPage()
    await startBrowserCoverage(repeatTab)
    repeatTab.setDefaultTimeout(15_000)
    await repeatTab.goto(assignmentURL)
    await repeatTab.getByLabel('PDF решения').setInputFiles({ name: 'second.pdf', mimeType: 'application/pdf', buffer: examplePDF(5) })
    const uploadURL = '**/api/assignments/*/submissions'
    const created = student.waitForResponse(uploadURL)
    // Две открытые формы отправляют разные файлы. Вторая загрузка доходит до сервера после первой.
    await repeatTab.route(uploadURL, async route => { await created; await route.continue() }, { times: 1 })
    const repeated = repeatTab.waitForResponse(uploadURL)
    await repeatTab.getByRole('button', { name: 'Сдать работу', exact: true }).click()
    await student.getByRole('button', { name: 'Сдать работу', exact: true }).click()
    assert.equal((await created).status(), 201)
    assert.equal((await repeated).status(), 200)
    const read = student.getByRole('link', { name: 'Просмотреть работу', exact: true })
    await read.waitFor()
    const workURL = new URL(await read.getAttribute('href'), base)
    const notice = repeatTab.locator('[data-sonner-toast]').filter({ hasText: 'Работа уже сдана' })
    await notice.getByText(/Сохранён первоначальный PDF/).waitFor()
    const pdfResponse = repeatTab.waitForResponse('**/api/submissions/*/pdf')
    await notice.getByRole('link', { name: 'Открыть сданную работу', exact: true }).click()
    await repeatTab.waitForURL(workURL.href)
    assert.deepEqual(await (await pdfResponse).body(), originalPDF)
    await pdfRendered(repeatTab)
    await saveBrowserCoverage(repeatTab)
    await repeatTab.close()
    await read.click()
    await pdfRendered(student)
    assert.equal(await student.getByRole('button', { name: 'Утвердить оценку' }).count(), 0)
    console.log('Обе роли зарегистрированы. Проверены вход по email, профиль, вступление, публикация .tex и открытие первоначального PDF после повторной сдачи.')

    await teacher.goto(assignmentURL)
    await teacher.getByText('Проверено 0 из 1', { exact: true }).waitFor()
    await teacher.locator('section[aria-label="Условие и баллы"] mjx-container').first().waitFor()
    await screenshot(teacher, 'assignment')
    const gradeLink = teacher.locator('a[href$="/annotate"]').first()
    await gradeLink.click()
    await pdfRendered(teacher)
    const scoreInput = teacher.locator('input[inputmode=decimal], input[type=number]').last()
    await scoreInput.fill('0.7')
    await teacher.locator('textarea').last().fill('Арифметическая ошибка во второй строке.')
    await screenshot(teacher, 'review')
    await teacher.getByRole('button', { name: 'Утвердить оценку', exact: true }).click()
    await student.reload()
    await student.getByText('Арифметическая ошибка во второй строке.', { exact: true }).first().waitFor()
    assert.match(await student.locator('body').innerText(), /0[,.]7/)

    await teacher.goto(base + '/classroom/subjects')
    await teacher.getByRole('link', { name: 'Создать предмет', exact: true }).click()
    const longTitle = 'Математический анализ и методы доказательства для студентов первого курса'
    await teacher.locator('#title').fill(longTitle)
    await teacher.locator('form button[type=submit]').click()
    await teacher.getByRole('heading', { name: longTitle, exact: true }).waitFor()
    await teacher.goto(base + '/classroom/subjects')
    await teacher.getByRole('link', { name: longTitle, exact: true }).waitFor()
    for (const width of [320, 768, 1360]) {
      await teacher.setViewportSize({ width, height: 860 })
      assert.ok(await teacher.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    }
    await screenshot(teacher, 'multiple-subjects')

    const outsider = await openUser()
    await login(outsider, base, 'teacher', teacherPassword)
    const privatePDF = base + '/api/submissions/' + workURL.pathname.split('/').at(-2) + '/pdf'
    assert.equal((await outsider.request.get(privatePDF)).status(), 403)

    await student.goto(base + '/profile')
    await student.getByRole('button', { name: 'Выйти', exact: true }).click()
    await student.getByRole('link', { name: 'Забыли пароль?', exact: true }).click()
    await student.locator('#email').fill(account.email)
    await checkNarrowForm(student)
    await student.getByRole('button', { name: 'Отправить код', exact: true }).click()
    await student.locator('#code').waitFor()
    await student.locator('#code').fill(await newestCode(dataDir, account.email))
    const newPassword = randomBytes(17).toString('hex')
    await student.locator('#password').fill(newPassword)
    await student.locator('#password2').fill(newPassword)
    await checkNarrowForm(student)
    await student.locator('form button[type=submit]').click()
    await student.getByText(/Пароль (изменён|обновлён|успешно изменён)/).first().waitFor()
    await login(student, base, 'student-demo', newPassword)
    await student.setViewportSize({ width: 390, height: 844 })
    await student.getByRole('button', { name: 'Меню', exact: true }).click()
    await student.getByRole('dialog').getByRole('link', { name: 'Мои предметы', exact: true }).click()
    await student.getByRole('dialog', { name: 'Навигация' }).waitFor({ state: 'hidden' })
    await student.getByText('Алгебра', { exact: true }).first().waitFor()
    await screenshot(student, 'mobile')
    assert.ok(await student.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    await student.setViewportSize({ width: 320, height: 700 })
    await student.getByRole('link', { name: 'Алгебра', exact: true }).click()
    await student.getByRole('link', { name: 'Открыть задание «Уравнения»', exact: true }).click()
    await student.getByRole('link', { name: 'Просмотреть работу', exact: true }).waitFor()
    assert.ok(await student.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    await student.setViewportSize({ width: 390, height: 844 })
    await student.goto(workURL.href)
    await pdfRendered(student)
    assert.deepEqual(errors, [])
    assert.deepEqual(foreign, [])
    console.log('Проверены PDF.js, итог 0,7, права другого преподавателя, смена пароля, мобильное меню и обе темы.')
  } catch (error) {
    for (const [index, context] of contexts.entries()) {
      const page = context.pages()[0]
      if (!page) continue
      await screenshot(page, 'failed-' + index)
      const alerts = await page.locator('[role="alert"],[role="alertdialog"],[data-sonner-toast]').allTextContents()
      const invalidFields = await page.locator('input:invalid,textarea:invalid').evaluateAll(fields => fields.map(f => f.id))
      console.error('Страница', new URL(page.url()).pathname, { alerts, invalidFields })
    }
    console.error('Ответы API', requests.slice(-12), 'Ошибки браузера', errors)
    throw error
  } finally {
    for (const context of contexts) {
      for (const page of context.pages()) await saveBrowserCoverage(page)
    }
    await Promise.all(contexts.map(context => context.close()))
  }
}

const browser = await chromium.launch(process.env.CHROME_BIN
  ? { headless: true, executablePath: process.env.CHROME_BIN }
  : { headless: true, channel: 'chrome' })
try {
  await withService(path.resolve(binary), fixture => checkClassroom(browser, fixture))
} finally {
  await browser.close()
}

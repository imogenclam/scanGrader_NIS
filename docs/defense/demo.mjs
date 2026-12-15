import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { constants } from 'node:fs'
import { access, copyFile, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const project = path.resolve(here, '../..')
const input = name => path.join(here, 'demo-inputs', name)
const [mode, executable, moviePath] = process.argv.slice(2)
const fps = 10
const subjectName = 'Практикум по алгебре'
const assignmentName = 'Линейное уравнение'
const statement = 'Решите уравнение $2x+3=11$ и проверьте ответ подстановкой.'
const finalComment = 'Корень найден верно. Подстановка подтверждает ответ.'

async function prepare(browser, { base, dataDir, teacherPassword }) {
  const pages = []
  const foreign = []
  for (let i = 0; i < 2; i++) {
    const context = await browser.newContext({
      baseURL: base, viewport: { width: 1280, height: 640 }, locale: 'ru-RU', reducedMotion: 'reduce',
    })
    await context.route('**/*', route => {
      const url = new URL(route.request().url())
      if (/^https?:$/.test(url.protocol) && url.origin !== base) {
        foreign.push(url.origin)
        return route.abort()
      }
      return route.continue()
    })
    const page = await context.newPage()
    page.setDefaultTimeout(15_000)
    pages.push(page)
  }
  const [teacher, student] = pages
  const api = async (page, route, data, expected = 200) => {
    const res = await page.request.post(route, { data })
    assert.equal(res.status(), expected, route)
    return res.json()
  }
  await api(teacher, '/api/login', { login: 'teacher', password: teacherPassword })
  const email = 'student@example.org'
  const registered = await api(student, '/api/register', {
    login: 'demo-student', email, password: randomBytes(20).toString('hex'), full_name: 'Учебный студент',
    group_number: 'ДЕМО-01', requested_role: 'student',
  })
  assert.equal(registered.local_delivery, true)
  const mailDir = path.join(dataDir, 'mail')
  const names = await readdir(mailDir)
  assert.equal(names.length, 1)
  const letter = await readFile(path.join(mailDir, names[0]), 'utf8')
  assert.ok(letter.includes(email))
  const code = /Код:\s*(\d{6})/u.exec(letter)?.[1]
  assert.ok(code)
  await api(student, '/api/verify-email', { email, code })
  const subject = await api(teacher, '/api/subjects', {
    title: subjectName, description: 'Учебный предмет для демонстрации',
  }, 201)
  await api(student, '/api/subjects/join', { code: subject.invite_code })
  const subjectURL = base + '/classroom/subjects/' + subject.id
  await Promise.all([teacher.goto(subjectURL + '/assignments/create'), student.goto(subjectURL)])
  await teacher.locator('#title').waitFor()
  await student.getByRole('heading', { name: subjectName, exact: true }).waitFor()
  await Promise.all(pages.map(p => p.evaluate(() => document.fonts.ready)))
  return { teacher, student, subjectURL, foreign }
}

// Каждый кадр берётся из текущего окна реального приложения во время действий.
// Подписи добавляются ниже окна при кодировании и не меняют интерфейс.
function capture(dir, ffmpeg) {
  let active, running = false, count = 0, pump, encoding
  const cues = []
  let log = ''
  const child = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'image2pipe',
    '-framerate', String(fps), '-c:v', 'mjpeg', '-i', 'pipe:0', '-an', '-c:v', 'libx264',
    '-preset', 'ultrafast', '-crf', '14', '-pix_fmt', 'yuv420p', 'capture.mp4'],
  { cwd: dir, stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true })
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', data => { log = (log + data).slice(-4000) })
  // Необработанное отклонение до конца записи прервало бы процесс без очистки.
  encoding = once(child, 'close').then(([code]) => {
    assert.equal(code, 0, 'Кодирование: ' + log)
  })
  encoding.catch(() => {})
  child.stdin.on('error', () => {})
  function show(page, role, text) {
    active = page
    cues.push({ frame: count, role, text })
  }
  function start(page, role, text) {
    show(page, role, text)
    running = true
    pump = (async () => {
      while (running) {
        const begin = performance.now()
        const frame = await active.screenshot({ type: 'jpeg', quality: 89, timeout: 8000 })
        if (!child.stdin.write(frame)) await Promise.race([once(child.stdin, 'drain'), encoding])
        count++
        await delay(Math.max(0, 1000 / fps - (performance.now() - begin)))
      }
    })()
    pump.catch(() => {})
  }
  function time(frame) {
    const cs = Math.round(frame * 100 / fps)
    const pad = n => String(n).padStart(2, '0')
    return Math.floor(cs / 360000) + ':' + pad(Math.floor(cs / 6000) % 60) + ':' +
      pad(Math.floor(cs / 100) % 60) + '.' + pad(cs % 100)
  }
  async function stop() {
    running = false
    try { if (pump) await pump } finally { child.stdin.end() }
    await encoding
  }
  async function render(out) {
    const ass = ['[Script Info]', 'ScriptType: v4.00+', 'PlayResX: 1280', 'PlayResY: 720',
      '[V4+ Styles]',
      'Format: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding',
      'Style: Role,Arial,19,&H00F8C891,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,7,24,20,650,1',
      'Style: Note,Arial,25,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,24,20,674,1',
      '[Events]', 'Format: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text']
    for (const [i, cue] of cues.entries()) {
      const range = time(cue.frame) + ',' + time(cues[i + 1]?.frame ?? count)
      ass.push('Dialogue: 0,' + range + ',Role,,0,0,0,,' + cue.role)
      ass.push('Dialogue: 0,' + range + ',Note,,0,0,0,,' + cue.text)
    }
    await writeFile(path.join(dir, 'captions.ass'), ass.join('\n'), 'utf8')
    execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', 'capture.mp4',
      '-vf', 'pad=1280:720:0:0:color=0x14233b,ass=captions.ass', '-an', '-c:v', 'libx264',
      '-preset', 'fast', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', 'final.mp4'],
    { cwd: dir, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
    await copyFile(path.join(dir, 'final.mp4'), out, constants.COPYFILE_EXCL)
    console.log('Запись, секунд:', count / fps)
  }
  return { show, start, stop, render }
}

async function verifyCanvas(page) {
  await page.waitForFunction(() => [...document.querySelectorAll('canvas')].some(canvas => {
    if (canvas.width < 150 || canvas.height < 120) return false
    const pixels = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height).data
    if (!pixels) return false
    let light = false
    let ink = false
    for (let i = 0; i < pixels.length && !(light && ink); i += 16) {
      if (pixels[i + 3] > 245 && pixels[i] > 245) light = true
      if (pixels[i + 3] > 245 && pixels[i] < 100) ink = true
    }
    return light && ink
  }))
}

async function perform({ teacher, student, subjectURL, foreign }, rec) {
  const teach = text => rec.show(teacher, 'Преподаватель', text)
  const learn = text => rec.show(student, 'Студент', text)
  const pause = delay
  rec.start(teacher, 'Преподаватель', 'В учебном предмете уже есть один студент. Преподаватель публикует задание.')
  await pause(4200)
  await teacher.locator('#title').pressSequentially(assignmentName, { delay: 64 })
  await teacher.locator('#statement').pressSequentially(statement, { delay: 42 })
  const maximum = teacher.getByLabel('Максимальный балл за задачу 1', { exact: true })
  await maximum.fill('')
  await teacher.locator('[name=reference]').setInputFiles(input('reference.tex'))
  const publish = teacher.getByRole('button', { name: 'Опубликовать задание' })
  await publish.scrollIntoViewIfNeeded()
  teach('Эталон приложен. Без максимального балла опубликовать задание нельзя.')
  await pause(3700)
  const rejected = teacher.waitForResponse(r => r.url().endsWith('/assignments') && r.request().method() === 'POST')
  await publish.click()
  const response = await rejected
  assert.equal(response.status(), 400)
  assert.equal((await response.json()).draft_saved, true)
  const saved = teacher.getByText('Черновик сохранён', { exact: true })
  await saved.scrollIntoViewIfNeeded()
  const subject = '/api/subjects/' + new URL(subjectURL).pathname.split('/').at(-1)
  assert.equal((await student.request.get(subject + '/assignment-draft')).status(), 403)
  assert.deepEqual((await (await student.request.get(subject)).json()).assignments, [])
  teach('Форма объясняет ошибку. Условия и файл сохранены в личном черновике.')
  await pause(5300)
  await teacher.reload()
  await teacher.getByRole('heading', { name: 'Черновик задания', exact: true }).scrollIntoViewIfNeeded()
  assert.equal(await teacher.locator('#title').inputValue(), assignmentName)
  assert.equal(await teacher.locator('#statement').inputValue(), statement)
  await teacher.getByText('reference.tex', { exact: true }).waitFor()
  teach('После обновления страницы задание можно продолжить с того же места.')
  await pause(4200)
  await maximum.fill('1')
  await publish.scrollIntoViewIfNeeded()
  teach('Преподаватель устанавливает максимум в один балл и публикует задание.')
  await pause(3500)
  await publish.click()
  await teacher.waitForURL(/\/classroom\/assignments\/\d+$/)
  const taskURL = teacher.url()
  const taskId = new URL(taskURL).pathname.split('/').at(-1)
  assert.equal((await student.request.get('/api/assignments/' + taskId + '/reference')).status(), 403)
  await teacher.getByText('Пока никто не сдал работу', { exact: true }).waitFor()
  await pause(3500)

  await student.reload()
  learn('Студент открывает опубликованное задание в своём предмете.')
  await pause(4200)
  await student.getByRole('link', { name: 'Открыть задание «' + assignmentName + '»', exact: true }).click()
  await student.getByRole('heading', { name: assignmentName, exact: true }).waitFor()
  await pause(3900)
  await student.locator('[name=file]').setInputFiles(input('solution.pdf'))
  await student.getByRole('button', { name: 'Сдать работу', exact: true }).scrollIntoViewIfNeeded()
  learn('К заданию прикреплён одностраничный учебный PDF с решением.')
  await pause(4600)
  const sent = student.waitForResponse(r => r.url().endsWith('/submissions') && r.request().method() === 'POST')
  await student.getByRole('button', { name: 'Сдать работу', exact: true }).click()
  assert.equal((await sent).status(), 201)
  await student.getByRole('link', { name: 'Просмотреть работу', exact: true }).click()
  await verifyCanvas(student)
  await student.getByText('Баллы и комментарии появятся после утверждения преподавателем.').waitFor()
  const workId = new URL(student.url()).pathname.split('/').at(-2)
  const work = '/api/submissions/' + workId
  const before = (await (await student.request.get(work)).json()).submission
  assert.equal(before.state, 'waiting')
  assert.ok(!('draft' in before) && !('final' in before))
  learn('Файл сохранён. В кабинете студента итог появится после утверждения.')
  await pause(5600)

  await teacher.goto(taskURL)
  await teacher.getByText('Проверено 0 из 1', { exact: true }).waitFor()
  teach('В списке преподавателя одна новая работа. Ни одной оценки ещё не опубликовано.')
  await pause(4700)
  await teacher.locator('a[href$="/annotate"]').first().click()
  await verifyCanvas(teacher)
  await teacher.getByText('Ручная проверка', { exact: true }).waitFor()
  teach('Внешняя проверка отключена. Преподаватель читает исходный PDF и ставит балл сам.')
  await pause(7000)

  const score = teacher.getByLabel('Балл за задачу 1', { exact: true })
  const comment = teacher.getByLabel('Комментарий к задаче 1', { exact: true })
  await score.fill('2')
  await comment.pressSequentially(finalComment, { delay: 46 })
  await teacher.getByRole('button', { name: 'Утвердить оценку' }).click()
  await teacher.getByText('Укажите балл за задачу 1 от 0 до 1.').waitFor()
  const invalidGrade = { grades: [{ number: 1, score: 2, comment: finalComment }] }
  assert.equal((await teacher.request.post(work + '/approve', { data: invalidGrade })).status(), 400)
  teach('Попытка выставить два балла при максимуме в один вызывает ошибку.')
  await pause(5900)
  await score.fill('1')
  teach('Преподаватель исправляет балл и утверждает свой комментарий.')
  await pause(3000)
  const approved = teacher.waitForResponse(r => r.url().endsWith('/approve') && r.request().method() === 'POST')
  await teacher.getByRole('button', { name: 'Утвердить оценку' }).click()
  assert.equal((await approved).status(), 200)
  await teacher.getByText('Итоговая оценка', { exact: true }).waitFor()
  await pause(3900)

  await student.reload()
  await verifyCanvas(student)
  await student.getByText(finalComment, { exact: true }).first().waitFor()
  learn('Студент видит утверждённый балл, пояснение преподавателя и свою работу.')
  await pause(6800)
  const actual = await (await student.request.get(work)).json()
  assert.equal(actual.submission.state, 'approved')
  assert.deepEqual(actual.submission.final, [{ number: 1, score: 1, comment: finalComment }])
  assert.equal('draft' in actual.submission, false)
  const original = await student.request.get(work + '/pdf')
  assert.equal(original.status(), 200)
  assert.deepEqual(await original.body(), await readFile(input('solution.pdf')))
  assert.deepEqual(foreign, [])
  if (process.env.SG_DEMO_STILL) await student.screenshot({ path: process.env.SG_DEMO_STILL })
}

async function main() {
  if (!['live', 'record'].includes(mode) || !executable || (mode === 'record' && !moviePath)) {
    throw new Error('Укажите live путь-к-сервису или record путь-к-сервису новый-файл.mp4.')
  }
  const binary = path.resolve(executable)
  await access(binary)
  const ffmpeg = process.env.SG_FFMPEG || 'ffmpeg'
  if (mode === 'record') execFileSync(ffmpeg, ['-version'], { stdio: 'ignore', windowsHide: true })
  const { chromium } = createRequire(path.join(project, 'web', 'package.json'))('playwright-core')
  const { withService } = await import(pathToFileURL(path.join(project, 'tests', 'fixture.mjs')))
  const launch = process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : { channel: 'chrome' }
  const browser = await chromium.launch({ ...launch, headless: mode === 'record' })
  try {
    await withService(binary, async service => {
      const room = await prepare(browser, service)
      if (mode === 'live') {
        await room.teacher.bringToFront()
        console.log('Открыты учебные окна преподавателя и студента.')
        console.log('Материалы для загрузки:', input('reference.tex'), input('solution.pdf'))
        const cli = createInterface({ input: process.stdin, output: process.stdout })
        try { await cli.question('После демонстрации нажмите Enter, чтобы закрыть стенд. ') } finally { cli.close() }
      } else {
        const dir = await mkdtemp(path.join(tmpdir(), 'scangrader-record-'))
        try {
          const recorder = capture(dir, ffmpeg)
          try { await perform(room, recorder) } finally { await recorder.stop() }
          await recorder.render(path.resolve(moviePath))
          console.log('Публикация без максимума: HTTP 400. Проверены сохранение закрытого черновика и его восстановление при обновлении.')
          console.log('Сдача: HTTP 201. Доступ студента к черновику задания и эталону: HTTP 403. Балл 2: HTTP 400. Утверждение балла 1: HTTP 200.')
          console.log('Итог, комментарий, ожидание до публикации и совпадение исходного PDF проверены в сессии студента.')
        } finally {
          await rm(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 })
        }
      }
    })
  } finally {
    await browser.close()
  }
}
await main()

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { api, ApiError, errorMessage, SESSION_EXPIRED, setSessionLostHandler } from '../src/lib/api.ts'
import { takeReturnTo } from '../src/lib/returnTo.ts'

function browser(t: TestContext, pathname: string, search = '') {
  const store = new Map<string, string>()
  const location = { pathname, search, origin: 'https://classroom.example', href: pathname + search }
  for (const [name, value] of Object.entries({ window: { location }, sessionStorage: {
    getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  } })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable: true, value })
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original)
      else Reflect.deleteProperty(globalThis, name)
    })
  }
  return location
}

test('истёкшая сессия сохраняет адрес задания один раз и предлагает войти', async t => {
  const location = browser(t, '/classroom/assignments/4', '?tab=work')
  t.mock.method(globalThis, 'fetch', () => Promise.resolve(Response.json({ reason: 'approved' }, { status: 401 })))
  await assert.rejects(api.get('/api/assignments/4'), { status: 401, message: SESSION_EXPIRED })
  assert.equal(location.href, '/login?reason=approved')
  assert.equal(takeReturnTo(), '/classroom/assignments/4?tab=work')
  assert.equal(takeReturnTo(), null)
})

test('гостевая страница сохраняется после истечения сессии, запрос профиля не меняет адрес', async t => {
  const location = browser(t, '/')
  let lost = 0
  setSessionLostHandler(() => lost++)
  t.after(() => setSessionLostHandler(() => {}))
  t.mock.method(globalThis, 'fetch', () => Promise.resolve(new Response('', { status: 401 })))
  await assert.rejects(api.get('/api/subjects'), ApiError)
  assert.equal(lost, 1)
  await assert.rejects(api.get('/api/me'), ApiError)
  assert.equal(lost, 1)
  assert.equal(location.href, '/')
})

test('форма сообщает причину отказа сервера и даёт понятное сообщение при ошибке прокси', async t => {
  browser(t, '/classroom/subjects/5')
  const responses = [
    Response.json({ message: 'В задании две строки с одинаковым номером' }, { status: 400 }),
    new Response('<html>temporarily unavailable</html>', { status: 503 }),
    new Response('{', { status: 400, headers: { 'content-type': 'application/json' } }),
  ]
  t.mock.method(globalThis, 'fetch', () => Promise.resolve(responses.shift()))
  for (const expected of ['В задании две строки с одинаковым номером', 'Сервер перегружен, повторите через минуту', 'Проверьте задание']) {
    await assert.rejects(api.post('/api/subjects/5/assignments', {}), (err: unknown) => {
      assert.ok(err instanceof ApiError)
      assert.equal(errorMessage(err, 'Проверьте задание'), expected)
      return true
    })
  }
})

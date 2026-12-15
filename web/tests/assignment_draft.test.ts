import assert from 'node:assert/strict'
import { test } from 'node:test'
import { publicationForm, restoreAssignmentDraft } from '../src/classroom/assignment-draft.ts'

test('форма восстанавливает номер, пустой максимум и исходные байты закрытого файла', async () => {
  const form = restoreAssignmentDraft({
    title: 'Проверка', statement: 'Дайте ответ.', tasks: '[{"number":7,"max":null}]',
    reference_name: 'решения.tex', reference_data: 'ACX/', problem: 'Укажите максимум.', version: 'v1',
  })
  assert.deepEqual(form.tasks, [{ number: '7', max: '' }])
  assert.equal(form.reference?.name, 'решения.tex')
  assert.deepEqual(new Uint8Array(await form.reference!.arrayBuffer()), Uint8Array.of(0, 37, 255))
  form.tasks[0].max = '1,5'
  const body = publicationForm(form)
  assert.equal(body.get('title'), 'Проверка')
  assert.equal(body.get('statement'), 'Дайте ответ.')
  assert.deepEqual(JSON.parse(String(body.get('tasks'))), [{ number: 7, max: 1.5 }])
  assert.equal((body.get('reference') as File).name, 'решения.tex')
})

test('при превышении лимита форма передаёт поля задания и имя файла для замены', () => {
  const fields = restoreAssignmentDraft(null)
  fields.title = 'Контрольная'
  fields.tasks[0].max = ''
  fields.reference = new File([new Uint8Array(262145)], 'большой.tex')
  const body = publicationForm(fields)
  assert.equal(body.get('oversize_reference'), 'большой.tex')
  assert.equal(body.has('reference'), false)
  assert.equal(body.get('title'), 'Контрольная')
  assert.deepEqual(JSON.parse(String(body.get('tasks'))), [{ number: 1, max: null }])
})

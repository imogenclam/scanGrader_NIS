import assert from 'node:assert/strict'

export async function checkRejectedAssignmentDraft(page) {
  const submit = page.getByRole('button', { name: 'Опубликовать задание', exact: true })
  const max = page.getByLabel('Максимальный балл за задачу 1', { exact: true })
  const file = page.getByLabel('Файл эталона')
  const title = await page.locator('#title').inputValue()
  const statement = await page.locator('#statement').inputValue()
  const rejected = async (reason) => {
    await submit.click()
    await page.getByRole('alert').filter({ hasText: reason }).waitFor()
    await page.getByText('Черновик сохранён', { exact: true }).waitFor()
  }
  await file.setInputFiles({ name: 'solutions.txt', mimeType: 'text/plain', buffer: Buffer.from('Закрытый ответ.') })
  await rejected(/\.tex/)
  await page.getByRole('link', { name: 'Назад к предмету' }).click()
  await page.getByRole('link', { name: 'Продолжить черновик', exact: true }).click()
  assert.equal(await page.locator('#title').inputValue(), title)
  assert.equal(await page.locator('#statement').inputValue(), statement)
  await page.getByText('solutions.txt', { exact: true }).waitFor()

  await file.setInputFiles({ name: 'solutions.tex', mimeType: 'text/plain', buffer: Buffer.from('\\section*{Задача 1}\n\\paragraph{Задача 1}') })
  await rejected(/повтор.*1|1.*повтор/i)
  await page.reload()
  await page.getByText('solutions.tex', { exact: true }).waitFor()
  await max.fill('')
  await rejected(/максим.*1|1.*максим/i)
  await page.reload()
  assert.equal(await max.inputValue(), '')
  await max.fill('1')
}

export async function checkAssignmentEditor(page) {
  const field = page.getByLabel('Условия задания')
  await field.fill('корень')
  await field.focus()
  await field.evaluate(el => el.setSelectionRange(0, el.value.length))
  await page.getByTitle('Корень', { exact: true }).click()
  assert.equal(await field.inputValue(), '$\\sqrt{корень}$')
  await page.getByText('Предпросмотр', { exact: true }).waitFor()
  await field.fill('$xy$')
  await field.evaluate(el => el.setSelectionRange(2, 2))
  const selected = await page.getByTitle('Дробь', { exact: true }).evaluate(async button => {
    const input = document.activeElement
    if (!(input instanceof HTMLTextAreaElement)) throw new Error('Поле условия потеряло фокус')
    button.click()
    await Promise.resolve()
    input.select()
    await new Promise(resolve => requestAnimationFrame(resolve))
    return input.value.slice(input.selectionStart, input.selectionEnd)
  })
  assert.equal(await field.inputValue(), '$x\\frac{}{}y$')
  assert.equal(selected, '$x\\frac{}{}y$')
  await field.fill('текст')
  await field.evaluate(el => el.setSelectionRange(0, el.value.length))
  await page.getByRole('button', { name: 'Ж', exact: true }).click()
  assert.equal(await field.inputValue(), '\\textbf{текст}')
  await page.getByRole('link', { name: 'Назад к предмету' }).click()
  const dialog = page.getByRole('alertdialog')
  await dialog.getByRole('button', { name: 'Остаться' }).click()
  assert.equal(await field.inputValue(), '\\textbf{текст}')

  await page.getByRole('button', { name: 'Добавить задачу' }).click()
  const second = page.getByLabel('Максимальный балл за задачу 2', { exact: true })
  await second.fill('0,5')
  await page.getByText(/Всего баллов: 1[,.]5/).waitFor()
  await page.getByRole('button', { name: 'Удалить задачу 2' }).click()
  assert.equal(await second.count(), 0)
}

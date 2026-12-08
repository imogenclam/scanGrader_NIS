import assert from 'node:assert/strict'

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

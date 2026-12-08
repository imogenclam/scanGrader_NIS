import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatText } from '../src/classroom/format-text.ts'
import { parsePoints } from '../src/classroom/decimal.ts'

test('подготовленное преподавателем условие сохраняет структуру, формулы в таблице и сноску', () => {
  const assignment = [
    '\\section{Сравнение решений}',
    '\\begin{enumerate}\\item Сложите $a+b$.\\item Поясните вывод.\\end{enumerate}',
    '\\begin{tabular}{|l|r|}\\hline Метод & Балл \\\\ \\hline Первый & $0{,}7$ \\\\ \\end{tabular}',
    'Комментарий\\footnote{Укажите единицы.}',
  ].join('\n\n')
  const html = formatText(assignment, { tex: true })
  assert.match(html, /<h2>Сравнение решений<\/h2>/)
  assert.match(html, /<ol><li>Сложите \$a\+b\$\.<\/li><li>Поясните вывод\.<\/li><\/ol>/)
  assert.match(html, /<table[^>]*>[\s\S]*Метод[\s\S]*Балл[\s\S]*Первый[\s\S]*\$0\{,\}7\$[\s\S]*<\/table>/)
  assert.match(html, /<sup[^>]*>1<\/sup>/)
  assert.match(html, /vm-footnotes[^>]*><li>Укажите единицы\.<\/li>/)
})

test('в комментарии к оценке ссылки остаются читаемыми, внешнее изображение не встраивается', () => {
  const comment = 'См. [эталон](/classroom/assignments/2) и https://example.org/proof. ![схема](https://example.org/diagram.png)'
  const html = formatText(comment, { mdLinks: true, noImages: true })
  assert.match(html, /<a href="\/classroom\/assignments\/2">эталон<\/a>/)
  assert.match(html, /href="https:\/\/example\.org\/proof"[^>]*>[^<]+<\/a>\./)
  assert.doesNotMatch(html, /<img\b/)
})

test('валюта между абзацами и экранированные знаки не поглощают формулу следующей строки', () => {
  const html = formatText('Цена 100$ за набор.\n\nДокажите \\(a < b\\) и \\[c = d\\].')
  assert.match(html, /100\\\$ за набор\./)
  assert.match(html, /\\\(a &lt; b\\\)/)
  assert.match(html, /\\\[c = d\\\]/)
})

test('форма дробных баллов принимает точку и запятую и отвергает недописанные значения', () => {
  for (const value of ['0,75', '0.75', ' 0,75 ']) assert.equal(parsePoints(value), 0.75)
  assert.equal(parsePoints('0'), 0)
  for (const value of ['', '1,2,3', '0.5 балла', '–']) assert.ok(Number.isNaN(parsePoints(value)), value)
})

test('название теоремы, доказательство и конец доказательства остаются различимыми', () => {
  const statement = [
    '\\begin{theorem}[Сумма углов] Докажите утверждение.\\end{theorem}',
    '\\begin{proof}Сложим углы: \\(a+b=c\\).\\end{proof}',
    '\\begin{proof}[Второй способ] Достаточно симметрии.\\qed\\end{proof}',
  ].join('\n\n')
  const html = formatText(statement, { tex: true })
  assert.match(html, /<strong>Теорема \(Сумма углов\)\.<\/strong>/)
  assert.match(html, /<em>Доказательство\.<\/em>/)
  assert.match(html, /<em>Второй способ\.<\/em>/)
  assert.match(html, /\\\(a\+b=c\\\)/)
  assert.equal((html.match(/∎/g) || []).length, 2)
})

import { parsePoints } from './decimal.ts'

export type AssignmentDraft = {
  title: string
  statement: string
  tasks: string
  reference_name: string
  reference_data: string | null
  problem: string
  version: string
}

type TaskFields = { number: string; max: string }
type AssignmentFields = {
  title: string
  statement: string
  tasks: TaskFields[]
  reference: File | null
  oversizeReference: string
}

function taskFields(raw: string): TaskFields[] {
  try {
    const rows = JSON.parse(raw)
    if (Array.isArray(rows) && rows.length) {
      return rows.map(row => ({ number: String(row?.number ?? ''), max: String(row?.max ?? '') }))
    }
  } catch {
    // Некорректный JSON клиента API можно заменить заполненной строкой формы.
  }
  return [{ number: '1', max: '' }]
}

export function restoreAssignmentDraft(draft: AssignmentDraft | null): AssignmentFields {
  if (!draft) return { title: '', statement: '', tasks: [{ number: '1', max: '1' }], reference: null, oversizeReference: '' }
  const bytes = draft.reference_data === null ? null : Uint8Array.from(atob(draft.reference_data), c => c.charCodeAt(0))
  const reference = bytes && draft.reference_name ? new File([bytes], draft.reference_name, { type: 'application/octet-stream' }) : null
  return {
    title: draft.title, statement: draft.statement, tasks: taskFields(draft.tasks), reference,
    oversizeReference: reference ? '' : draft.reference_name,
  }
}

function numberField(text: string, value: number): number | string | null {
  if (!text.trim()) return null
  return Number.isFinite(value) ? value : text
}

export function publicationForm(fields: AssignmentFields, version: string = ''): FormData {
  const data = new FormData()
  data.set('title', fields.title)
  data.set('statement', fields.statement)
  data.set('draft_version', version)
  data.set('tasks', JSON.stringify(fields.tasks.map(row => ({
    number: numberField(row.number, Number(row.number)), max: numberField(row.max, parsePoints(row.max)),
  }))))
  if (fields.reference && fields.reference.size <= 256 * 1024) data.set('reference', fields.reference)
  else if (fields.reference || fields.oversizeReference) data.set('oversize_reference', fields.reference?.name || fields.oversizeReference)
  return data
}

export function nextTaskNumber(tasks: TaskFields[]): string {
  const existing = new Set(tasks.map(row => Number(row.number)))
  let number = 1
  while (existing.has(number)) number++
  return String(number)
}

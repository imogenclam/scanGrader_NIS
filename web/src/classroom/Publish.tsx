import { useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { ArrowLeft, Check, FileText, Plus, X } from 'lucide-react'
import { toast } from 'sonner'
import { points, request, useAction, useData, type User } from '@/api'
import { ApiError } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { EmptyState } from '@/components/EmptyState'
import { ErrorLine, Load } from '@/shared'
import { nextTaskNumber, publicationForm, restoreAssignmentDraft, type AssignmentDraft } from './assignment-draft'
import { MathField } from './MathField'
import { parsePoints } from './decimal'
import { UnsavedChangesGuard } from './UnsavedChangesGuard'

export function PublishPage({ id, user }: { id: number; user: User }) {
  if (user.role !== 'teacher') return (
    <EmptyState action={<Button variant="outline" asChild><Link to="/classroom/subjects">К предметам</Link></Button>}>
      Опубликовать задание может преподаватель предмета.
    </EmptyState>
  )
  return <TeacherPublication key={user.id + '/' + id} id={id} />
}

function TeacherPublication({ id }: { id: number }) {
  const { data, error, refresh } = useData<{ draft: AssignmentDraft | null }>('subjects/' + id + '/assignment-draft')
  if (!data) return <Load error={error} retry={refresh} />
  return <PublicationForm id={id} draft={data.draft} />
}

function PublicationForm({ id, draft }: { id: number; draft: AssignmentDraft | null }) {
  const navigate = useNavigate()
  const [fields, setFields] = useState(() => restoreAssignmentDraft(draft))
  const [savedFields, setSavedFields] = useState(fields)
  const [version, setVersion] = useState(draft?.version ?? '')
  const [problem, setProblem] = useState(draft?.problem ?? '')
  const fileInput = useRef<HTMLInputElement>(null)
  const action = useAction()
  const { title, statement, tasks, reference, oversizeReference } = fields
  const dirty = fields !== savedFields

  function updateTask(index: number, patch: Partial<typeof tasks[number]>) {
    setFields(old => ({ ...old, tasks: old.tasks.map((row, i) => i === index ? { ...row, ...patch } : row) }))
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    void action.run(async () => {
      let published: { id: number }
      try {
        published = await request('subjects/' + id + '/assignments', 'POST', publicationForm(fields, version))
      } catch (error) {
        const reply = error instanceof ApiError ? error.body as { draft_saved?: boolean; draft_version?: string } | null : null
        if (error instanceof ApiError && reply?.draft_saved && reply.draft_version) {
          setSavedFields(fields)
          setVersion(reply.draft_version)
          setProblem(error.message)
          return
        }
        throw error
      }
      toast.success('Задание опубликовано')
      await navigate({ to: '/classroom/assignments/$id', params: { id: String(published.id) }, ignoreBlocker: true })
    })
  }
  return (
    <div className="mx-auto w-full max-w-2xl">
      <Link to="/classroom/subjects/$id" params={{ id: String(id) }} className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-3.5" /> Назад к предмету
      </Link>
      <h1 className="mb-6 text-2xl font-semibold">{version ? 'Черновик задания' : 'Новое задание'}</h1>
      <Card><CardContent>
        <UnsavedChangesGuard when={dirty} description="Заполненная форма задания не сохранена." />
        <form noValidate onSubmit={submit}>
          <fieldset disabled={action.busy} className="form-stack min-w-0">
            <div className="space-y-1.5">
              <Label htmlFor="title">Название <span className="text-primary">*</span></Label>
              <Input id="title" value={title} onChange={(e) => setFields({ ...fields, title: e.target.value })} placeholder="Название задания" required maxLength={160} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="statement">Условия задания <span className="text-primary">*</span></Label>
              <MathField id="statement" value={statement} onChange={value => setFields({ ...fields, statement: value })}
                placeholder="Условия задач и требования к решению. Формулы можно записать в $…$."
                className="min-h-24" required maxLength={16000} />
            </div>
            <fieldset className="min-w-0 space-y-2">
              <legend className="mb-1.5 text-sm font-medium">Задачи и баллы</legend>
              <div className="space-y-3">
                {tasks.map((row, i) => (
                  <div key={i} className="rounded-lg border bg-background p-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Label htmlFor={'number-' + i}>Номер</Label>
                      <Input id={'number-' + i} inputMode="numeric" value={row.number} required aria-label={'Номер задачи в строке ' + (i + 1)}
                        onChange={e => updateTask(i, { number: e.target.value })} className="w-16" />
                      <Label htmlFor={'max-' + i} className="text-sm">Максимум</Label>
                      <Input id={'max-' + i} inputMode="decimal" value={row.max} required aria-label={'Максимальный балл за задачу ' + row.number}
                        onChange={e => updateTask(i, { max: e.target.value })}
                        className="w-20" />
                      <span className="text-xs text-muted-foreground">б.</span>
                      <Button type="button" variant="outline" size="icon"
                        disabled={tasks.length === 1} onClick={() => setFields({ ...fields, tasks: tasks.filter((_, j) => j !== i) })}
                        aria-label={'Удалить задачу ' + row.number}><X className="size-3.5" /></Button>
                    </div>
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button type="button" variant="outline" size="sm" disabled={tasks.length >= 100}
                  onClick={() => setFields({ ...fields, tasks: [...tasks, { number: nextTaskNumber(tasks), max: '1' }] })}><Plus className="size-3.5" /> Добавить задачу</Button>
                <span className="text-xs text-muted-foreground">Всего баллов: {points(tasks.reduce((n, row) => n + (parsePoints(row.max) || 0), 0))}</span>
              </div>
            </fieldset>
            <div className="space-y-1.5">
              <Label htmlFor="reference-picker">Закрытый эталон решения <span className="text-primary">*</span></Label>
              <button id="reference-picker" type="button" onClick={() => fileInput.current?.click()}
                className="w-full rounded-lg border border-dashed text-left transition-colors hover:border-primary hover:bg-primary/5">
                <span className="flex min-w-0 items-center gap-2.5 px-4 py-3 text-sm text-muted-foreground">
                  <FileText className="size-4.5 shrink-0" /><span className="truncate">{reference?.name || oversizeReference || 'Выбрать файл .tex с решениями…'}</span>
                </span>
              </button>
              <input ref={fileInput} aria-label="Файл эталона" type="file" name="reference" accept=".tex" className="hidden"
                onChange={e => setFields({ ...fields, reference: e.target.files?.[0] ?? null, oversizeReference: '' })} />
              <p className="text-xs text-muted-foreground">Один файл .tex в UTF-8, до 256 КиБ. Заголовок решения можно записать как <code>{'\\paragraph{Задача 1}'}</code>.</p>
            </div>
            {version && !dirty && <p role="status" className="text-sm text-muted-foreground">Черновик сохранён</p>}
            <ErrorLine text={action.error || problem} />
            <div className="form-actions grid grid-cols-1 gap-2 min-[420px]:flex min-[420px]:flex-wrap">
              <Button type="submit" className="h-auto min-h-11 max-w-full whitespace-normal" disabled={action.busy}><Check className="size-4" />{action.busy ? 'Публикация…' : 'Опубликовать задание'}</Button>
              <Button type="button" variant="outline" asChild><Link to="/classroom/subjects/$id" params={{ id: String(id) }}>Отмена</Link></Button>
            </div>
          </fieldset>
        </form>
      </CardContent></Card>
    </div>
  )
}

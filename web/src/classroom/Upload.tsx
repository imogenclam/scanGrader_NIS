import { useRef, useState, type DragEvent, type FormEvent } from 'react'
import { Link } from '@tanstack/react-router'
import { FileText, UploadCloud, X } from 'lucide-react'
import { toast } from 'sonner'
import { request, useAction } from '@/api'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { cn } from '@/lib/utils'
import { ErrorLine } from '@/shared'
import { UnsavedChangesGuard } from './UnsavedChangesGuard'

export function Upload({ assignmentId, onDone }: { assignmentId: number; onDone: () => void }) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [fileError, setFileError] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const sent = Boolean(confirmation)
  const action = useAction()
  function pick(files: File[]) {
    if (!files.length) return
    if (files.length !== 1 || !files[0].name.toLowerCase().endsWith('.pdf') || !files[0].size || files[0].size > 20 * 1024 * 1024) {
      setFileError('Выберите один непустой PDF размером до 20 МБ.')
      return
    }
    setFileError('')
    setFile(files[0])
  }
  function drop(e: DragEvent) {
    e.preventDefault()
    setDragOver(false)
    if (!action.busy && !sent) pick(Array.from(e.dataTransfer.files))
  }
  function submit(e: FormEvent) {
    e.preventDefault()
    if (!file || sent || fileError) return
    void action.run(async () => {
      const form = new FormData()
      form.set('file', file)
      const result = await request<{ id: number; already_submitted: boolean }>('assignments/' + assignmentId + '/submissions', 'POST', form)
      const message = result.already_submitted ? 'Работа уже сдана' : 'Работа сдана'
      setConfirmation(message)
      if (result.already_submitted) {
        toast.info(message, {
          description: <>Сохранён первоначальный PDF.{' '}
            <Link to="/classroom/submissions/$id/view" params={{ id: String(result.id) }} className="text-primary underline underline-offset-2">Открыть сданную работу</Link>
          </>,
          duration: 10_000,
        })
      } else {
        toast.success(message)
      }
      onDone()
    })
  }
  return (
    <Card className="gap-0 overflow-hidden p-0">
      <UnsavedChangesGuard when={!!file && !sent} description="Выбранный файл ещё не отправлен." />
      <div className="border-b px-4 py-3.5 sm:px-6">
        <div className="font-semibold">Сдать работу</div>
        <div className="text-sm text-muted-foreground">Решите задачи на бумаге и приложите готовый PDF со сканами решения.</div>
      </div>
      <form className="grid gap-2 p-4 sm:p-6" onSubmit={submit}>
        <input ref={inputRef} type="file" name="file" accept=".pdf,application/pdf" className="hidden" aria-label="PDF решения"
          onChange={(e) => { pick(Array.from(e.target.files ?? [])); e.target.value = '' }} />
        <button type="button" disabled={action.busy || sent} className={cn(
          'relative w-full cursor-pointer rounded-lg border-2 border-dashed px-4 py-8 text-center transition-colors focus-visible:outline-2 focus-visible:outline-primary sm:px-6 sm:py-9',
          dragOver ? 'border-primary bg-primary/5' : 'hover:border-primary hover:bg-primary/5',
        )}
          onClick={() => inputRef.current?.click()} onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
          onDragLeave={() => setDragOver(false)} onDrop={drop}>
          <div className="mx-auto mb-3 flex size-12 items-center justify-center rounded-xl bg-muted">
            <UploadCloud className="size-6 text-muted-foreground" />
          </div>
          <div className="text-sm font-semibold">{file ? 'Выбрать другой PDF' : 'Нажмите или перетащите PDF'}</div>
          <div className="text-xs text-muted-foreground">Один PDF, до 5 страниц и 20 МБ</div>
        </button>
        {file && (
          <div className="flex min-w-0 items-center gap-2.5 rounded-lg border bg-muted/30 p-2.5">
            <FileText className="size-5 shrink-0 text-primary" />
            <span className="min-w-0 flex-1 truncate text-sm" title={file.name}>{file.name}</span>
            <Button type="button" variant="ghost" size="icon" disabled={action.busy || sent} aria-label="Убрать файл"
              onClick={() => { setFile(null); setFileError('') }}><X className="size-4" /></Button>
          </div>
        )}
        <ErrorLine text={fileError || action.error} />
        <Button type="submit" disabled={!file || !!fileError || action.busy || sent} className="justify-self-start">
          <UploadCloud className="size-4" />{action.busy ? 'Отправка…' : confirmation || 'Сдать работу'}
        </Button>
      </form>
    </Card>
  )
}

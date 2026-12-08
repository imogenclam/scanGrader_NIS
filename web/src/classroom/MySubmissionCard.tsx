import { Link } from '@tanstack/react-router'
import { Check, Clock, Download, Eye } from 'lucide-react'
import { type Assignment, type Submission, useData } from '@/api'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { mskDateTime } from '@/lib/time'
import { ErrorLine } from '@/shared'
import { GradeSummary } from './GradeSummary'

function ApprovedScores({ id }: { id: number }) {
  const { data, error } = useData<{ submission: Submission; assignment: Assignment }>('submissions/' + id)
  if (error) return <ErrorLine text={error} />
  if (!data?.submission.final) return <p role="status" className="text-sm text-muted-foreground">Загрузка оценки…</p>
  return <GradeSummary grades={data.submission.final} tasks={data.assignment.tasks} />
}

export function MySubmissionCard({ submission }: { submission: Submission }) {
  const approved = submission.state === 'approved'
  return (
    <Card className="gap-0 overflow-hidden p-0">
      <div className="flex items-start gap-4 p-6">
        <div className={'flex size-11 shrink-0 items-center justify-center rounded-full ' + (approved ? 'bg-success-soft' : 'bg-warning-soft')}>
          {approved ? <Check className="size-5 text-success" /> : <Clock className="size-5 text-warning" />}
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="font-bold">{approved ? 'Работа проверена' : 'Работа ожидает проверки'}</h2>
          <div className="text-sm text-muted-foreground">
            {approved ? 'Преподаватель проверил вашу работу' : 'Баллы и комментарии появятся после утверждения преподавателем.'}
          </div>
          {approved ? (
            <div className="mt-2"><ApprovedScores id={submission.id} /></div>
          ) : (
            <div className="text-sm text-muted-foreground">Сдано {mskDateTime(submission.submitted_at, ' в ')}</div>
          )}
        </div>
      </div>
      <div className="flex flex-wrap gap-2 border-t p-4 [&>*]:h-11 md:[&>*]:h-8">
        <Button size="sm" variant={approved ? 'success' : 'outline'} asChild>
          <Link to="/classroom/submissions/$id/view" params={{ id: String(submission.id) }}><Eye className="size-3.5" /> Просмотреть работу</Link>
        </Button>
        <Button size="sm" variant="outline" asChild>
          <a href={'/api/submissions/' + submission.id + '/pdf'} download="Моя работа.pdf"><Download className="size-3.5" /> Скачать мою работу</a>
        </Button>
      </div>
    </Card>
  )
}

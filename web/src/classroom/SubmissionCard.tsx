import { Link } from '@tanstack/react-router'
import { Check, Clock, Download, Eye, PenLine, Sparkles } from 'lucide-react'
import { states, type Submission } from '@/api'
import { mskDateTime } from '@/lib/time'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'

export function SubmissionCard({ submission: s }: { submission: Submission }) {
  const approved = s.state === 'approved'
  const ready = s.state === 'draft'
  const color = approved ? 'bg-success-soft text-success' : ready ? 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-400' : 'bg-warning-soft text-warning'
  const StatusIcon = approved ? Check : ready ? Sparkles : Clock
  return (
    <Card className="gap-3 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className={cn('flex size-10 shrink-0 items-center justify-center rounded-full font-bold', color)}>
          {s.student.charAt(0).toUpperCase()}
        </div>
        <div className="min-w-0 flex-1 basis-[60%] sm:basis-auto">
          <div className="truncate text-sm font-semibold">{s.student}</div>
          <div className="text-xs text-muted-foreground">
            {s.group && s.group + ' · '}{mskDateTime(s.submitted_at, ' в ')}
          </div>
        </div>
        <Badge className={cn('gap-1', color)}><StatusIcon className="size-3" />{states[s.state] ?? s.state}</Badge>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button size="sm" variant={approved ? 'outline' : 'default'} className="h-11 w-40 md:h-9" asChild>
          <Link to="/classroom/submissions/$id/annotate" params={{ id: String(s.id) }}>
            {approved ? <Eye className="size-3.5" /> : <PenLine className="size-3.5" />}{approved ? 'Посмотреть' : 'Проверить'}
          </Link>
        </Button>
        <Button size="icon" variant="outline" className="size-11 md:size-9" asChild>
          <a href={'/api/submissions/' + s.id + '/pdf'} download={'Работа - ' + s.student + '.pdf'} aria-label="Скачать работу" title="Скачать работу">
            <Download className="size-4" />
          </a>
        </Button>
      </div>
    </Card>
  )
}

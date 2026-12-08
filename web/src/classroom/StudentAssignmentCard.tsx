import { MathContent, MathText } from '@/lib/mathjax'
import { Card } from '@/components/ui/card'
import { formatText } from './format-text'
import { TasksBlock } from './TasksBlock'
import type { Assignment } from '@/api'

export function StudentAssignmentCard({ assignment, gradedByTask }: { assignment: Assignment; gradedByTask: boolean }) {
  return (
    <Card className="gap-0 overflow-hidden p-0">
      <section aria-label="Условие и баллы" className="p-6">
        <div className="mb-2 text-xs font-bold uppercase tracking-wider text-primary">
          Задание
        </div>
        <h1 className="mb-2 text-xl font-semibold leading-snug"><MathText inline text={assignment.title} className="!leading-snug" /></h1>
        {assignment.statement && (
          <MathContent
            html={formatText(assignment.statement, { tex: true })}
            className="mb-4 whitespace-pre-wrap break-words text-base leading-relaxed text-muted-foreground"
          />
        )}
      </section>
      <TasksBlock assignment={assignment} scores={gradedByTask ? 'none' : 'line'} />
    </Card>
  )
}

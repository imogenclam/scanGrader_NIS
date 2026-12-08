import { Check, FileDown, Users } from 'lucide-react'
import type { Assignment } from '@/api'
import { MathContent, MathText } from '@/lib/mathjax'
import { FadeUp } from '@/components/FadeUp'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { formatText } from './format-text'
import { TasksBlock } from './TasksBlock'

export function AssignmentInfoCard({ assignment, submitted, reviewed }: { assignment: Assignment; submitted: number; reviewed: number }) {
  return (
    <FadeUp asChild i={1}>
    <Card className="gap-0 overflow-hidden p-0">
      <section aria-label="Условие и баллы" className="p-4 pb-4 sm:p-6 sm:pb-5">
        {/* на телефоне заголовок уже есть выше */}
        <MathText
          inline
          text={assignment.title}
          className="mb-2 !hidden text-xl font-semibold !leading-snug md:!block"
        />
        {assignment.statement && (
          <MathContent
            html={formatText(assignment.statement, { tex: true })}
            className="mb-4 whitespace-pre-wrap break-words text-base leading-relaxed text-muted-foreground"
          />
        )}
        <div className="flex flex-wrap gap-2">
          <Badge variant="outline" className="gap-1 border-info/30 bg-info/10 text-info">
            <Users className="size-3" /> Сдано: {submitted}
          </Badge>
          <Badge variant="outline" className="gap-1 border-success/30 bg-success/10 text-success">
            <Check className="size-3" /> Проверено {reviewed} из {submitted}
          </Badge>
        </div>
      </section>
      <TasksBlock assignment={assignment} />
      <div className="flex flex-wrap items-center gap-2 border-t p-4">
        <Button variant="outline" size="sm" className="max-md:h-11" asChild>
          <a href={'/api/assignments/' + assignment.id + '/reference'} download>
            <FileDown className="size-3.5" /> Скачать закрытый эталон .tex
          </a>
        </Button>
      </div>
    </Card>
    </FadeUp>
  )
}

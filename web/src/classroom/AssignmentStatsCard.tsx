import { Card } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'

export function AssignmentStatsCard({ submitted, reviewed }: { submitted: number; reviewed: number }) {
  const reviewedPct =
    submitted > 0
      ? Math.round((reviewed / submitted) * 100)
      : 0
  return (
    <Card className="gap-0 p-0">
      <div className="border-b px-5 py-4 text-base font-semibold">Статистика</div>
      <div className="p-5">
        <div className="mb-3 flex items-center justify-between">
          <span className="text-sm text-muted-foreground">Всего сдано</span>
          <span className="text-xl font-semibold">{submitted}</span>
        </div>
        <div className="mb-3 flex items-center justify-between">
          <span className="text-sm text-muted-foreground">Проверено</span>
          <span className="text-xl font-semibold text-success">
            {reviewed}
          </span>
        </div>
        <Progress value={reviewedPct} className="mb-1.5 h-1.5" />
        <div className="text-right text-xs text-muted-foreground">
          {reviewedPct}% проверено
        </div>
      </div>
    </Card>
  )
}

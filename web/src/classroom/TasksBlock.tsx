import { points, type Assignment } from '@/api'

export function TasksBlock({ assignment, scores = 'table' }: { assignment: Assignment; scores?: 'line' | 'table' | 'none' }) {
  const tasks = assignment.tasks
  if (!tasks.length || scores === 'none') return null
  if (scores === 'line') {
    return (
      <div className="border-t px-4 py-3 text-sm text-muted-foreground sm:px-6">
        Задачи: {tasks.map((t) => `${t.number} — ${points(t.max)} б.`).join(', ')}
      </div>
    )
  }
  return (
    <div className="border-t px-4 py-4 sm:px-6">
      <div className="mb-2.5 text-xs font-bold uppercase tracking-wider text-muted-foreground">
        Разбалловка
      </div>
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="text-muted-foreground">
            <th className="py-1 pr-2 text-left font-semibold">Задача</th>
            <th className="py-1 text-right font-semibold">Макс. баллов</th>
          </tr>
        </thead>
        <tbody>
          {tasks.map((t) => (
            <tr key={t.number} className="border-t">
              <td className="py-1.5 pr-2">Задача {t.number}</td>
              <td className="py-1.5 text-right font-semibold text-primary">{points(t.max)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t-2">
            <td className="pt-1.5 font-bold">Итого</td>
            <td className="pt-1.5 text-right font-bold text-primary">{points(tasks.reduce((n, t) => n + t.max, 0))}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  )
}

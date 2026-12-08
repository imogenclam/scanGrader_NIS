import { Link } from '@tanstack/react-router'
import { MathText } from '@/lib/mathjax'
import type { Assignment } from '@/api'

// на телефоне ссылки высотой 44 px
export function StudentBreadcrumbs({ assignment }: { assignment: Assignment }) {
  return (
    <div className="mb-4 truncate text-sm text-muted-foreground max-md:flex max-md:items-center max-md:gap-1">
      <Link to="/classroom/subjects" className="hover:text-foreground max-md:flex max-md:min-h-11 max-md:shrink-0 max-md:items-center">
        Мои предметы
      </Link>
      <span className="max-md:shrink-0">{' › '}</span>
      <Link
        to="/classroom/subjects/$id"
        params={{ id: String(assignment.subject_id) }}
        className="hover:text-foreground max-md:min-h-11 max-md:min-w-11 max-md:truncate max-md:leading-[44px]"
      >
        {assignment.subject_title || 'Предмет'}
      </Link>
      <span className="max-md:shrink-0">{' › '}</span>
      <MathText inline text={assignment.title} className="!inline !whitespace-nowrap text-foreground max-md:min-w-0 max-md:truncate" />
    </div>
  )
}

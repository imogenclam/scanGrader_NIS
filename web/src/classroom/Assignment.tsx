import { FileText } from 'lucide-react'
import { type Assignment, type Submission, type User, useData } from '@/api'
import { FadeUp, useFadeScreen } from '@/components/FadeUp'
import { EmptyState } from '@/components/EmptyState'
import { Badge } from '@/components/ui/badge'
import { MathText } from '@/lib/mathjax'
import { ErrorLine, Load } from '@/shared'
import { Upload } from './Upload'
import { AssignmentInfoCard } from './AssignmentInfoCard'
import { AssignmentStatsCard } from './AssignmentStatsCard'
import { SubmissionCard } from './SubmissionCard'
import { MySubmissionCard } from './MySubmissionCard'
import { StudentAssignmentCard } from './StudentAssignmentCard'
import { StudentBreadcrumbs } from './StudentBreadcrumbs'

type AssignmentDetail = { assignment: Assignment; submissions: Submission[] }

export function AssignmentPage({ id, user }: { id: number; user: User }) {
  const isTeacher = user.role === 'teacher'
  const { data, error, refresh } = useData<AssignmentDetail>('assignments/' + id,
    details => isTeacher || details.submissions[0]?.state !== 'approved')
  useFadeScreen(!!data)
  if (!data) return <Load error={error} retry={refresh} />
  const { assignment, submissions } = data
  if (!isTeacher) {
    const submission = submissions[0]
    return (
      <div className="mx-auto max-w-5xl">
        <StudentBreadcrumbs assignment={assignment} />
        <div className="min-w-0 space-y-5">
          <StudentAssignmentCard assignment={assignment} gradedByTask={submission?.state === 'approved'} />
          <ErrorLine text={error} />
          {submission ? <MySubmissionCard submission={submission} /> : <Upload assignmentId={id} onDone={refresh} />}
        </div>
      </div>
    )
  }

  const reviewed = submissions.filter((s) => s.state === 'approved').length
  return (
    <div>
      <FadeUp><StudentBreadcrumbs assignment={assignment} /></FadeUp>
      <FadeUp asChild><h1 className="text-xl font-semibold leading-tight sm:text-2xl">
        <MathText inline text={assignment.title} className="!leading-tight" />
      </h1></FadeUp>
      <FadeUp asChild><p className="mb-6 text-sm text-muted-foreground">Просмотр задания и работ студентов</p></FadeUp>
      <div className="grid items-start gap-6 lg:grid-cols-[1fr_320px]">
        <div className="min-w-0 space-y-6">
          <AssignmentInfoCard assignment={assignment} submitted={submissions.length} reviewed={reviewed} />
          <section>
            <FadeUp i={2} className="mb-3 flex flex-wrap items-center gap-2">
              <h2 className="font-semibold">Работы студентов</h2><Badge variant="secondary">{submissions.length}</Badge>
            </FadeUp>
            <ErrorLine text={error} />
            {submissions.length === 0 ? (
              <FadeUp i={3}><EmptyState icon={FileText} title="Пока никто не сдал работу">Студенты ещё не загрузили свои файлы</EmptyState></FadeUp>
            ) : (
              <div className="space-y-2.5">{submissions.map((s, idx) => (
                <FadeUp key={s.id} i={idx + 3}><SubmissionCard submission={s} /></FadeUp>
              ))}</div>
            )}
          </section>
        </div>
        <FadeUp i={2}><AssignmentStatsCard submitted={submissions.length} reviewed={reviewed} /></FadeUp>
      </div>
    </div>
  )
}

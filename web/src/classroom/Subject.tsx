import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { ClipboardList, Copy, Inbox, Plus, Send } from 'lucide-react'
import { useData, type Listed, type Subject, type User } from '@/api'
import { cn } from '@/lib/utils'
import { MathText } from '@/lib/mathjax'
import { FadeUp, useFadeScreen, useFadeUp } from '@/components/FadeUp'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/EmptyState'
import { Load } from '@/shared'
import { copyCode, copyInvite } from './utils'
import { SubjectHeader } from './SubjectHeader'

function SideBox({ title, children, className }: { title?: string; children: ReactNode; className?: string }) {
  return (
    <div className={cn('overflow-hidden rounded-xl border bg-card shadow-sm', className)}>
      {title && (
        <div className="border-b px-4 py-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {title}
        </div>
      )}
      {children}
    </div>
  )
}

function AssignmentCard({ assignment, step }: { assignment: Listed; step: number }) {
  const fade = useFadeUp(step)
  return (
    <div className={cn(fade.className, 'overflow-hidden rounded-xl border bg-card shadow-sm transition-shadow hover:shadow-md')} style={fade.style}>
      <div className="flex items-center gap-3 px-4.5 pb-3 pt-4">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10">
          <ClipboardList className="size-4.5 text-primary" />
        </div>
        <div className="min-w-0 flex-1">
          <MathText inline text={assignment.title} className="line-clamp-2 text-base font-semibold !leading-snug" />
        </div>
      </div>
      <div className="flex gap-1 border-t px-3 py-1.5 md:py-2">
        <Button variant="secondary" size="sm" className="h-11 px-4 md:h-8 md:px-3" asChild>
          <Link to="/classroom/assignments/$id" params={{ id: String(assignment.id) }} aria-label={`Открыть задание «${assignment.title}»`}>Открыть</Link>
        </Button>
      </div>
    </div>
  )
}

function InvitePanel({ subjectTitle, inviteCode }: { subjectTitle: string; inviteCode: string }) {
  return (
    <FadeUp i={3} className="flex w-full shrink-0 flex-col gap-3 lg:w-72">
        <SideBox title="Код предмета">
          <div className="p-4">
            {/* на телефоне код группы уже есть на баннере */}
            <div className="hidden md:block">
            <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Для студентов
            </div>
            <div className="mb-3 text-2xl font-semibold tracking-[4px] text-primary">
              {inviteCode}
            </div>
            </div>
            <div className="flex flex-col gap-2">
              <Button size="sm" className="h-11 w-full md:h-8" onClick={() => copyInvite(subjectTitle, inviteCode)}>
                <Send className="size-3.5" /> Скопировать приглашение
              </Button>
              <Button
                variant="secondary"
                size="sm"
                className="hidden h-11 w-full md:flex md:h-8"
                onClick={() => copyCode(inviteCode)}
              >
                <Copy className="size-3.5" /> Скопировать код
              </Button>
            </div>
            <p className="mt-2 text-xs max-md:text-sm text-muted-foreground">
              Студент сможет вступить в предмет по ссылке или по коду.
            </p>
          </div>
        </SideBox>
    </FadeUp>
  )
}

export function SubjectPage({ id, user }: { id: number; user: User }) {
  const { data, error, refresh } = useData<{ subject: Subject; assignments: Listed[]; has_assignment_draft?: boolean }>('subjects/' + id)
  const isTeacher = user.role === 'teacher'
  useFadeScreen(!!data)
  if (!data) return <Load error={error} retry={refresh} />
  const { subject, assignments } = data
  const publishLink = (
    <Link to="/classroom/subjects/$id/assignments/create" params={{ id: String(id) }}>
      <Plus className="size-4" /> {data.has_assignment_draft ? 'Продолжить черновик' : 'Создать задание'}
    </Link>
  )
  return (
    <div className="mx-auto max-w-5xl">
      <SubjectHeader subject={subject} isTeacher={isTeacher} />
      <FadeUp i={2} asChild><h2 className="mb-3 text-base font-semibold">Задания</h2></FadeUp>
      <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
        <div className="flex min-w-0 flex-1 flex-col gap-2.5">
          {isTeacher && <Button className="h-11 w-full md:hidden" asChild>{publishLink}</Button>}
          {assignments.length === 0 ? (
            <FadeUp i={3}><EmptyState icon={Inbox}>
              Заданий пока нет{isTeacher && !data.has_assignment_draft ? ' — нажмите «+ Создать задание»' : ''}
            </EmptyState></FadeUp>
          ) : assignments.map((assignment, idx) => <AssignmentCard key={assignment.id} assignment={assignment} step={idx + 3} />)}
        </div>
        {isTeacher && subject.invite_code && <InvitePanel subjectTitle={subject.title} inviteCode={subject.invite_code} />}
      </div>
      {isTeacher && <Button size="lg" className="fixed bottom-6 right-6 z-40 hidden shadow-lg shadow-primary/30 md:inline-flex" asChild>{publishLink}</Button>}
    </div>
  )
}

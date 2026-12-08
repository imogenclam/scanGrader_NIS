import { Link } from '@tanstack/react-router'
import { FileText, GraduationCap, Link2, LogIn, Plus, Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { EmptyState, ErrorState } from '@/components/EmptyState'
import { Skeleton } from '@/components/ui/skeleton'
import { FadeUp, useFadeScreen, useFadeUp } from '@/components/FadeUp'
import { cn } from '@/lib/utils'
import { useData, type Subject, type User } from '@/api'
import { cardGradient, subjectAccent, copyCode, firstChar } from './utils'

function SkeletonCard() {
  return (
    <div className="overflow-hidden rounded-xl border bg-card shadow-sm">
      <Skeleton className="h-[100px] w-full rounded-none" />
      <div className="px-4 py-4">
        <Skeleton className="mb-2 h-3 w-1/2" />
        <Skeleton className="h-3 w-3/4" />
      </div>
      <div className="border-t px-3 py-2.5">
        <Skeleton className="size-8 rounded-md" />
      </div>
    </div>
  )
}

function SubjectCard({ subject, isTeacher, step }: { subject: Subject; isTeacher: boolean; step: number }) {
  const fade = useFadeUp(step)
  const gradient = cardGradient(subject.id)
  const accent = subjectAccent(subject.id)

  return (
    <article
      style={{ ...fade.style, borderLeftColor: accent }}
      className={cn(
        fade.className,
        'relative flex min-w-0 flex-col overflow-hidden rounded-xl border border-l-4 bg-card shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md',
      )}
    >
      <div className="relative min-h-[100px] overflow-hidden px-5 pb-4 pt-5" style={{ background: gradient }}>
        <div className="pointer-events-none absolute -bottom-8 -right-5 size-24 rounded-full bg-white/10" />
        <div className="pointer-events-none absolute -bottom-12 right-5 size-36 rounded-full bg-white/5" />
        <div className="relative z-[1] max-w-[calc(100%-44px)] break-words text-lg font-semibold leading-snug text-white">
          {subject.title}
        </div>
        {subject.description && (
          <div className="relative z-[1] mt-1 max-w-[calc(100%-44px)] truncate text-xs max-md:text-sm text-white/75">
            {subject.description}
          </div>
        )}
        <div className="absolute bottom-2.5 right-3.5 z-[1] flex size-11 items-center justify-center rounded-full bg-white/20 text-xl font-semibold text-white">
          {firstChar(subject.title)}
        </div>
      </div>

      <Link to="/classroom/subjects/$id" params={{ id: String(subject.id) }} aria-label={subject.title}
        className="absolute inset-0 z-10 rounded-xl focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring" />

      <div className="flex min-h-[54px] flex-1 flex-col justify-center border-b px-4.5 py-3.5">
        {subject.latest_title ? (
          <>
            <div className="mb-0.5 text-xs uppercase tracking-wide text-muted-foreground">Последнее задание</div>
            <div className="truncate text-sm text-muted-foreground">{subject.latest_title}</div>
          </>
        ) : subject.assignments > 0 ? (
          <div className="text-sm text-muted-foreground">Заданий: {subject.assignments}</div>
        ) : (
          isTeacher ? (
            <Link
              to="/classroom/subjects/$id/assignments/create"
              params={{ id: String(subject.id) }}
              className="relative z-20 inline-flex w-fit items-center gap-1.5 text-sm font-medium text-primary hover:underline"
            >
              <Plus className="size-3.5" /> Выдать первое задание
            </Link>
          ) : (
            <div className="text-sm text-muted-foreground">Заданий пока нет</div>
          )
        )}
      </div>

      <div className="flex items-center gap-2 px-3 py-2">
        {(
          <div className="flex flex-1 items-center gap-3 pl-1.5 text-xs text-muted-foreground">
            {isTeacher && <span className="inline-flex items-center gap-1 tabular-nums" title="Студентов">
              <Users className="size-3.5" /> {subject.students}
            </span>}
            <span className="inline-flex items-center gap-1 tabular-nums" title="заданий">
              <FileText className="size-3.5" /> {subject.assignments}
            </span>
          </div>
        )}
        {isTeacher && subject.invite_code && (
          <Button
            variant="ghost"
            size="icon"
            title="Скопировать код"
            className="relative z-20"
            aria-label={'Скопировать код предмета «' + subject.title + '»'}
            onClick={() => copyCode(subject.invite_code!)}
          >
            <Link2 className="size-4" />
          </Button>
        )}
      </div>
    </article>
  )
}

function NoSubjects({ isTeacher }: { isTeacher: boolean }) {
  return (
    <FadeUp i={1} className="col-span-full">
    <EmptyState
      icon={GraduationCap}
      title={isTeacher ? 'Создайте первый предмет' : 'Нет предметов'}
      action={
        isTeacher ? (
          <Button asChild>
            <Link to="/classroom/subjects/create">
              <Plus className="size-4" /> Создать предмет
            </Link>
          </Button>
        ) : (
          <Button asChild>
            <Link to="/classroom/join">Вступить по коду</Link>
          </Button>
        )
      }
    >
      {isTeacher ? 'Студенты смогут присоединяться по коду' : 'Введите код предмета от преподавателя'}
    </EmptyState>
    </FadeUp>
  )
}

export function SubjectsPage({ user }: { user: User }) {
  const isTeacher = user.role === 'teacher'
  const { data, error, refresh } = useData<Subject[]>('subjects')
  useFadeScreen(!!data || !!error)
  return (
    <div className="mx-auto max-w-6xl">
      <FadeUp className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Мои предметы</h1>
        {isTeacher ? (
          <Button asChild>
            <Link to="/classroom/subjects/create"><Plus className="size-4" /> Предмет</Link>
          </Button>
        ) : (
          <Button asChild>
            <Link to="/classroom/join"><LogIn className="size-4" /> Вступить по коду</Link>
          </Button>
        )}
      </FadeUp>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(270px,100%),1fr))] gap-4.5">
        {!data && !error && <><SkeletonCard /><SkeletonCard /><SkeletonCard /></>}
        {error && <ErrorState className="col-span-full" action={<Button variant="outline" onClick={refresh}>Повторить</Button>}>{error}</ErrorState>}
        {data?.length === 0 && <NoSubjects isTeacher={isTeacher} />}
        {data?.map((s, idx) => <SubjectCard key={s.id} subject={s} isTeacher={isTeacher} step={idx + 1} />)}
      </div>
    </div>
  )
}

import { Link } from '@tanstack/react-router'
import { Copy } from 'lucide-react'
import { FadeUp } from '@/components/FadeUp'
import { cn } from '@/lib/utils'
import { bannerGradient, copyCode } from './utils'
import type { Subject } from '@/api'

export function SubjectHeader({ subject, isTeacher }: { subject: Subject; isTeacher: boolean }) {
  return (
    <>
      <FadeUp className="mb-4 flex flex-wrap items-center gap-2">
        <Link
          to="/classroom/subjects"
          className="rounded-md px-2 py-1 text-sm text-muted-foreground hover:bg-accent hover:text-foreground max-md:inline-flex max-md:min-h-11 max-md:items-center"
        >
          ← Мои предметы
        </Link>
        <span className="hidden text-border sm:inline">/</span>
        <span className="hidden min-w-0 max-w-full truncate text-base font-medium sm:inline">{subject.title}</span>
      </FadeUp>

      <FadeUp
        i={1}
        className={cn('relative mb-5 flex min-h-[108px] flex-col justify-center gap-2 overflow-hidden rounded-xl px-4 py-4 sm:px-7', isTeacher && subject.invite_code && 'md:pr-44')}
        style={{ background: bannerGradient(subject.id) }}
      >
        <div className="pointer-events-none absolute -top-8 right-0 size-48 rounded-full bg-white/10" />
        <div className="pointer-events-none absolute -bottom-14 right-20 size-40 rounded-full bg-white/5" />
        <h1 className="relative z-[1] break-words text-xl font-semibold leading-tight text-white [text-shadow:0_1px_4px_rgba(0,0,0,.2)] sm:text-2xl">
          {subject.title}
        </h1>
        {subject.description && <p className="relative z-[1] line-clamp-3 max-w-prose whitespace-pre-line text-sm text-white/85">{subject.description}</p>}
        {isTeacher && subject.invite_code && (
          <button
            onClick={() => copyCode(subject.invite_code!)}
            className="relative z-[1] flex min-h-11 w-fit items-center gap-2 rounded-full border border-white/25 bg-black/20 px-4 py-1.5 text-sm text-white backdrop-blur transition-colors hover:bg-black/35 md:absolute md:bottom-2.5 md:right-4 md:min-h-0 md:px-3.5 md:py-1 md:text-xs"
          >
            <Copy className="size-3.5" /> Код:{' '}
            <span className="font-bold tracking-[2px]">{subject.invite_code!}</span>
            <span className="text-white/75 md:hidden">· скопировать</span>
          </button>
        )}
      </FadeUp>

    </>
  )
}

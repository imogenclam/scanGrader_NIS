import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

export function RoleChoice({
  icon: Icon,
  title,
  sub,
  selected,
  onSelect,
  goal,
}: {
  icon: LucideIcon
  title: string
  sub: string
  selected: boolean
  onSelect: () => void
  goal?: string
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      data-ym-goal={goal}
      className={cn(
        'grid min-w-0 grid-cols-[auto_1fr] items-center gap-x-3 gap-y-0.5 rounded-xl border px-3.5 py-3 text-left transition min-[420px]:flex min-[420px]:flex-col min-[420px]:items-start min-[420px]:gap-1.5',
        'hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        selected
          ? 'border-primary bg-primary/10 shadow-sm shadow-primary/10'
          : 'border-foreground/20 bg-background/40',
      )}
    >
      <Icon className={cn('row-span-2 size-5 shrink-0', selected ? 'text-primary' : 'text-muted-foreground')} />
      <div className="text-base font-medium leading-tight">{title}</div>
      <div className="text-xs leading-snug text-muted-foreground">{sub}</div>
    </button>
  )
}

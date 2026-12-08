import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

interface EmptyStateProps {
  icon?: LucideIcon
  title?: ReactNode
  children?: ReactNode
  action?: ReactNode
  className?: string
  role?: 'alert'
}

// с заголовком — на всю страницу, без него — компактно во вкладке
export function EmptyState({ icon: Icon, title, children, action, className, role }: EmptyStateProps) {
  return (
    <div
      role={role}
      className={cn('rounded-xl border border-dashed bg-card px-6 text-center', title ? 'py-16' : 'py-12', className)}
    >
      {Icon && <Icon className={cn('mx-auto text-muted-foreground/40', title ? 'mb-4 size-12' : 'mb-3 size-10')} />}
      {title && <h3 className="mb-1.5 font-semibold">{title}</h3>}
      {children && <div className="text-sm text-muted-foreground">{children}</div>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  )
}

export function ErrorState(props: Omit<EmptyStateProps, 'icon' | 'role'>) {
  return <EmptyState role="alert" {...props} />
}

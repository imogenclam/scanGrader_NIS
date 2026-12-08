import { type ReactNode, useState } from 'react'
import { Link, type LinkProps } from '@tanstack/react-router'
import { BookOpen, ChevronsLeft, ChevronsRight, GraduationCap, LogOut, Menu, Plus, User, type LucideIcon } from 'lucide-react'
import { toast } from 'sonner'
import { useUser } from '@/lib/auth'
import { errorMessage } from '@/lib/api'
import { cn } from '@/lib/utils'
import { logout } from '@/features/auth/api'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { ThemeToggle } from '@/components/ThemeToggle'

function navLinkClass(collapsed: boolean) {
  return cn(
    'flex min-h-11 items-center gap-2.5 overflow-hidden whitespace-nowrap rounded-md px-3 py-2 text-base text-muted-foreground transition-colors hover:bg-accent hover:text-foreground [&.active]:bg-accent [&.active]:font-medium [&.active]:text-foreground',
    collapsed && 'justify-center px-0',
  )
}

function NavSection({ title, collapsed }: { title: string; collapsed: boolean }) {
  return collapsed ? (
    <div className="mx-3 mt-3 border-t border-border/60" />
  ) : (
    <div className="overflow-hidden whitespace-nowrap px-3 pb-1 pt-4 text-xs font-semibold uppercase tracking-wide text-muted-foreground/70">
      {title}
    </div>
  )
}

function NavLink({to, icon: Icon, label, collapsed}: {to: LinkProps['to']; icon: LucideIcon; label: string; collapsed: boolean}) {
  return (
    <Link to={to} activeOptions={{exact: true}} className={navLinkClass(collapsed)} title={label} aria-label={label}>
      <Icon className="size-4 shrink-0" />
      {!collapsed && <span className="min-w-0 truncate">{label}</span>}
    </Link>
  )
}

async function logoutAndLeave() {
  try {
    await logout()
    window.location.assign('/login')
  } catch (error) {
    toast.error(errorMessage(error, 'Не удалось выйти из аккаунта'))
  }
}

function SidebarLinks({onNavigate, collapsed = false, withLogout = false}: {onNavigate?: () => void; collapsed?: boolean; withLogout?: boolean}) {
  const { isTeacher } = useUser()
  return (
    <nav className="flex flex-col px-2 pb-4" onClick={onNavigate}>
      <NavSection title="Общее" collapsed={collapsed} />
      <NavLink to="/profile" icon={User} label="Профиль" collapsed={collapsed} />
      <NavSection title="Classroom" collapsed={collapsed} />
      <NavLink to="/classroom/subjects" icon={BookOpen} label="Мои предметы" collapsed={collapsed} />
      {isTeacher
        ? <NavLink to="/classroom/subjects/create" icon={Plus} label="Создать предмет" collapsed={collapsed} />
        : <NavLink to="/classroom/join" icon={GraduationCap} label="Вступить в предмет" collapsed={collapsed} />}
      {withLogout && <button type="button" onClick={logoutAndLeave} className={navLinkClass(collapsed)}><LogOut className="size-4" /> Выйти</button>}
    </nav>
  )
}

export function AppShell({ children }: { children: ReactNode }) {
  const { user } = useUser()
  const [mobileOpen, setMobileOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem('sg-sidebar-collapsed') === '1'
    } catch {
      return false
    }
  })
  const toggleCollapsed = () => {
    setCollapsed((c) => {
      const next = !c
      try {
        localStorage.setItem('sg-sidebar-collapsed', next ? '1' : '0')
      } catch {}
      return next
    })
  }

  return (
    <div className="min-h-screen" data-app-shell>
      <header className="sticky top-0 z-40 flex h-14 items-center gap-2 bg-background px-3 sm:gap-3 sm:px-4">
        <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
          <SheetTrigger asChild>
            <Button variant="ghost" size="icon" className="size-11 md:hidden" aria-label="Меню">
              <Menu className="size-5" />
            </Button>
          </SheetTrigger>
          <SheetContent side="left" className="w-64 overflow-y-auto p-0 pt-10">
            <SheetTitle className="sr-only">Навигация</SheetTitle>
            <SidebarLinks onNavigate={() => setMobileOpen(false)} withLogout />
          </SheetContent>
        </Sheet>

        <Link
          to="/classroom/subjects"
          className={cn('text-lg font-semibold tracking-tight max-md:inline-flex max-md:min-h-11 max-md:items-center max-md:gap-[0.2em]', !collapsed && 'md:hidden')}
        >
          Scan <span className="text-primary">Grader</span>
        </Link>

        <div className="flex-1" />
        <div className="flex-1 md:hidden" />

        <ThemeToggle />

        {user && (
          <Link
            to="/profile"
            aria-label="Профиль"
            className="flex size-11 min-w-0 shrink-0 items-center justify-center gap-2 rounded-full text-sm font-medium hover:bg-accent sm:max-w-[40%] sm:w-auto sm:justify-start sm:py-1 sm:pl-1 sm:pr-3"
          >
            <Avatar className="size-8 sm:size-7">
              <AvatarFallback className="bg-primary/10 text-xs text-primary">{(user.full_name || user.login).charAt(0).toUpperCase()}</AvatarFallback>
            </Avatar>
            <span className="hidden truncate sm:inline">{user.full_name}</span>
          </Link>
        )}

        {user && (
          <Button
            variant="outline"
            size="sm"
            onClick={logoutAndLeave}
            aria-label="Выйти"
            className="hidden md:inline-flex"
          >
            <LogOut className="size-4" /> <span className="hidden sm:inline">Выйти</span>
          </Button>
        )}
      </header>

      <div className="flex">
        {/* mt-3 = top у sticky: иначе меню прыгает между короткими и длинными страницами */}
        <aside
          className={cn(
            'sticky top-[4.25rem] mx-3 mt-3 hidden h-[calc(100vh-5rem)] shrink-0 overflow-y-auto overflow-x-hidden rounded-2xl border bg-card transition-[width] duration-200 ease-in-out md:block',
            collapsed ? 'w-16' : 'w-60',
          )}
        >
          <div className={cn('flex items-center py-2', collapsed ? 'justify-center' : 'justify-between px-3')}>
            <Link
              to="/classroom/subjects"
              className={cn(
                'overflow-hidden whitespace-nowrap text-lg font-semibold tracking-tight transition-all duration-200 ease-in-out',
                collapsed ? 'max-w-0 opacity-0' : 'max-w-[180px] opacity-100',
              )}
            >
              Scan <span className="text-primary">Grader</span>
            </Link>
            <Button
              variant="ghost"
              size="icon"
              className="size-8 shrink-0"
              onClick={toggleCollapsed}
              aria-label={collapsed ? 'Развернуть меню' : 'Свернуть меню'}
              title={collapsed ? 'Развернуть меню' : 'Свернуть меню'}
            >
              {collapsed ? <ChevronsRight className="size-4" /> : <ChevronsLeft className="size-4" />}
            </Button>
          </div>
          <SidebarLinks collapsed={collapsed} />
        </aside>
        <main className={cn('min-w-0 flex-1 p-4 md:p-6')}>{children}</main>
      </div>
    </div>
  )
}

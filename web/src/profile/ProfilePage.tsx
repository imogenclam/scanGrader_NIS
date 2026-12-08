import { useState, type FormEvent } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import { request, useAction, type User } from '@/api'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { FadeUp, useFadeScreen } from '@/components/FadeUp'
import { ErrorLine } from '@/shared'
import { UnsavedChangesGuard } from '@/classroom/UnsavedChangesGuard'

export function ProfilePage({ user, onUser }: { user: User; onUser: (user: User) => void }) {
  const navigate = useNavigate()
  const profileQuery = new URLSearchParams(window.location.search)
  const inviteCode = profileQuery.get('join')
  const parts = user.full_name.trim().split(/\s+/)
  const [lastName, setLastName] = useState(parts[0] ?? '')
  const [firstName, setFirstName] = useState(parts[1] ?? '')
  const [middleName, setMiddleName] = useState(parts.slice(2).join(' '))
  const [group, setGroup] = useState(user.group)
  const action = useAction()
  useFadeScreen()
  const fullName = [lastName, firstName, middleName].map((part) => part.trim()).filter(Boolean).join(' ')
  const dirty = fullName !== user.full_name || group.trim() !== user.group
  const displayName = user.full_name || user.login
  function submit(e: FormEvent) {
    e.preventDefault()
    void action.run(async () => {
      if (!fullName || Array.from(fullName).length > 120) throw new Error('Укажите ФИО длиной до 120 знаков.')
      const updated = await request<User>('profile', 'PUT', { full_name: fullName, group: group.trim() })
      onUser(updated)
      toast.success('Личные данные сохранены')
      if (inviteCode !== null) {
        const query = new URLSearchParams()
        if (inviteCode) query.set('code', inviteCode)
        if (profileQuery.get('auto') === '1') query.set('auto', '1')
        await navigate({ href: '/classroom/join' + (query.size ? '?' + query.toString() : ''), ignoreBlocker: true })
      }
    })
  }

  return (
    <div className="mx-auto max-w-3xl">
      <FadeUp className="mb-6">
        <h1 className="text-2xl font-semibold">Профиль</h1>
        <p className="text-sm text-muted-foreground">Управление личными данными</p>
      </FadeUp>
      <UnsavedChangesGuard when={dirty} description="Изменения профиля ещё не сохранены." />
      <FadeUp asChild i={2}>
        <Card>
          <CardHeader><CardTitle className="text-lg">Личные данные</CardTitle></CardHeader>
          <CardContent>
            <div className="mb-6 flex items-center gap-5 border-b pb-6">
              <Avatar className="size-20 border">
                <AvatarFallback className="text-2xl font-bold">{displayName.charAt(0).toUpperCase()}</AvatarFallback>
              </Avatar>
              <div className="min-w-0">
                <div className="break-words font-semibold">{displayName}</div>
                <div className="text-sm text-muted-foreground">{user.role === 'teacher' ? 'Преподаватель' : 'Студент'}</div>
              </div>
            </div>
            <form onSubmit={submit} className="form-stack">
              <div className="space-y-1.5">
                <Label htmlFor="login">Логин</Label>
                <Input id="login" value={user.login} disabled />
                <p className="text-xs max-md:text-sm text-muted-foreground">Логин изменить нельзя</p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="lastName">Фамилия</Label>
                <Input id="lastName" autoComplete="family-name" maxLength={120} value={lastName} onChange={(e) => setLastName(e.target.value)} placeholder="Иванов" />
              </div>
              <div className="grid gap-3 min-[420px]:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="firstName">Имя</Label>
                  <Input id="firstName" autoComplete="given-name" maxLength={120} value={firstName} onChange={(e) => setFirstName(e.target.value)} placeholder="Иван" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="middleName">Отчество</Label>
                  <Input
                    id="middleName" autoComplete="additional-name" maxLength={120}
                    value={middleName}
                    onChange={(e) => setMiddleName(e.target.value)}
                    placeholder="Иванович"
                  />
                </div>
              </div>
              {user.role === 'student' && (
                <div className="space-y-1.5">
                  <Label htmlFor="groupNumber">Номер группы</Label>
                  <Input
                    id="groupNumber" maxLength={40} required
                    value={group}
                    onChange={(e) => setGroup(e.target.value)}
                    placeholder="Например: ИУ6-32Б"
                  />
                </div>
              )}
              {user.email && (
                <div className="space-y-1.5">
                  <Label htmlFor="email">Email</Label>
                  <Input id="email" type="email" value={user.email} readOnly />
                </div>
              )}
              <ErrorLine text={action.error} />
              <Button type="submit" className="justify-self-start" disabled={action.busy}>{action.busy ? 'Сохранение…' : 'Сохранить'}</Button>
            </form>
          </CardContent>
        </Card>
      </FadeUp>
    </div>
  )
}

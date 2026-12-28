'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useTheme } from 'next-themes';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { apiClient } from '@/shared/api/client';
import { useRealtimeState } from '@/shared/realtime';
import { Button } from '@/shared/ui';

const links = [
  { href: '/', label: 'Мониторы', icon: '◉' },
  { href: '/incidents', label: 'Инциденты', icon: '◇' },
  { href: '/settings', label: 'Настройки', icon: '⚙' },
];

function Navigation() {
  const pathname = usePathname();
  const params = useSearchParams();
  const projectId =
    /^\/projects\/([^/]+)\/monitors\//.exec(pathname)?.[1] ??
    params.get('project');
  const projectQuery = projectId
    ? `?${new URLSearchParams({ project: projectId })}`
    : '';
  return (
    <nav
      aria-label="Основная навигация"
      className="flex flex-1 lg:flex-col lg:gap-1"
    >
      {links.map(({ href, label, icon }) => (
        <Link
          key={href}
          href={`${href}${projectQuery}`}
          aria-current={
            pathname === href ||
            (href !== '/' && pathname.startsWith(`${href}/`))
              ? 'page'
              : undefined
          }
          className="flex min-h-11 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-lg px-2 py-2 text-xs font-medium text-subtle aria-[current=page]:bg-selected aria-[current=page]:text-foreground lg:flex-none lg:flex-row lg:justify-start lg:gap-3 lg:px-4 lg:text-sm"
        >
          <span aria-hidden="true" className="text-lg leading-none">
            {icon}
          </span>
          {label}
        </Link>
      ))}
    </nav>
  );
}

function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  return (
    <Button
      type="button"
      onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
      variant="outline"
      className="min-h-11 border-line px-4 hover:bg-selected"
    >
      Сменить тему
    </Button>
  );
}

export function Shell({ children }: Readonly<{ children: React.ReactNode }>) {
  const queryClient = useQueryClient();
  const realtimeState = useRealtimeState();
  const [loggingOut, setLoggingOut] = useState(false);

  async function logout() {
    setLoggingOut(true);
    try {
      await apiClient.logout();
      queryClient.clear();
      window.location.replace('/login');
    } catch {
      toast.error('Не удалось выйти. Проверьте соединение и попробуйте снова.');
      setLoggingOut(false);
    }
  }

  return (
    <div className="min-h-dvh lg:flex">
      <aside className="hidden w-64 shrink-0 border-r border-line bg-surface lg:flex lg:min-h-dvh lg:flex-col lg:gap-8 lg:p-6">
        <Link
          href="/"
          className="flex min-h-11 items-center text-xl font-bold tracking-tight"
        >
          Veylance
        </Link>
        <Navigation />
      </aside>
      <div className="min-w-0 flex-1">
        <header className="flex min-h-16 items-center justify-between gap-4 border-b border-line bg-surface px-5 sm:px-8">
          <span className="font-bold lg:hidden">Veylance</span>
          <span className="hidden text-sm font-medium text-subtle lg:block">
            Мониторинг сервисов
          </span>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <Button
              type="button"
              variant="outline"
              className="min-h-11 px-4"
              onClick={() => void logout()}
              disabled={loggingOut}
            >
              {loggingOut ? 'Выход…' : 'Выйти'}
            </Button>
          </div>
        </header>
        <div
          className="flex h-8 items-center border-b border-line px-5 text-xs text-subtle sm:px-8"
          role="status"
          aria-live="polite"
        >
          {realtimeState === 'connected'
            ? 'На связи'
            : realtimeState === 'reconnecting'
              ? 'Переподключение'
              : 'Обновление по опросу'}
        </div>
        <main className="mx-auto w-full max-w-6xl px-5 pt-8 pb-[calc(6rem+env(safe-area-inset-bottom))] sm:px-8 lg:pb-8">
          {children}
        </main>
      </div>
      <div className="fixed inset-x-0 bottom-0 z-10 border-t border-line bg-surface px-2 pb-[env(safe-area-inset-bottom)] lg:hidden">
        <Navigation />
      </div>
    </div>
  );
}

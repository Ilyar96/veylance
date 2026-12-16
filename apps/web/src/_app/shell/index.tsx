'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTheme } from 'next-themes';
import { Button } from '@/shared/ui';

const links = [
  { href: '/', label: 'Мониторы', icon: '◉' },
  { href: '/incidents', label: 'Инциденты', icon: '◇' },
  { href: '/settings', label: 'Настройки', icon: '⚙' },
];

function Navigation() {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Основная навигация"
      className="flex flex-1 lg:flex-col lg:gap-1"
    >
      {links.map(({ href, label, icon }) => (
        <Link
          key={href}
          href={href}
          aria-current={pathname === href ? 'page' : undefined}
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
          <ThemeToggle />
        </header>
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

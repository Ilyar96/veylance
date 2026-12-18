import { cn } from 'cn';
import { Button } from './button';

export function EmptyState({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <section className="rounded-2xl border border-line bg-surface p-6 sm:p-8">
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="mt-2 max-w-prose text-sm leading-6 text-subtle">
        {description}
      </p>
    </section>
  );
}

export function Skeleton({
  label = 'Загрузка',
  className = '',
}: {
  label?: string;
  className?: string;
}) {
  return (
    <div
      role="status"
      aria-label={label}
      className={cn(
        'h-24 animate-pulse rounded-2xl bg-skeleton motion-reduce:animate-none',
        className,
      )}
    />
  );
}

export function ErrorState({ onRetry }: { onRetry: () => void }) {
  return (
    <section
      role="alert"
      className="rounded-2xl border border-line bg-surface p-6"
    >
      <h2 className="font-semibold">Не удалось загрузить данные</h2>
      <p className="mt-2 text-sm text-subtle">
        Проверьте соединение и попробуйте ещё раз.
      </p>
      <Button type="button" onClick={onRetry} className="mt-4 min-h-11 px-4">
        Повторить
      </Button>
    </section>
  );
}

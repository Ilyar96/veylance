import { EmptyState } from '@/shared/ui';

export function PlaceholderPage({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm font-medium text-subtle">Veylance</p>
        <h1 className="mt-1 text-3xl font-bold tracking-tight">{title}</h1>
      </div>
      <EmptyState title="Здесь пока пусто" description={description} />
    </div>
  );
}

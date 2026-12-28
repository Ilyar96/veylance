'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import {
  IncidentDateTime,
  IncidentDuration,
  IncidentList,
  fetchIncidents,
  incidentPath,
  reasonLabel,
} from '@/entities/incidents';
import { EmptyState, ErrorState, Skeleton } from '@/shared/ui';

export function MonitorIncidents({
  projectId,
  monitorId,
}: {
  projectId: string;
  monitorId: string;
}) {
  const recent = useQuery({
    queryKey: ['incidents', projectId, { monitorId }, 'recent'],
    queryFn: () => fetchIncidents(projectId, { monitorId }, null, 5),
    refetchInterval: 15_000,
  });
  const incidents = recent.data?.items ?? [];
  const open = incidents.find((incident) => !incident.resolvedAt);

  return (
    <section className="flex min-w-0 flex-col gap-4">
      <h2 className="text-xl font-semibold">Инциденты</h2>
      {recent.isPending && <Skeleton label="Загрузка инцидентов" />}
      {recent.isError && <ErrorState onRetry={() => void recent.refetch()} />}
      {open && (
        <div
          role="alert"
          className="flex min-w-0 flex-col gap-2 rounded-2xl border border-status-down bg-status-down/10 p-4"
        >
          <h3 className="font-semibold">Открытый инцидент</h3>
          <p>{reasonLabel(open.reason)}</p>
          <p>
            Начало: <IncidentDateTime value={open.startedAt} />, длительность:{' '}
            <IncidentDuration incident={open} />
          </p>
          <Link
            className="inline-flex min-h-11 items-center self-start underline"
            href={incidentPath(open.id, projectId)}
          >
            Открыть инцидент
          </Link>
        </div>
      )}
      {recent.isSuccess &&
        (incidents.length ? (
          <>
            <h3 className="font-semibold">Последние инциденты</h3>
            <IncidentList incidents={incidents} />
          </>
        ) : (
          <EmptyState
            title="Инцидентов не было"
            description="Здесь появятся открытые и закрытые инциденты монитора."
          />
        ))}
    </section>
  );
}

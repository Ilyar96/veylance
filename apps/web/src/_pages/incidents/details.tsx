'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Incident, IncidentTimelineEvent } from '@veylance/contracts';
import { IdSchema } from '@veylance/contracts';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef } from 'react';
import {
  IncidentDateTime,
  IncidentDuration,
  IncidentStateBadge,
  acknowledgeIncident,
  eventLabels,
  fetchIncident,
  fetchIncidentEvents,
  incidentState,
  reasonLabel,
  sortTimeline,
} from '@/entities/incidents';
import { ApiError } from '@/shared/api/client';
import { useProjectRealtime } from '@/shared/realtime';
import { Button, EmptyState, ErrorState, Skeleton } from '@/shared/ui';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/shared/ui/card';

const optimisticId = '00000000-0000-4000-8000-000000000000';

function NotFound({ projectId }: { projectId: string | null }) {
  return (
    <div className="flex flex-col gap-4">
      <EmptyState
        title="Инцидент не найден"
        description="Инцидент не существует или недоступен."
      />
      <Link
        className="min-h-11 self-start underline"
        href={
          projectId
            ? `/incidents?project=${encodeURIComponent(projectId)}`
            : '/incidents'
        }
      >
        К списку инцидентов
      </Link>
    </div>
  );
}

function Timeline({ incidentId }: { incidentId: string }) {
  const events = useQuery({
    queryKey: ['incident-events', incidentId],
    queryFn: () => fetchIncidentEvents(incidentId),
  });

  return (
    <section className="flex min-w-0 flex-col gap-4">
      <h2 className="text-xl font-semibold">Хронология</h2>
      {events.isPending && <Skeleton label="Загрузка хронологии" />}
      {events.isError && <ErrorState onRetry={() => void events.refetch()} />}
      {events.data &&
        (events.data.length ? (
          <ol className="flex flex-col gap-3 border-l border-line pl-4">
            {sortTimeline(events.data).map((event) => (
              <li key={event.id} className="flex min-w-0 flex-col gap-1">
                <span className="font-medium">{eventLabels[event.type]}</span>
                <IncidentDateTime value={event.createdAt} />
              </li>
            ))}
          </ol>
        ) : (
          <EmptyState
            title="Событий пока нет"
            description="События появятся после открытия инцидента."
          />
        ))}
    </section>
  );
}

export function IncidentDetailsPage({ incidentId }: { incidentId: string }) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const valid = IdSchema.safeParse(incidentId).success;
  const incident = useQuery({
    queryKey: ['incident', incidentId],
    queryFn: () => fetchIncident(incidentId),
    enabled: valid,
    refetchInterval: (query) => (query.state.data?.resolvedAt ? false : 15_000),
  });
  useProjectRealtime(incident.data?.projectId);
  useEffect(() => {
    if (incident.data && params.get('project') !== incident.data.projectId) {
      const next = new URLSearchParams(params.toString());
      next.set('project', incident.data.projectId);
      router.replace(`${pathname}?${next}`);
    }
  }, [incident.data, params, pathname, router]);
  const wasOpen = useRef(false);
  const resolvedAt = incident.data?.resolvedAt;
  useEffect(() => {
    if (incident.data && !resolvedAt) wasOpen.current = true;
    if (resolvedAt && wasOpen.current) {
      wasOpen.current = false;
      void queryClient.invalidateQueries({
        queryKey: ['incident-events', incidentId],
      });
    }
  }, [incident.data, resolvedAt, incidentId, queryClient]);
  const acknowledge = useMutation({
    mutationFn: () => acknowledgeIncident(incidentId),
    onMutate: async () => {
      await Promise.all([
        queryClient.cancelQueries({ queryKey: ['incident', incidentId] }),
        queryClient.cancelQueries({
          queryKey: ['incident-events', incidentId],
        }),
      ]);
      const previous = queryClient.getQueryData<Incident>([
        'incident',
        incidentId,
      ]);
      const previousEvents = queryClient.getQueryData<IncidentTimelineEvent[]>([
        'incident-events',
        incidentId,
      ]);
      const createdAt = new Date().toISOString();
      if (previous)
        queryClient.setQueryData<Incident>(['incident', incidentId], {
          ...previous,
          acknowledgedAt: createdAt,
          acknowledgedBy: optimisticId,
        });
      if (previousEvents)
        queryClient.setQueryData<IncidentTimelineEvent[]>(
          ['incident-events', incidentId],
          [
            ...previousEvents,
            {
              id: optimisticId,
              incidentId,
              type: 'incident.acknowledged',
              createdAt,
              authorId: optimisticId,
            },
          ],
        );
      return { previous, createdAt };
    },
    onError: (_error, _variables, context) => {
      queryClient.setQueryData<Incident>(['incident', incidentId], (current) =>
        current?.acknowledgedBy === optimisticId &&
        current.acknowledgedAt === context?.createdAt &&
        context.previous
          ? {
              ...current,
              acknowledgedAt: context.previous.acknowledgedAt,
              acknowledgedBy: context.previous.acknowledgedBy,
            }
          : current,
      );
      queryClient.setQueryData<IncidentTimelineEvent[]>(
        ['incident-events', incidentId],
        (events) =>
          events?.filter(
            (event) =>
              event.id !== optimisticId ||
              event.createdAt !== context?.createdAt,
          ),
      );
    },
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['incident', incidentId] }),
        queryClient.invalidateQueries({
          queryKey: ['incident-events', incidentId],
        }),
        queryClient.invalidateQueries({ queryKey: ['incidents'] }),
      ]);
    },
  });

  if (
    !valid ||
    (incident.error instanceof ApiError && incident.error.status === 404)
  )
    return <NotFound projectId={params.get('project')} />;
  if (incident.isPending) return <Skeleton label="Загрузка инцидента" />;
  if (!incident.data)
    return <ErrorState onRetry={() => void incident.refetch()} />;

  const current = incident.data;
  const state = incidentState(current);

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <Link
        className="min-h-11 self-start underline"
        href={`/incidents?project=${encodeURIComponent(current.projectId)}`}
      >
        К списку инцидентов
      </Link>
      <header className="flex min-w-0 flex-col gap-3">
        <h1 className="break-all text-3xl font-bold">{current.monitorName}</h1>
        <p className="break-all text-subtle">{current.monitorUrl}</p>
        <div>
          <IncidentStateBadge state={state} />
        </div>
      </header>
      {incident.isRefetchError && (
        <ErrorState onRetry={() => void incident.refetch()} />
      )}
      <Card className="@container min-w-0">
        <CardHeader>
          <CardTitle>Сводка</CardTitle>
          <CardDescription>{reasonLabel(current.reason)}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 @sm:grid-cols-2">
          <div>
            Начало: <IncidentDateTime value={current.startedAt} />
          </div>
          <div>
            Длительность: <IncidentDuration incident={current} />
          </div>
          <div>
            Закрыт:{' '}
            {current.resolvedAt ? (
              <IncidentDateTime value={current.resolvedAt} />
            ) : (
              'нет'
            )}
          </div>
          <div>
            Подтверждён:{' '}
            {current.acknowledgedAt ? (
              <IncidentDateTime value={current.acknowledgedAt} />
            ) : (
              'нет'
            )}
          </div>
        </CardContent>
      </Card>
      {!current.acknowledgedAt && (
        <div className="flex flex-col items-start gap-2">
          <Button
            type="button"
            className="min-h-11 px-4"
            disabled={acknowledge.isPending}
            onClick={() => acknowledge.mutate()}
          >
            Подтвердить инцидент
          </Button>
          {acknowledge.isError && (
            <p role="alert">
              Не удалось подтвердить инцидент. Попробуйте снова.
            </p>
          )}
        </div>
      )}
      <Timeline incidentId={incidentId} />
    </div>
  );
}

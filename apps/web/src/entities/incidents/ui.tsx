'use client';

import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import type { Incident } from '@veylance/contracts';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Badge } from '@/shared/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/shared/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/shared/ui/table';
import { fetchIncidents, type IncidentFilter } from './api';
import {
  formatIncidentDuration,
  incidentDurationMs,
  incidentPath,
  incidentState,
  incidentStateLabels,
  reasonLabel,
  type IncidentState,
} from './model';

const badgeVariants = {
  open: 'down',
  acknowledged: 'degraded',
  closed: 'up',
} as const;

const refreshMs = 15_000;

export function useIncidentPages(
  projectId: string,
  filter: IncidentFilter,
  enabled = true,
) {
  return useInfiniteQuery({
    queryKey: ['incidents', projectId, filter],
    queryFn: ({ pageParam }) => fetchIncidents(projectId, filter, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    enabled,
    refetchInterval: refreshMs,
  });
}

export function useOpenMonitorIds(projectId: string, enabled = true) {
  return useQuery({
    queryKey: ['incidents', projectId, 'open-monitors'],
    queryFn: async () => {
      const ids = new Set<string>();
      const seen = new Set<string>();
      let cursor: string | null = null;
      do {
        const page = await fetchIncidents(
          projectId,
          { status: 'open' },
          cursor,
          100,
        );
        for (const incident of page.items) ids.add(incident.monitorId);
        cursor = page.nextCursor;
        if (cursor && seen.has(cursor)) {
          throw new Error('API вернул повторяющийся курсор инцидентов.');
        }
        if (cursor) seen.add(cursor);
      } while (cursor);
      return ids;
    },
    enabled,
    refetchInterval: refreshMs,
  });
}

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

export function IncidentStateBadge({ state }: { state: IncidentState }) {
  return (
    <Badge variant={badgeVariants[state]}>{incidentStateLabels[state]}</Badge>
  );
}

export function IncidentDateTime({ value }: { value: string }) {
  return (
    <time dateTime={value}>
      {new Intl.DateTimeFormat('ru-RU', {
        dateStyle: 'short',
        timeStyle: 'medium',
      }).format(new Date(value))}
    </time>
  );
}

export function IncidentDuration({ incident }: { incident: Incident }) {
  const now = useNow(!incident.resolvedAt);
  return <>{formatIncidentDuration(incidentDurationMs(incident, now))}</>;
}

export function IncidentList({ incidents }: { incidents: Incident[] }) {
  return (
    <>
      <div className="flex flex-col gap-3 md:hidden">
        {incidents.map((incident) => (
          <Card key={incident.id} className="@container min-w-0">
            <CardHeader>
              <CardTitle className="break-all">
                <Link
                  className="inline-flex min-h-11 items-center underline"
                  href={incidentPath(incident.id, incident.projectId)}
                >
                  {incident.monitorName}
                </Link>
              </CardTitle>
              <CardDescription>{reasonLabel(incident.reason)}</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-3 @sm:grid-cols-2">
              <div>
                <IncidentStateBadge state={incidentState(incident)} />
              </div>
              <div>
                Начало: <IncidentDateTime value={incident.startedAt} />
              </div>
              <div>
                Длительность: <IncidentDuration incident={incident} />
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
      <div className="hidden min-w-0 md:block">
        <Table className="table-fixed">
          <TableHeader>
            <TableRow>
              <TableHead className="w-[24%]">Монитор</TableHead>
              <TableHead className="w-[28%]">Причина</TableHead>
              <TableHead className="w-[18%]">Начало</TableHead>
              <TableHead className="w-[16%]">Длительность</TableHead>
              <TableHead>Состояние</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {incidents.map((incident) => (
              <TableRow key={incident.id}>
                <TableCell className="whitespace-normal">
                  <Link
                    className="inline-flex min-h-11 items-center break-all font-medium underline"
                    href={incidentPath(incident.id, incident.projectId)}
                  >
                    {incident.monitorName}
                  </Link>
                </TableCell>
                <TableCell className="whitespace-normal">
                  {reasonLabel(incident.reason)}
                </TableCell>
                <TableCell className="whitespace-normal">
                  <IncidentDateTime value={incident.startedAt} />
                </TableCell>
                <TableCell className="whitespace-normal">
                  <IncidentDuration incident={incident} />
                </TableCell>
                <TableCell className="whitespace-normal">
                  <IncidentStateBadge state={incidentState(incident)} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

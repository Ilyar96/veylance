'use client';

import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  CreateProjectRequestSchema,
  ProjectSchema,
  type SslCertificateSummary,
} from '@veylance/contracts';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useOpenMonitorIds } from '@/entities/incidents';
import { fetchProjects } from '@/entities/projects';
import { apiClient } from '@/shared/api/client';
import { useProjectRealtime } from '@/shared/realtime';
import { Button, EmptyState, ErrorState, Skeleton } from '@/shared/ui';
import { Badge } from '@/shared/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/shared/ui/card';
import { Field, FieldError, FieldGroup, FieldLabel } from '@/shared/ui/field';
import { Input } from '@/shared/ui/input';
import { NativeSelect, NativeSelectOption } from '@/shared/ui/native-select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/shared/ui/table';
import { fetchCertificates, fetchMonitors, fetchStatuses } from './api';
import { CertificateBadge, currentCertificate } from './certificate';
import {
  combineMonitors,
  formatDuration,
  monitorPath,
  statusLabels,
  type DisplayStatus,
} from './model';
import { MonitorDelete } from './monitor-delete';
import { MonitorFormDialog } from './monitor-form';

function Status({ status }: { status: DisplayStatus }) {
  return <Badge variant={status}>{statusLabels[status]}</Badge>;
}

function ProjectForm({ onCreated }: { onCreated: (id: string) => void }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [validationError, setValidationError] = useState('');
  const create = useMutation({
    mutationFn: async (projectName: string) => {
      const response = await apiClient.request('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: projectName }),
      });
      return ProjectSchema.parse(await response.json());
    },
    onSuccess: async (project) => {
      await queryClient.invalidateQueries({ queryKey: ['projects'] });
      setName('');
      onCreated(project.id);
    },
  });

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const parsed = CreateProjectRequestSchema.safeParse({ name });
        if (!parsed.success) {
          setValidationError('Введите название от 1 до 200 символов.');
          return;
        }
        setValidationError('');
        create.mutate(parsed.data.name);
      }}
    >
      <FieldGroup>
        <Field data-invalid={!!validationError}>
          <FieldLabel htmlFor="project-name">
            Название нового проекта
          </FieldLabel>
          <Input
            id="project-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={200}
            className="min-h-11"
            aria-invalid={!!validationError}
            aria-describedby={validationError ? 'project-error' : undefined}
          />
          {validationError && (
            <FieldError id="project-error">{validationError}</FieldError>
          )}
        </Field>
        {create.isError && (
          <FieldError>
            Не удалось создать проект. Проверьте соединение и попробуйте снова.
          </FieldError>
        )}
        <Button
          type="submit"
          className="min-h-11 self-start px-4"
          disabled={create.isPending}
        >
          {create.isPending ? 'Создание…' : 'Создать проект'}
        </Button>
      </FieldGroup>
    </form>
  );
}

type MonitorRow = ReturnType<typeof combineMonitors>[number];

function CheckedAt({ row }: { row: MonitorRow }) {
  return row.latest ? (
    <time dateTime={row.latest.checkedAt}>
      {new Intl.DateTimeFormat('ru-RU', {
        dateStyle: 'short',
        timeStyle: 'short',
      }).format(new Date(row.latest.checkedAt))}
    </time>
  ) : (
    '—'
  );
}

function IncidentMark({ show }: { show: boolean }) {
  return show ? (
    <Badge variant="down" className="mt-1">
      Открытый инцидент
    </Badge>
  ) : null;
}

function MonitorList({
  rows,
  openIncidents,
  certificates,
}: {
  rows: MonitorRow[];
  openIncidents: ReadonlySet<string>;
  certificates: SslCertificateSummary[];
}) {
  return (
    <>
      <div className="flex flex-col gap-3 md:hidden">
        {rows.map((row) => (
          <Card key={row.monitor.id} className="@container min-w-0">
            <CardHeader>
              <CardTitle className="break-all">
                <Link
                  className="inline-flex min-h-11 items-center underline"
                  href={monitorPath(row.monitor.projectId, row.monitor.id)}
                >
                  {row.monitor.name}
                </Link>
              </CardTitle>
              <CardDescription className="break-all">
                {row.monitor.url}
              </CardDescription>
              <IncidentMark show={openIncidents.has(row.monitor.id)} />
              <CertificateBadge
                certificate={currentCertificate(row.monitor, certificates)}
              />
            </CardHeader>
            <CardContent>
              <div className="grid gap-3 @sm:grid-cols-2">
                <div>
                  <Status status={row.status} />
                </div>
                <div>
                  Проверка: <CheckedAt row={row} />
                </div>
                <div>
                  Длительность: {formatDuration(row.latest?.duration ?? null)}
                </div>
                <div>Интервал: {row.monitor.intervalSeconds} сек.</div>
                <div className="flex flex-wrap gap-2">
                  <MonitorFormDialog
                    projectId={row.monitor.projectId}
                    monitor={row.monitor}
                  />
                  <MonitorDelete monitor={row.monitor} />
                </div>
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
              <TableHead className="w-[14%]">Статус</TableHead>
              <TableHead className="w-[16%]">Проверка</TableHead>
              <TableHead className="w-[13%]">Длительность</TableHead>
              <TableHead className="w-[10%]">Интервал</TableHead>
              <TableHead className="w-[23%]">Действия</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.monitor.id}>
                <TableCell className="whitespace-normal">
                  <div className="break-all font-medium">
                    <Link
                      className="inline-flex min-h-11 items-center underline"
                      href={monitorPath(row.monitor.projectId, row.monitor.id)}
                    >
                      {row.monitor.name}
                    </Link>
                  </div>
                  <div className="break-all text-subtle">{row.monitor.url}</div>
                  <IncidentMark show={openIncidents.has(row.monitor.id)} />
                  <CertificateBadge
                    certificate={currentCertificate(row.monitor, certificates)}
                  />
                </TableCell>
                <TableCell className="whitespace-normal">
                  <Status status={row.status} />
                </TableCell>
                <TableCell className="whitespace-normal">
                  <CheckedAt row={row} />
                </TableCell>
                <TableCell className="whitespace-normal">
                  {formatDuration(row.latest?.duration ?? null)}
                </TableCell>
                <TableCell className="whitespace-normal">
                  {row.monitor.intervalSeconds} сек.
                </TableCell>
                <TableCell className="whitespace-normal">
                  <div className="flex flex-wrap gap-2">
                    <MonitorFormDialog
                      projectId={row.monitor.projectId}
                      monitor={row.monitor}
                    />
                    <MonitorDelete monitor={row.monitor} />
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

function ProjectMonitors({ projectId }: { projectId: string }) {
  const [filter, setFilter] = useState<DisplayStatus | 'all'>('all');
  const polling = useProjectRealtime(projectId);
  const monitors = useInfiniteQuery({
    queryKey: ['monitors', projectId],
    queryFn: ({ pageParam }) => fetchMonitors(projectId, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
  });
  const statuses = useQuery({
    queryKey: ['monitor-statuses', projectId],
    queryFn: () => fetchStatuses(projectId),
    refetchInterval: polling ? 30_000 : false,
  });
  const openIncidents = useOpenMonitorIds(projectId);
  const certificates = useQuery({
    queryKey: ['ssl-certificates', projectId],
    queryFn: () => fetchCertificates(projectId),
    refetchInterval: 30_000,
  });
  const rows = combineMonitors(
    monitors.data?.pages.flatMap((page) => page.items) ?? [],
    statuses.data ?? [],
  );
  const filtered = rows.filter(
    (row) => filter === 'all' || row.status === filter,
  );

  return (
    <section className="flex min-w-0 flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <Field className="w-full sm:w-64">
          <FieldLabel htmlFor="status-filter">Статус</FieldLabel>
          <NativeSelect
            id="status-filter"
            value={filter}
            onChange={(event) =>
              setFilter(event.target.value as DisplayStatus | 'all')
            }
            className="w-full [&_select]:min-h-11"
          >
            <NativeSelectOption value="all">Все статусы</NativeSelectOption>
            {Object.entries(statusLabels).map(([value, label]) => (
              <NativeSelectOption key={value} value={value}>
                {label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
        <MonitorFormDialog projectId={projectId} />
      </div>
      {(monitors.isPending || statuses.isPending) && (
        <div
          aria-label="Загрузка мониторов и статусов"
          role="status"
          className="flex flex-col gap-3"
        >
          {[0, 1, 2].map((item) => (
            <div
              key={item}
              className="@container rounded-xl border border-line p-4"
            >
              <div className="grid gap-3 @sm:grid-cols-4">
                <Skeleton
                  label="Название и адрес"
                  className="h-12 @sm:col-span-1"
                />
                <Skeleton label="Статус" className="h-6" />
                <Skeleton label="Время проверки" className="h-6" />
                <Skeleton label="Интервал" className="h-6" />
              </div>
            </div>
          ))}
        </div>
      )}
      {monitors.isError && !monitors.isFetchNextPageError && (
        <ErrorState onRetry={() => void monitors.refetch()} />
      )}
      {statuses.isError && (
        <ErrorState onRetry={() => void statuses.refetch()} />
      )}
      {openIncidents.isError && (
        <ErrorState onRetry={() => void openIncidents.refetch()} />
      )}
      {certificates.isError && (
        <ErrorState onRetry={() => void certificates.refetch()} />
      )}
      {certificates.isPending && <Skeleton label="Загрузка сертификатов" />}
      {openIncidents.isPending && (
        <Skeleton label="Загрузка открытых инцидентов" />
      )}
      {monitors.data && statuses.isSuccess && openIncidents.data && (
        <>
          {filtered.length ? (
            <MonitorList
              rows={filtered}
              openIncidents={openIncidents.data}
              certificates={certificates.data ?? []}
            />
          ) : (
            <EmptyState
              title={
                rows.length
                  ? 'Нет мониторов с таким статусом'
                  : 'Мониторов пока нет'
              }
              description={
                rows.length
                  ? 'Выберите другой статус или загрузите остальные мониторы.'
                  : 'Добавьте монитор для проверки доступности.'
              }
            />
          )}
          {monitors.isFetchingNextPage && (
            <Skeleton label="Загрузка следующих мониторов" />
          )}
          {monitors.hasNextPage && (
            <Button
              type="button"
              variant="outline"
              className="min-h-11 self-start px-4"
              disabled={monitors.isFetching}
              onClick={() => void monitors.fetchNextPage()}
            >
              {monitors.isFetchingNextPage ? 'Загрузка…' : 'Загрузить ещё'}
            </Button>
          )}
        </>
      )}
      {monitors.isFetchNextPageError && (
        <ErrorState onRetry={() => void monitors.fetchNextPage()} />
      )}
    </section>
  );
}

export function MonitorsPage() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const selected = params.get('project') || null;
  const projects = useQuery({ queryKey: ['projects'], queryFn: fetchProjects });
  const projectId = selected ?? projects.data?.[0]?.id;

  function selectProject(id: string) {
    const next = new URLSearchParams(params.toString());
    next.set('project', id);
    router.replace(`${pathname}?${next}`);
  }

  useEffect(() => {
    if (!selected && projectId) {
      const next = new URLSearchParams(params.toString());
      next.set('project', projectId);
      router.replace(`${pathname}?${next}`);
    }
  }, [selected, projectId, params, pathname, router]);

  return (
    <div className="flex min-w-0 flex-col gap-8">
      <h1 className="text-3xl font-bold">Мониторы</h1>
      {projects.isPending && (
        <Skeleton
          label="Загрузка проектов"
          className="h-11 w-full sm:max-w-sm"
        />
      )}
      {projects.isError && (
        <ErrorState onRetry={() => void projects.refetch()} />
      )}
      {projects.isSuccess && (
        <>
          {projects.data.length > 0 ? (
            <Field className="w-full sm:max-w-sm">
              <FieldLabel htmlFor="project">Проект</FieldLabel>
              <NativeSelect
                id="project"
                value={projectId ?? ''}
                onChange={(event) => selectProject(event.target.value)}
                className="w-full [&_select]:min-h-11"
              >
                {projectId &&
                  !projects.data.some(
                    (project) => project.id === projectId,
                  ) && (
                    <NativeSelectOption value={projectId}>
                      Проект не найден
                    </NativeSelectOption>
                  )}
                {projects.data.map((project) => (
                  <NativeSelectOption key={project.id} value={project.id}>
                    {project.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          ) : (
            <EmptyState
              title="Проектов пока нет"
              description="Создайте первый проект, чтобы управлять мониторами."
            />
          )}
          <details
            className="rounded-xl border border-line p-4"
            open={projects.data.length === 0}
          >
            <summary className="flex min-h-11 cursor-pointer items-center font-medium">
              Новый проект
            </summary>
            <ProjectForm onCreated={selectProject} />
          </details>
          {projectId &&
          projects.data.some((project) => project.id === projectId) ? (
            <ProjectMonitors key={projectId} projectId={projectId} />
          ) : selected && projects.data.length > 0 ? (
            <EmptyState
              title="Проект не найден"
              description="Выберите доступный проект из списка."
            />
          ) : null}
        </>
      )}
    </div>
  );
}

'use client';

import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  IdSchema,
  MonitorSchema,
  type CheckHistoryItem,
  type Monitor,
} from '@veylance/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { apiClient, ApiError } from '@/shared/api/client';
import { useProjectRealtime } from '@/shared/realtime';
import { MonitorIncidents } from '@/widgets/monitor-incidents';
import { Button, EmptyState, ErrorState, Skeleton } from '@/shared/ui';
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
import {
  fetchCertificates,
  fetchChecks,
  fetchMonitor,
  fetchStatuses,
} from './api';
import { CertificateDetails, currentCertificate } from './certificate';
import { formatDuration, statusLabels } from './model';
import { MonitorDelete } from './monitor-delete';
import { MonitorFormDialog } from './monitor-form';
import { MonitorStatistics } from './statistics';

const reasons: Record<NonNullable<CheckHistoryItem['reason']>, string> = {
  timeout: 'Превышено время ожидания ответа.',
  dns: 'Не удалось определить адрес сервера.',
  tls: 'Не удалось установить защищённое соединение.',
  connection: 'Не удалось подключиться к серверу.',
  ssrf: 'Адрес заблокирован правилами безопасности.',
  redirect: 'Не удалось выполнить перенаправление.',
  status: 'Сервер вернул неожиданный HTTP-код.',
  keyword: 'В ответе не найдено ожидаемое ключевое слово.',
};

function DateTime({ value }: { value: string }) {
  return (
    <time dateTime={value}>
      {new Intl.DateTimeFormat('ru-RU', {
        dateStyle: 'short',
        timeStyle: 'medium',
      }).format(new Date(value))}
    </time>
  );
}

function Timing({ value }: { value: number | null }) {
  return formatDuration(value);
}

function CheckList({ checks }: { checks: CheckHistoryItem[] }) {
  return (
    <>
      <div className="flex flex-col gap-3 md:hidden">
        {checks.map((check, index) => (
          <Card key={`${check.checkedAt}-${index}`} className="@container">
            <CardHeader>
              <CardTitle>
                <DateTime value={check.checkedAt} />
              </CardTitle>
              <CardDescription>
                {check.isRecheck
                  ? 'Повторная проверка'
                  : 'Проверка по расписанию'}
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-3 @sm:grid-cols-2">
              <div>
                <Badge variant={check.status}>
                  {statusLabels[check.status]}
                </Badge>
              </div>
              <div>HTTP: {check.statusCode ?? '—'}</div>
              <div>
                Длительность: <Timing value={check.totalMs} />
              </div>
              {check.reason && <div>{reasons[check.reason]}</div>}
            </CardContent>
          </Card>
        ))}
      </div>
      <div className="hidden min-w-0 md:block">
        <Table className="table-fixed">
          <TableHeader>
            <TableRow>
              <TableHead>Время</TableHead>
              <TableHead>Статус</TableHead>
              <TableHead>HTTP</TableHead>
              <TableHead>Длительность</TableHead>
              <TableHead>Причина</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {checks.map((check, index) => (
              <TableRow key={`${check.checkedAt}-${index}`}>
                <TableCell className="whitespace-normal">
                  <DateTime value={check.checkedAt} />
                  {check.isRecheck && ' (повтор)'}
                </TableCell>
                <TableCell className="whitespace-normal">
                  <Badge variant={check.status}>
                    {statusLabels[check.status]}
                  </Badge>
                </TableCell>
                <TableCell>{check.statusCode ?? '—'}</TableCell>
                <TableCell>
                  <Timing value={check.totalMs} />
                </TableCell>
                <TableCell className="whitespace-normal">
                  {check.reason ? reasons[check.reason] : '—'}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

function NotFound({ projectId }: { projectId: string }) {
  return (
    <div className="flex flex-col gap-4">
      <EmptyState
        title="Монитор не найден"
        description="Монитор не существует или недоступен."
      />
      <Link
        className="min-h-11 self-start underline"
        href={`/?project=${encodeURIComponent(projectId)}`}
      >
        К списку мониторов
      </Link>
    </div>
  );
}

export function MonitorDetailsPage({
  projectId,
  monitorId,
}: {
  projectId: string;
  monitorId: string;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const validIds =
    IdSchema.safeParse(projectId).success &&
    IdSchema.safeParse(monitorId).success;
  const polling = useProjectRealtime(validIds ? projectId : undefined);
  const monitor = useQuery({
    queryKey: ['monitor', monitorId],
    queryFn: () => fetchMonitor(monitorId),
    enabled: validIds,
    refetchInterval: (query) =>
      polling && query.state.data?.enabled
        ? query.state.data.intervalSeconds * 1000
        : false,
  });
  const available =
    !!monitor.data &&
    monitor.data.projectId.toLowerCase() === projectId.toLowerCase();
  const interval =
    polling && available && monitor.data.enabled
      ? monitor.data.intervalSeconds * 1000
      : false;
  const statuses = useQuery({
    queryKey: ['monitor-statuses', projectId],
    queryFn: () => fetchStatuses(projectId),
    enabled: available,
    refetchInterval: interval,
  });
  const certificates = useQuery({
    queryKey: ['ssl-certificates', projectId],
    queryFn: () => fetchCertificates(projectId),
    enabled: available && monitor.data?.url.startsWith('https:'),
    refetchInterval: 30_000,
  });
  const history = useInfiniteQuery({
    queryKey: ['monitor-checks', monitorId],
    queryFn: ({ pageParam }) => fetchChecks(monitorId, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    enabled: available,
    refetchInterval: interval,
  });
  const toggle = useMutation({
    mutationFn: async (enabled: boolean) => {
      const response = await apiClient.request(
        `/api/monitors/${encodeURIComponent(monitorId)}/${enabled ? 'resume' : 'pause'}`,
        { method: 'POST' },
      );
      return MonitorSchema.parse(await response.json());
    },
    onMutate: async (enabled) => {
      await queryClient.cancelQueries({ queryKey: ['monitor', monitorId] });
      const previous = queryClient.getQueryData<Monitor>([
        'monitor',
        monitorId,
      ]);
      if (previous)
        queryClient.setQueryData(['monitor', monitorId], {
          ...previous,
          enabled,
        });
      return { previous };
    },
    onError: (_error, _enabled, context) => {
      if (context?.previous)
        queryClient.setQueryData(['monitor', monitorId], context.previous);
    },
    onSuccess: async (updated) => {
      queryClient.setQueryData(['monitor', monitorId], updated);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['monitors', projectId] }),
        queryClient.invalidateQueries({
          queryKey: ['monitor-statuses', projectId],
        }),
        queryClient.invalidateQueries({
          queryKey: ['monitor-checks', monitorId],
        }),
      ]);
    },
  });

  if (
    !validIds ||
    (monitor.error instanceof ApiError && monitor.error.status === 404) ||
    (history.error instanceof ApiError && history.error.status === 404) ||
    (statuses.error instanceof ApiError && statuses.error.status === 404) ||
    (monitor.data && !available)
  ) {
    return <NotFound projectId={projectId} />;
  }
  if (monitor.isPending) return <Skeleton label="Загрузка монитора" />;
  if (!monitor.data)
    return <ErrorState onRetry={() => void monitor.refetch()} />;

  const current = monitor.data;
  const status = statuses.data?.find((item) => item.monitorId === monitorId);
  const displayStatus = !current.enabled
    ? 'paused'
    : (status?.status ?? 'pending');
  const checks = history.data?.pages.flatMap((page) => page.items) ?? [];
  const latest = checks[0];

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <Link
        className="min-h-11 self-start underline"
        href={`/?project=${encodeURIComponent(projectId)}`}
      >
        К списку мониторов
      </Link>
      <header className="flex min-w-0 flex-col gap-3">
        <h1 className="break-all text-3xl font-bold">{current.name}</h1>
        <p className="break-all text-subtle">{current.url}</p>
        {!current.enabled && (
          <Badge variant="paused">{statusLabels.paused}</Badge>
        )}
        {statuses.isPending ? (
          <Skeleton label="Загрузка статуса" className="h-6 w-40" />
        ) : statuses.isError ? (
          <ErrorState onRetry={() => void statuses.refetch()} />
        ) : (
          <div className="flex flex-col items-start gap-2">
            {current.enabled && (
              <Badge variant={displayStatus}>
                {statusLabels[displayStatus]}
              </Badge>
            )}
            {current.enabled && status?.reason && (
              <p>{reasons[status.reason]}</p>
            )}
            <p>
              Последняя подтверждённая проверка:{' '}
              {status ? <DateTime value={status.checkedAt} /> : 'ещё не было'}
            </p>
          </div>
        )}
        {latest && (
          <p>
            Последняя проверка: <DateTime value={latest.checkedAt} />
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            className="min-h-11 px-4"
            disabled={toggle.isPending}
            onClick={() => toggle.mutate(!current.enabled)}
          >
            {current.enabled ? 'Приостановить' : 'Возобновить'}
          </Button>
          <MonitorFormDialog projectId={projectId} monitor={current} />
          <MonitorDelete
            monitor={current}
            onDeleted={() =>
              router.push(`/?project=${encodeURIComponent(projectId)}`)
            }
          />
        </div>
        {toggle.isError && (
          <p role="alert">
            Не удалось изменить состояние монитора. Попробуйте снова.
          </p>
        )}
        {monitor.isRefetchError && (
          <ErrorState onRetry={() => void monitor.refetch()} />
        )}
      </header>
      {new URL(current.url).protocol === 'https:' && (
        <section>
          {certificates.isPending ? (
            <Skeleton label="Загрузка сертификата" />
          ) : certificates.isError ? (
            <ErrorState onRetry={() => void certificates.refetch()} />
          ) : (
            <CertificateDetails
              certificate={currentCertificate(current, certificates.data ?? [])}
            />
          )}
        </section>
      )}
      {available && (
        <MonitorIncidents projectId={projectId} monitorId={monitorId} />
      )}
      {available && <MonitorStatistics monitorId={monitorId} />}
      <section className="flex min-w-0 flex-col gap-4">
        <h2 className="text-xl font-semibold">Последняя проверка</h2>
        {history.isPending ? (
          <Skeleton label="Загрузка проверок" />
        ) : !history.data && history.isError ? (
          <ErrorState onRetry={() => void history.refetch()} />
        ) : latest ? (
          <Card>
            <CardHeader>
              <CardTitle>
                <DateTime value={latest.checkedAt} />
              </CardTitle>
              <CardDescription>
                Тайминги последней записи, включая повторные проверки.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <div>
                DNS: <Timing value={latest.dnsMs} />
              </div>
              <div>
                TCP: <Timing value={latest.tcpMs} />
              </div>
              <div>
                TLS: <Timing value={latest.tlsMs} />
              </div>
              <div>
                TTFB: <Timing value={latest.ttfbMs} />
              </div>
              <div>
                Всего: <Timing value={latest.totalMs} />
              </div>
            </CardContent>
          </Card>
        ) : (
          <EmptyState
            title="Проверок ещё не было"
            description="Результаты появятся после первой проверки."
          />
        )}
      </section>
      {history.data && (
        <section className="flex min-w-0 flex-col gap-4">
          <h2 className="text-xl font-semibold">История проверок</h2>
          {checks.length > 0 && <CheckList checks={checks} />}
          {history.isFetchingNextPage && (
            <Skeleton label="Загрузка следующих проверок" />
          )}
          {history.hasNextPage && (
            <Button
              type="button"
              variant="outline"
              className="min-h-11 self-start px-4"
              disabled={history.isFetching}
              onClick={() => void history.fetchNextPage()}
            >
              {history.isFetchingNextPage ? 'Загрузка…' : 'Загрузить ещё'}
            </Button>
          )}
          {history.isError && (
            <ErrorState
              onRetry={() =>
                void (history.isFetchNextPageError
                  ? history.fetchNextPage()
                  : history.refetch())
              }
            />
          )}
        </section>
      )}
    </div>
  );
}

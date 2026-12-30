'use client';

import { useQuery } from '@tanstack/react-query';
import {
  MonitorStatsRangeSchema,
  type MonitorStats,
  type MonitorStatsQuery,
} from '@veylance/contracts';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts';
import { EmptyState, ErrorState, Skeleton } from '@/shared/ui';
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/ui/card';
import { ChartContainer, ChartTooltip } from '@/shared/ui/chart';
import { NativeSelect, NativeSelectOption } from '@/shared/ui/native-select';
import { fetchStats } from './api';
import { formatDuration } from './model';
import { groupUptime, simplifyPoints } from './statistics-model';

const dateFormatter = new Intl.DateTimeFormat('ru-RU', {
  dateStyle: 'short',
  timeStyle: 'short',
});
const percentFormatter = new Intl.NumberFormat('ru-RU', {
  maximumFractionDigits: 2,
});
const percent = (value: number | null) =>
  value === null ? 'Нет данных' : `${percentFormatter.format(value)}%`;

function UptimeBar({
  stats,
  count,
  className,
}: {
  stats: MonitorStats;
  count: number;
  className: string;
}) {
  const groups = groupUptime(stats, count);
  return (
    <div className={className}>
      <div
        className="flex h-8 gap-px"
        aria-hidden="true"
        data-testid={`uptime-${count}`}
      >
        {groups.map((group) => (
          <div
            key={group.from}
            className={
              group.uptime === null
                ? 'min-w-0 flex-1 bg-skeleton'
                : group.uptime >= 99
                  ? 'min-w-0 flex-1 bg-status-up-foreground'
                  : group.uptime > 0
                    ? 'min-w-0 flex-1 bg-status-warning-foreground'
                    : 'min-w-0 flex-1 bg-status-down-foreground'
            }
            title={`${dateFormatter.format(group.from)} — ${dateFormatter.format(group.to)}: ${percent(group.uptime)}`}
          />
        ))}
      </div>
      <details className="mt-2">
        <summary className="min-h-11 cursor-pointer">
          Доступность по периодам (текстом)
        </summary>
        <ol>
          {groups.map((group) => (
            <li key={group.from}>
              {dateFormatter.format(group.from)} —{' '}
              {dateFormatter.format(group.to)}: {percent(group.uptime)}
            </li>
          ))}
        </ol>
      </details>
    </div>
  );
}

export function MonitorStatistics({ monitorId }: { monitorId: string }) {
  const pathname = usePathname();
  const router = useRouter();
  const search = useSearchParams();
  const parsedRange = MonitorStatsRangeSchema.safeParse(search.get('range'));
  const range: MonitorStatsQuery['range'] = parsedRange.success
    ? parsedRange.data
    : '24h';
  const [mobile, setMobile] = useState(true);
  useEffect(() => {
    const media = window.matchMedia('(min-width: 768px)');
    const update = () => setMobile(!media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const stats = useQuery({
    queryKey: ['monitor-stats', monitorId, range],
    queryFn: () => fetchStats(monitorId, range),
    staleTime: 60_000,
  });
  const changeRange = (value: string) => {
    const next = new URLSearchParams(search.toString());
    next.set('range', value);
    router.replace(`${pathname}?${next}`, { scroll: false });
  };
  const data = stats.data;
  return (
    <section
      className="flex min-w-0 flex-col gap-4"
      aria-labelledby="statistics-title"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="statistics-title" className="text-xl font-semibold">
          Статистика
        </h2>
        <label className="flex items-center gap-2">
          Диапазон
          <NativeSelect
            className="min-h-11"
            value={range}
            onChange={(event) => changeRange(event.target.value)}
          >
            <NativeSelectOption value="24h">24 часа</NativeSelectOption>
            <NativeSelectOption value="7d">7 дней</NativeSelectOption>
            <NativeSelectOption value="30d">30 дней</NativeSelectOption>
          </NativeSelect>
        </label>
      </div>
      {stats.isPending ? (
        <div className="@container">
          <div className="grid gap-3 @sm:grid-cols-2 @xl:grid-cols-4">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} label="Загрузка показателя" className="h-24" />
            ))}
          </div>
          <Skeleton label="Загрузка графика" className="mt-4 h-64" />
        </div>
      ) : !data ? (
        <ErrorState onRetry={() => void stats.refetch()} />
      ) : data.summary.checks === 0 ? (
        <EmptyState
          title="Нет данных за выбранный период"
          description="Статистика появится после проверок."
        />
      ) : (
        <>
          {stats.isRefetchError && (
            <ErrorState onRetry={() => void stats.refetch()} />
          )}
          <div className="@container">
            <div className="grid gap-3 @sm:grid-cols-2 @xl:grid-cols-4">
              {[
                ['Доступность', percent(data.summary.uptimePercent)],
                ['Средняя задержка', formatDuration(data.summary.avgLatencyMs)],
                ['P95 задержки', formatDuration(data.summary.p95LatencyMs)],
                ['Проверок', data.summary.checks.toLocaleString('ru-RU')],
              ].map(([label, value]) => (
                <Card key={label}>
                  <CardHeader>
                    <CardTitle>{label}</CardTitle>
                  </CardHeader>
                  <CardContent>{value}</CardContent>
                </Card>
              ))}
            </div>
          </div>
          <Card>
            <CardHeader>
              <CardTitle>Задержка</CardTitle>
            </CardHeader>
            <CardContent className="min-w-0">
              <p className="text-sm text-subtle">
                Средняя длительность проверок по времени. Разрывы означают
                отсутствие данных.
              </p>
              <ChartContainer
                className="h-64 w-full"
                aria-label="График средней задержки"
              >
                <LineChart
                  accessibilityLayer
                  data={mobile ? simplifyPoints(data.points, 16) : data.points}
                >
                  <CartesianGrid vertical={false} />
                  <XAxis
                    dataKey="bucket"
                    tickFormatter={(value: string) =>
                      dateFormatter.format(new Date(value))
                    }
                    minTickGap={mobile ? 80 : 40}
                  />
                  <YAxis width={48} />
                  <ChartTooltip
                    trigger={mobile ? 'click' : 'hover'}
                    contentStyle={{
                      backgroundColor: 'var(--popover)',
                      color: 'var(--popover-foreground)',
                      borderColor: 'var(--border)',
                    }}
                    labelFormatter={(value: unknown) =>
                      typeof value === 'string'
                        ? dateFormatter.format(new Date(value))
                        : ''
                    }
                  />
                  <Line
                    type="linear"
                    dataKey="avgLatencyMs"
                    name="Средняя задержка, мс"
                    stroke="var(--foreground)"
                    dot={{ r: 2 }}
                    connectNulls={false}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ChartContainer>
              <details className="mt-2">
                <summary className="min-h-11 cursor-pointer">
                  Средняя задержка по часам (текстом)
                </summary>
                <ol>
                  {data.points.map((point) => (
                    <li key={point.bucket}>
                      {dateFormatter.format(new Date(point.bucket))}:{' '}
                      {formatDuration(point.avgLatencyMs)}
                    </li>
                  ))}
                </ol>
              </details>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Доступность по времени</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="mb-2 text-sm text-subtle">
                Доли рассчитаны по часовым данным; серый цвет означает
                отсутствие проверок.
              </p>
              <UptimeBar stats={data} count={30} className="md:hidden" />
              <UptimeBar stats={data} count={90} className="hidden md:block" />
            </CardContent>
          </Card>
        </>
      )}
    </section>
  );
}

// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchStats } from './api';
import { MonitorStatistics } from './statistics';

vi.mock('./api', () => ({ fetchStats: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => '/monitor',
  useSearchParams: () => new URLSearchParams('range=24h'),
}));
vi.mock('recharts', () => ({
  CartesianGrid: () => null,
  Line: () => null,
  LineChart: () => null,
  XAxis: () => null,
  YAxis: () => null,
  Tooltip: () => null,
  ResponsiveContainer: () => null,
}));

const monitorId = '22222222-2222-4222-8222-222222222222';
const values = {
  monitorId,
  range: '24h' as const,
  from: '2026-01-01T00:00:00.000Z',
  to: '2026-01-02T00:00:00.000Z',
  summary: { checks: 5, uptimePercent: 80, avgLatencyMs: 42, p95LatencyMs: 70 },
  points: [
    {
      bucket: '2026-01-01T00:00:00.000Z',
      checks: 5,
      uptimePercent: 80,
      avgLatencyMs: 42,
      p95LatencyMs: 70,
    },
  ],
};

function renderStatistics() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <MonitorStatistics monitorId={monitorId} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('monitor statistics', () => {
  it('renders summary from the selected monitor and range', async () => {
    vi.mocked(fetchStats).mockResolvedValue(values);
    renderStatistics();
    expect(await screen.findByText('80%')).toBeTruthy();
    expect(screen.getByText('42 мс')).toBeTruthy();
    expect(screen.getByText('70 мс')).toBeTruthy();
    expect(fetchStats).toHaveBeenCalledWith(monitorId, '24h');
  });

  it('shows empty data and retries a failed request', async () => {
    vi.mocked(fetchStats)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({
        ...values,
        summary: {
          checks: 0,
          uptimePercent: null,
          avgLatencyMs: null,
          p95LatencyMs: null,
        },
        points: [],
      });
    renderStatistics();
    fireEvent.click(await screen.findByRole('button', { name: 'Повторить' }));
    expect(
      await screen.findByText('Нет данных за выбранный период'),
    ).toBeTruthy();
  });
});

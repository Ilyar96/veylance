// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient, ApiError } from '@/shared/api/client';
import { MonitorDetailsPage } from './details';
import { MonitorsPage } from './index';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/monitors',
  useSearchParams: () =>
    new URLSearchParams('project=11111111-1111-4111-8111-111111111111'),
}));

const projectId = '11111111-1111-4111-8111-111111111111';
const monitorId = '22222222-2222-4222-8222-222222222222';
const date = '2026-01-01T00:00:00.000Z';
const monitor = {
  id: monitorId,
  projectId,
  name: 'Сайт',
  url: 'https://example.com',
  method: 'GET',
  intervalSeconds: 60,
  timeoutSeconds: 10,
  expectedStatusCodes: [200],
  headers: {},
  body: null,
  keyword: null,
  enabled: true,
  createdAt: date,
  updatedAt: date,
};
const check = {
  monitorId,
  checkedAt: date,
  status: 'down',
  reason: 'status',
  statusCode: 500,
  dnsMs: 1.018437999999915,
  tcpMs: 2,
  tlsMs: null,
  ttfbMs: 3,
  totalMs: 6.12345,
  error: 'status',
  isRecheck: false,
};

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <MonitorDetailsPage projectId={projectId} monitorId={monitorId} />
    </QueryClientProvider>,
  );
  return client;
}

function response(data: unknown) {
  return new Response(JSON.stringify(data));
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
  vi.restoreAllMocks();
});

describe('monitor pages', () => {
  it('shows confirmed failure, latest timings and loads history using its cursor', async () => {
    const request = vi
      .spyOn(apiClient, 'request')
      .mockImplementation((path) => {
        if (path.includes('ssl-certificates'))
          return Promise.resolve(response([]));
        if (path === `/api/monitors/${monitorId}`)
          return Promise.resolve(response(monitor));
        if (path.includes('monitor-statuses'))
          return Promise.resolve(
            response([
              {
                monitorId,
                status: 'down',
                reason: 'status',
                checkedAt: date,
                duration: 6,
              },
            ]),
          );
        if (path.includes('/incidents'))
          return Promise.resolve(response({ items: [], nextCursor: null }));
        if (path.includes('cursor=next'))
          return Promise.resolve(
            response({
              items: [
                {
                  ...check,
                  checkedAt: '2025-12-31T23:59:00.000Z',
                  status: 'up',
                  reason: null,
                },
              ],
              nextCursor: null,
            }),
          );
        return Promise.resolve(
          response({ items: [check], nextCursor: 'next' }),
        );
      });
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Сайт' })).toBeTruthy();
    expect(
      (await screen.findAllByText('Сервер вернул неожиданный HTTP-код.'))
        .length,
    ).toBeGreaterThan(0);
    expect(await screen.findByText('DNS: 1,02 мс')).toBeTruthy();
    expect(screen.getByText('TTFB: 3 мс')).toBeTruthy();
    expect(screen.getByText('Всего: 6,12 мс')).toBeTruthy();
    expect(screen.getByRole('cell', { name: '6,12 мс' })).toBeTruthy();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Загрузить ещё' }),
    );
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        expect.stringContaining('cursor=next'),
      ),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Загрузить ещё' }),
      ).toBeNull(),
    );
  });

  describe('monitor list durations', () => {
    it('shows an incident loading error and retries instead of hiding it', async () => {
      let failed = true;
      vi.spyOn(apiClient, 'request').mockImplementation((path) => {
        if (path.includes('ssl-certificates'))
          return Promise.resolve(response([]));
        if (path.startsWith('/api/projects?'))
          return Promise.resolve(
            response({
              items: [
                {
                  id: projectId,
                  name: 'Проект',
                  createdAt: date,
                  updatedAt: date,
                },
              ],
              nextCursor: null,
            }),
          );
        if (path.includes('/incidents')) {
          if (failed) return Promise.reject(new Error('offline'));
          return Promise.resolve(response({ items: [], nextCursor: null }));
        }
        if (path.includes('monitor-statuses'))
          return Promise.resolve(response([]));
        return Promise.resolve(
          response({ items: [monitor], nextCursor: null }),
        );
      });
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      render(
        <QueryClientProvider client={client}>
          <MonitorsPage />
        </QueryClientProvider>,
      );
      expect(await screen.findByRole('alert')).toBeTruthy();
      expect(screen.queryByText(monitor.name)).toBeNull();
      failed = false;
      fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
      expect((await screen.findAllByText(monitor.name)).length).toBeGreaterThan(
        0,
      );
    });
    it('rounds the duration in both the card and the table', async () => {
      vi.spyOn(apiClient, 'request').mockImplementation((path) => {
        if (path.includes('ssl-certificates'))
          return Promise.resolve(response([]));
        if (path.startsWith('/api/projects?'))
          return Promise.resolve(
            response({
              items: [
                {
                  id: projectId,
                  name: 'Проект',
                  createdAt: date,
                  updatedAt: date,
                },
              ],
              nextCursor: null,
            }),
          );
        if (path.includes('monitor-statuses'))
          return Promise.resolve(
            response([
              {
                monitorId,
                status: 'up',
                reason: null,
                checkedAt: date,
                duration: 1.018437999999915,
              },
            ]),
          );
        if (path.includes('/incidents'))
          return Promise.resolve(response({ items: [], nextCursor: null }));
        return Promise.resolve(
          response({ items: [monitor], nextCursor: null }),
        );
      });
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      render(
        <QueryClientProvider client={client}>
          <MonitorsPage />
        </QueryClientProvider>,
      );
      expect(await screen.findByText('Длительность: 1,02 мс')).toBeTruthy();
      expect(screen.getByRole('cell', { name: '1,02 мс' })).toBeTruthy();
    });
  });

  it('optimistically pauses and rolls back when the request fails', async () => {
    let rejectPause: (reason: Error) => void = () => {};
    vi.spyOn(apiClient, 'request').mockImplementation(async (path) => {
      if (path.includes('ssl-certificates')) return response([]);
      if (path.endsWith('/pause'))
        return new Promise((_resolve, reject) => {
          rejectPause = reject;
        });
      if (path === `/api/monitors/${monitorId}`) return response(monitor);
      if (path.includes('monitor-statuses')) return response([]);
      return response({ items: [], nextCursor: null });
    });
    renderPage();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Приостановить' }),
    );
    expect(
      await screen.findByRole('button', { name: 'Возобновить' }),
    ).toBeTruthy();
    expect(await screen.findByText('На паузе')).toBeTruthy();
    rejectPause(new Error('offline'));
    expect(
      await screen.findByRole('button', { name: 'Приостановить' }),
    ).toBeTruthy();
    expect(
      screen.getByText(/Не удалось изменить состояние монитора/),
    ).toBeTruthy();
  });

  it('shows unavailable monitors as not found', async () => {
    vi.spyOn(apiClient, 'request').mockRejectedValue(
      new ApiError(404, undefined, null),
    );
    renderPage();
    expect(
      await screen.findByRole('heading', { name: 'Монитор не найден' }),
    ).toBeTruthy();
  });

  it('does not load history for a monitor from another project', async () => {
    const request = vi.spyOn(apiClient, 'request').mockResolvedValue(
      response({
        ...monitor,
        projectId: '33333333-3333-4333-8333-333333333333',
      }),
    );
    renderPage();
    expect(
      await screen.findByRole('heading', { name: 'Монитор не найден' }),
    ).toBeTruthy();
    expect(request).toHaveBeenCalledTimes(1);
  });
});

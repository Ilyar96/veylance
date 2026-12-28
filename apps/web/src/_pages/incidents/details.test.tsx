// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient, ApiError } from '@/shared/api/client';
import { useOpenMonitorIds } from '@/entities/incidents';
import { IncidentDetailsPage } from './details';
import { IncidentsPage } from './index';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/incidents',
  useSearchParams: () =>
    new URLSearchParams('project=33333333-3333-4333-8333-333333333333'),
}));

const incidentId = '11111111-1111-4111-8111-111111111111';
const projectId = '33333333-3333-4333-8333-333333333333';
const date = '2026-01-01T00:00:00.000Z';
const incident = {
  id: incidentId,
  monitorId: '22222222-2222-4222-8222-222222222222',
  projectId,
  monitorName: 'Сайт',
  monitorUrl: 'https://example.com',
  reason: 'status',
  startedAt: date,
  resolvedAt: null,
  acknowledgedAt: null,
  acknowledgedBy: null,
};
const opened = {
  id: '44444444-4444-4444-8444-444444444444',
  incidentId,
  type: 'incident.opened',
  createdAt: date,
  authorId: null,
};

function response(data: unknown) {
  return new Response(JSON.stringify(data));
}

function renderWithClient(element: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(<QueryClientProvider client={client}>{element}</QueryClientProvider>);
  return client;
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

describe('incident pages', () => {
  it('loads every page of open incidents and rejects repeated cursors', async () => {
    const request = vi.spyOn(apiClient, 'request').mockImplementation((path) =>
      Promise.resolve(
        response({
          items: [
            path.includes('cursor=')
              ? {
                  ...incident,
                  monitorId: '66666666-6666-4666-8666-666666666666',
                }
              : incident,
          ],
          nextCursor: path.includes('cursor=') ? null : 'next',
        }),
      ),
    );
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const { result, unmount } = renderHook(() => useOpenMonitorIds(projectId), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.size).toBe(2);
    expect(request).toHaveBeenCalledTimes(2);
    unmount();
    request.mockImplementation(() =>
      Promise.resolve(response({ items: [], nextCursor: 'same' })),
    );
    const secondClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const repeated = renderHook(() => useOpenMonitorIds(projectId), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={secondClient}>
          {children}
        </QueryClientProvider>
      ),
    });
    await waitFor(() => expect(repeated.result.current.isError).toBe(true));
    expect(repeated.result.current.error?.message).toContain(
      'повторяющийся курсор',
    );
  });
  it('preserves a newer resolution and timeline when acknowledgement fails', async () => {
    let rejectAck: (reason: Error) => void = () => {};
    let offline = false;
    vi.spyOn(apiClient, 'request').mockImplementation(async (path) => {
      if (path.endsWith('/acknowledge')) {
        return new Promise((_resolve, reject) => {
          rejectAck = reject;
        });
      }
      if (offline) throw new Error('offline');
      if (path.endsWith('/events')) return response([opened]);
      return response(incident);
    });
    const client = renderWithClient(
      <IncidentDetailsPage incidentId={incidentId} />,
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Подтвердить инцидент' }),
    );
    await screen.findByText('Инцидент подтверждён');
    const resolved = {
      ...opened,
      id: '55555555-5555-4555-8555-555555555555',
      type: 'incident.resolved',
      createdAt: '2026-01-02T00:00:00.000Z',
    };
    offline = true;
    act(() => {
      client.setQueryData(
        ['incident', incidentId],
        (current: typeof incident) => ({
          ...current,
          resolvedAt: resolved.createdAt,
        }),
      );
      client.setQueryData(['incident-events', incidentId], [opened, resolved]);
    });
    rejectAck(new Error('offline'));
    await screen.findByText(/Не удалось подтвердить инцидент/);
    await waitFor(() =>
      expect(client.getQueryData(['incident', incidentId])).toMatchObject({
        resolvedAt: resolved.createdAt,
        acknowledgedAt: null,
        acknowledgedBy: null,
      }),
    );
    expect(client.getQueryData(['incident-events', incidentId])).toEqual([
      opened,
      resolved,
    ]);
  });
  it('optimistically acknowledges and rolls back when the request fails', async () => {
    let rejectAck: (reason: Error) => void = () => {};
    vi.spyOn(apiClient, 'request').mockImplementation(async (path) => {
      if (path.endsWith('/acknowledge'))
        return new Promise((_resolve, reject) => {
          rejectAck = reject;
        });
      if (path.endsWith('/events')) return response([opened]);
      return response(incident);
    });
    renderWithClient(<IncidentDetailsPage incidentId={incidentId} />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Подтвердить инцидент' }),
    );
    await waitFor(() =>
      expect(screen.getByText('Инцидент подтверждён')).toBeTruthy(),
    );
    expect(
      screen.queryByRole('button', { name: 'Подтвердить инцидент' }),
    ).toBeNull();
    rejectAck(new Error('offline'));
    expect(
      await screen.findByRole('button', { name: 'Подтвердить инцидент' }),
    ).toBeTruthy();
    expect(screen.queryByText('Инцидент подтверждён')).toBeNull();
    expect(screen.getByText(/Не удалось подтвердить инцидент/)).toBeTruthy();
  });

  it('shows missing incidents as not found', async () => {
    vi.spyOn(apiClient, 'request').mockRejectedValue(
      new ApiError(404, undefined, null),
    );
    renderWithClient(<IncidentDetailsPage incidentId={incidentId} />);
    expect(
      await screen.findByRole('heading', { name: 'Инцидент не найден' }),
    ).toBeTruthy();
  });

  it('lists incidents, filters by state and shows the empty state', async () => {
    const request = vi
      .spyOn(apiClient, 'request')
      .mockImplementation((path) => {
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
        return Promise.resolve(
          response({
            items: path.includes('status=closed') ? [] : [incident],
            nextCursor: null,
          }),
        );
      });
    renderWithClient(<IncidentsPage />);
    expect((await screen.findAllByText('Открыт')).length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText('Состояние'), {
      target: { value: 'closed' },
    });
    expect(
      await screen.findByText('Нет инцидентов с таким состоянием'),
    ).toBeTruthy();
    expect(request).toHaveBeenCalledWith(
      expect.stringContaining('status=closed'),
    );
  });
});

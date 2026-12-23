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

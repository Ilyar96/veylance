// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiClient, ApiError } from '@/shared/api/client';
import { MonitorForm, MonitorFormDialog } from './monitor-form';

const projectId = '11111111-1111-4111-8111-111111111111';
const monitorId = '22222222-2222-4222-8222-222222222222';
const date = '2026-01-01T00:00:00.000Z';

function renderForm(onSaved = vi.fn()) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <MonitorForm projectId={projectId} onSaved={onSaved} onCancel={vi.fn()} />
    </QueryClientProvider>,
  );
  return { onSaved, queryClient };
}

function fillRequired(url = 'https://example.com') {
  fireEvent.change(screen.getByLabelText('Название'), {
    target: { value: 'Сайт' },
  });
  fireEvent.change(screen.getByLabelText('Адрес'), { target: { value: url } });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('monitor form interactions', () => {
  it('prevents closing the dialog during a pending save', async () => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: () => ({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    });
    let rejectRequest: (reason: Error) => void = () => {};
    vi.spyOn(apiClient, 'request').mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectRequest = reject;
        }),
    );
    const client = new QueryClient();
    render(
      <QueryClientProvider client={client}>
        <MonitorFormDialog projectId={projectId} />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Добавить монитор' }));
    await screen.findByLabelText('Название');
    fillRequired();
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Отмена' }).hasAttribute('disabled'),
      ).toBe(true),
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByLabelText('Название')).toBeTruthy();
    rejectRequest(new Error('offline'));
    expect(await screen.findByText('offline')).toBeTruthy();
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Отмена' }).hasAttribute('disabled'),
      ).toBe(false),
    );
  });
  it('shows contract validation errors before sending a request', async () => {
    const request = vi.spyOn(apiClient, 'request');
    renderForm();
    fillRequired('ftp://example.com');
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));

    const error = await screen.findByText(
      'Must be an HTTP(S) URL without credentials',
    );
    expect(
      screen.getByLabelText('Адрес').getAttribute('aria-describedby'),
    ).toContain(error.id);
    expect(screen.getByLabelText('Адрес').getAttribute('aria-invalid')).toBe(
      'true',
    );
    expect(request).not.toHaveBeenCalled();
  });

  it('displays field errors and monitor limit returned by the API', async () => {
    const request = vi
      .spyOn(apiClient, 'request')
      .mockRejectedValueOnce(
        new ApiError(
          400,
          {
            code: 'VALIDATION_FAILED',
            message: 'Validation failed',
            correlationId: 'test',
            details: [{ path: 'headers.Accept', message: 'Invalid header' }],
          },
          null,
        ),
      )
      .mockRejectedValueOnce(
        new ApiError(
          409,
          {
            code: 'MONITOR_LIMIT_EXCEEDED',
            message: 'Monitor limit exceeded',
            correlationId: 'test',
          },
          null,
        ),
      );
    renderForm();
    fillRequired();
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    expect(await screen.findByText('Invalid header')).toBeTruthy();
    expect(
      screen.getByLabelText('Заголовки').getAttribute('aria-invalid'),
    ).toBe('true');
    expect(
      screen.getByText('Расширенные настройки').closest('details')?.open,
    ).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    expect(await screen.findByText(/Достигнут лимит мониторов/)).toBeTruthy();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('sends valid data and invalidates the monitor queries', async () => {
    const data = {
      name: 'Сайт',
      url: 'https://example.com',
      method: 'GET',
      intervalSeconds: 60,
      timeoutSeconds: 10,
      expectedStatusCodes: [200],
      headers: {},
      body: null,
      keyword: null,
    };
    const request = vi.spyOn(apiClient, 'request').mockResolvedValue(
      new Response(
        JSON.stringify({
          ...data,
          id: monitorId,
          projectId,
          enabled: true,
          createdAt: date,
          updatedAt: date,
        }),
      ),
    );
    const { onSaved, queryClient } = renderForm();
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    fillRequired();
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(request).toHaveBeenCalledWith(
      `/api/projects/${projectId}/monitors`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      },
    );
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ['monitors', projectId],
    });
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ['monitor', monitorId],
    });
  });
});

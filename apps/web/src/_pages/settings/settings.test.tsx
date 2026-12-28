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
import { apiClient } from '@/shared/api/client';
import { ProjectChannels } from './channels';
import { EmailForm, EmailFormDialog } from './email-form';

const projectId = '11111111-1111-4111-8111-111111111111';
const channelId = '22222222-2222-4222-8222-222222222222';
const linkId = '33333333-3333-4333-8333-333333333333';
const channel = {
  id: channelId,
  projectId,
  type: 'email',
  settings: { email: 'test@example.com' },
  enabled: false,
  disabledReason: 'SMTP_RECIPIENT_REJECTED',
  verifiedAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
};
const json = (value: unknown) => new Response(JSON.stringify(value));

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

describe('notification settings', () => {
  it('keeps the email dialog open while the request is pending', async () => {
    let resolveRequest: (response: Response) => void = () => {};
    vi.spyOn(apiClient, 'request').mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRequest = resolve;
        }),
    );
    renderWithClient(<EmailFormDialog projectId={projectId} />);
    fireEvent.click(screen.getByRole('button', { name: 'Добавить email' }));
    fireEvent.change(await screen.findByLabelText('Email'), {
      target: { value: 'test@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Добавить' }));
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Отмена' }).hasAttribute('disabled'),
      ).toBe(true),
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByLabelText('Email')).toBeTruthy();
    resolveRequest(json(channel));
    await waitFor(() => expect(screen.queryByLabelText('Email')).toBeNull());
  });
  it('validates email against the contract and creates a valid channel', async () => {
    const request = vi
      .spyOn(apiClient, 'request')
      .mockResolvedValue(json(channel));
    const close = vi.fn();
    renderWithClient(<EmailForm projectId={projectId} close={close} />);
    fireEvent.change(screen.getByLabelText('Email'), {
      target: { value: 'bad' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Добавить' }));
    expect(await screen.findByText(/Введите корректный email/)).toBeTruthy();
    expect(request).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Email'), {
      target: { value: 'test@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Добавить' }));
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(request).toHaveBeenCalledWith(
      `/api/projects/${projectId}/channels`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'test@example.com' }),
      },
    );
  });

  it('shows system disable reason, disables repeated tests and re-enables the channel', async () => {
    let resolveTest: (response: Response) => void = () => {};
    const request = vi
      .spyOn(apiClient, 'request')
      .mockImplementation((path, init) => {
        if (path.endsWith('/availability'))
          return Promise.resolve(json({ available: false }));
        if (path.endsWith('/test'))
          return new Promise((resolve) => {
            resolveTest = resolve;
          });
        if (init?.method === 'PATCH')
          return Promise.resolve(
            json({ ...channel, enabled: true, disabledReason: null }),
          );
        return Promise.resolve(json([channel]));
      });
    renderWithClient(<ProjectChannels projectId={projectId} />);
    expect(
      (await screen.findAllByText(/Почтовый сервер отклонил получателя/))
        .length,
    ).toBeGreaterThan(0);
    expect(
      screen.getByText('Telegram недоступен: бот не настроен на сервере.'),
    ).toBeTruthy();
    const testButton = screen.getAllByRole('button', {
      name: 'Тестовая отправка',
    })[0];
    if (!testButton) throw new Error('Test button is missing');
    fireEvent.click(testButton);
    await waitFor(() => expect(testButton.hasAttribute('disabled')).toBe(true));
    fireEvent.click(testButton);
    expect(
      request.mock.calls.filter(([path]) => path.endsWith('/test')),
    ).toHaveLength(1);
    resolveTest(new Response(null, { status: 202 }));
    const enableButton = screen.getAllByRole('button', { name: 'Включить' })[0];
    if (!enableButton) throw new Error('Enable button is missing');
    fireEvent.click(enableButton);
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        `/api/channels/${channelId}`,
        expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({ enabled: true }),
        }),
      ),
    );
  });

  it('refreshes channels when Telegram linking completes', async () => {
    let lists = 0;
    vi.spyOn(apiClient, 'request').mockImplementation((path) => {
      if (path.endsWith('/availability'))
        return Promise.resolve(json({ available: true }));
      if (path.endsWith('/telegram/link'))
        return Promise.resolve(
          json({
            id: linkId,
            url: 'https://t.me/example_bot?start=test',
            expiresAt: '2026-12-24T00:00:00.000Z',
          }),
        );
      if (path.endsWith(linkId))
        return Promise.resolve(json({ state: 'connected', channelId }));
      lists += 1;
      return Promise.resolve(json(lists === 1 ? [] : [channel]));
    });
    renderWithClient(<ProjectChannels projectId={projectId} />);
    const button = await screen.findByRole('button', {
      name: 'Добавить Telegram',
    });
    await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false));
    fireEvent.click(button);
    expect(await screen.findByText('Telegram подключён.')).toBeTruthy();
    await waitFor(() => expect(lists).toBeGreaterThan(1));
  });

  it('offers a new link when Telegram linking expires', async () => {
    let links = 0;
    vi.spyOn(apiClient, 'request').mockImplementation((path) => {
      if (path.endsWith('/availability'))
        return Promise.resolve(json({ available: true }));
      if (path.endsWith('/telegram/link')) {
        links += 1;
        return Promise.resolve(
          json({
            id: linkId,
            url: 'https://t.me/example_bot?start=test',
            expiresAt: '2026-12-24T00:00:00.000Z',
          }),
        );
      }
      if (path.endsWith(linkId))
        return Promise.resolve(json({ state: 'expired', channelId: null }));
      return Promise.resolve(json([]));
    });
    renderWithClient(<ProjectChannels projectId={projectId} />);
    const button = await screen.findByRole('button', {
      name: 'Добавить Telegram',
    });
    await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false));
    fireEvent.click(button);
    expect(
      await screen.findByText('Ссылка истекла. Получите новую ссылку.'),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', { name: 'Получить новую ссылку Telegram' }),
    );
    await waitFor(() => expect(links).toBe(2));
  });
});

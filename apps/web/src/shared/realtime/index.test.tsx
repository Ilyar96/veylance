// @vitest-environment jsdom

import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '@/shared/api/client';
import {
  RealtimeProvider,
  useProjectRealtime,
  useRealtimeState,
} from './index';

const fake = vi.hoisted(() => {
  const handlers = new Map<string, (...args: unknown[]) => void>();
  const socket = {
    connected: false,
    active: true,
    on: vi.fn((name: string, handler: (...args: unknown[]) => void) => {
      handlers.set(name, handler);
    }),
    timeout: vi.fn(() => socket),
    emit: vi.fn(
      (
        _name: string,
        _payload: unknown,
        ack?: (error: null, response: { ok: boolean }) => void,
      ) => ack?.(null, { ok: true }),
    ),
    connect: vi.fn(),
    disconnect: vi.fn(),
    removeAllListeners: vi.fn(() => handlers.clear()),
  };
  return { socket, handlers, repeatCleanup: false };
});

vi.mock('socket.io-client', () => ({ io: () => fake.socket }));
vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>();
  return {
    ...react,
    useEffect: (...args: Parameters<typeof react.useEffect>) => {
      const [effect, dependencies] = args;
      return react.useEffect(() => {
        const cleanupEffect = effect();
        if (!fake.repeatCleanup || typeof cleanupEffect !== 'function')
          return cleanupEffect;
        return () => {
          cleanupEffect();
          cleanupEffect();
        };
      }, dependencies);
    },
  };
});

const projectId = '11111111-1111-4111-8111-111111111111';
const monitorId = '22222222-2222-4222-8222-222222222222';
const event = {
  type: 'check.completed',
  projectId,
  monitorId,
  ownerId: '33333333-3333-4333-8333-333333333333',
  monitorName: 'Monitor',
  monitorUrl: 'https://example.com',
  checkedAt: '2026-01-02T00:00:00.000Z',
  status: 'up',
  reason: null,
  statusCode: 200,
  duration: 10,
  correlationId: 'test',
};

function TestProject() {
  const polling = useProjectRealtime(projectId);
  const state = useRealtimeState();
  return <div>{`${state}:${polling}`}</div>;
}

function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  client.setQueryData(['monitor-statuses', projectId], []);
  render(
    <QueryClientProvider client={client}>
      <RealtimeProvider>
        <TestProject />
      </RealtimeProvider>
    </QueryClientProvider>,
  );
  return client;
}

beforeEach(() => {
  vi.useFakeTimers();
  fake.socket.connected = false;
  fake.socket.active = true;
  fake.socket.emit.mockClear();
  fake.socket.connect.mockClear();
  fake.repeatCleanup = false;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('project realtime', () => {
  it('ignores repeated cleanup without unsubscribing another consumer', () => {
    const client = new QueryClient();
    const tree = (first: boolean, second: boolean) => (
      <QueryClientProvider client={client}>
        <RealtimeProvider>
          {first && <TestProject key="first" />}
          {second && <TestProject key="second" />}
        </RealtimeProvider>
      </QueryClientProvider>
    );
    fake.repeatCleanup = true;
    const { rerender } = render(tree(true, true));
    fake.repeatCleanup = false;
    act(() => {
      fake.socket.connected = true;
      fake.handlers.get('connect')?.();
    });

    rerender(tree(false, true));
    expect(screen.getByText('connected:false')).toBeTruthy();
    expect(
      fake.socket.emit.mock.calls.filter(
        ([name]) => name === 'project.unsubscribe',
      ),
    ).toHaveLength(0);

    rerender(tree(false, false));
    expect(
      fake.socket.emit.mock.calls.filter(
        ([name]) => name === 'project.unsubscribe',
      ),
    ).toHaveLength(1);
  });

  it('refetches an empty cache when an event interrupts the initial request', async () => {
    let resolveFirst: (value: unknown[]) => void = () => {};
    const fetchStatuses = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<unknown[]>((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValue([{ monitorId, status: 'up' }]);
    function StatusQuery() {
      const query = useQuery({
        queryKey: ['monitor-statuses', projectId],
        queryFn: fetchStatuses,
      });
      return <div>{query.data ? 'loaded' : 'loading'}</div>;
    }
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <RealtimeProvider>
          <TestProject />
          <StatusQuery />
        </RealtimeProvider>
      </QueryClientProvider>,
    );
    await act(async () => {
      fake.socket.connected = true;
      fake.handlers.get('connect')?.();
      fake.handlers.get('check.completed')?.(event);
      await Promise.resolve();
    });
    await act(async () => {
      resolveFirst([{ monitorId, status: 'down' }]);
      await Promise.resolve();
    });
    expect(fetchStatuses.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(client.getQueryData(['monitor-statuses', projectId])).toEqual([
      { monitorId, status: 'up' },
    ]);
  });

  it('retries a rejected subscription without reconnecting', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fake.socket.emit.mockImplementationOnce((_name, _payload, ack) =>
      ack?.(null, { ok: false }),
    );
    setup();
    act(() => {
      fake.socket.connected = true;
      fake.handlers.get('connect')?.();
    });
    expect(screen.getByText('polling:true')).toBeTruthy();
    void act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByText('connected:false')).toBeTruthy();
    expect(fake.socket.emit).toHaveBeenCalledTimes(2);
  });

  it('updates validated statuses without replacing newer data', () => {
    const client = setup();
    act(() => {
      fake.socket.connected = true;
      fake.handlers.get('connect')?.();
    });
    expect(screen.getByText('connected:false')).toBeTruthy();
    act(() => {
      fake.handlers.get('check.completed')?.(event);
      fake.handlers.get('check.completed')?.({
        ...event,
        checkedAt: '2026-01-01T00:00:00.000Z',
        status: 'down',
        reason: 'status',
      });
    });
    expect(client.getQueryData(['monitor-statuses', projectId])).toEqual([
      {
        monitorId,
        status: 'up',
        reason: null,
        checkedAt: event.checkedAt,
        duration: 10,
      },
    ]);
  });

  it('falls back after the threshold and subscribes again after reconnect', () => {
    setup();
    act(() => {
      fake.socket.connected = true;
      fake.handlers.get('connect')?.();
      fake.socket.connected = false;
      fake.handlers.get('disconnect')?.('transport close');
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.getByText('polling:true')).toBeTruthy();
    act(() => {
      fake.socket.connected = true;
      fake.handlers.get('connect')?.();
    });
    expect(screen.getByText('connected:false')).toBeTruthy();
    expect(
      fake.socket.emit.mock.calls.filter(
        ([name]) => name === 'project.subscribe',
      ),
    ).toHaveLength(2);
  });

  it('refreshes an unauthorized handshake and retries the connection', async () => {
    const refresh = vi.spyOn(apiClient, 'refresh').mockResolvedValue();
    setup();
    fake.socket.active = false;
    await act(async () => {
      fake.handlers.get('connect_error')?.(new Error('Unauthorized'));
      await Promise.resolve();
    });
    expect(refresh).toHaveBeenCalledOnce();
    expect(fake.socket.connect).toHaveBeenCalledTimes(2);
  });
});

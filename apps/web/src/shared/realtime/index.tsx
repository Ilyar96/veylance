'use client';

import {
  CheckCompletedSchema,
  IncidentEventSchema,
  SOCKET_EVENT_NAMES,
  type CurrentMonitorStatus,
} from '@veylance/contracts';
import { useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { io, type Socket } from 'socket.io-client';
import { apiClient } from '@/shared/api/client';

type ConnectionState = 'connected' | 'reconnecting' | 'polling';
type RealtimeContextValue = {
  state: ConnectionState;
  subscribed: ReadonlySet<string>;
  subscribe: (projectId: string) => () => void;
};

const RealtimeContext = createContext<RealtimeContextValue>({
  state: 'polling',
  subscribed: new Set(),
  subscribe: () => () => {},
});

export function RealtimeProvider({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const queryClient = useQueryClient();
  const socketRef = useRef<Socket | null>(null);
  const projects = useRef(new Map<string, number>());
  const retryTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const joinAttempts = useRef(new Map<string, number>());
  const nextAttempt = useRef(0);
  const [state, setState] = useState<ConnectionState>('reconnecting');
  const [subscribed, setSubscribed] = useState<ReadonlySet<string>>(new Set());
  const joinRef = useRef<(projectId: string) => void>(() => {});

  useEffect(() => {
    let active = true;
    const timers = retryTimers.current;
    let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
    let authRetry = false;
    let connectionGeneration = 0;
    const socket = io({
      autoConnect: false,
      addTrailingSlash: false,
      transports: ['websocket'],
      auth: (callback) => {
        void apiClient.accessToken().then(
          (token) => callback({ token }),
          () => callback({}),
        );
      },
    });
    socketRef.current = socket;

    function reconnecting() {
      connectionGeneration++;
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      setSubscribed(new Set());
      setState('reconnecting');
      if (fallbackTimer) clearTimeout(fallbackTimer);
      fallbackTimer = setTimeout(() => setState('polling'), 10_000);
    }

    function join(projectId: string) {
      if (!socket.connected) return;
      const retryTimer = retryTimers.current.get(projectId);
      if (retryTimer) clearTimeout(retryTimer);
      retryTimers.current.delete(projectId);
      const generation = connectionGeneration;
      const attempt = ++nextAttempt.current;
      joinAttempts.current.set(projectId, attempt);
      socket
        .timeout(5000)
        .emit(
          SOCKET_EVENT_NAMES.SUBSCRIBE,
          { projectId },
          (error: Error | null, response: unknown) => {
            if (
              !active ||
              !socket.connected ||
              generation !== connectionGeneration ||
              joinAttempts.current.get(projectId) !== attempt ||
              !projects.current.has(projectId)
            )
              return;
            if (
              error ||
              !response ||
              typeof response !== 'object' ||
              !('ok' in response) ||
              response.ok !== true
            ) {
              console.error('Realtime subscription failed', error);
              setState('polling');
              retryTimers.current.set(
                projectId,
                setTimeout(() => join(projectId), 5000),
              );
              return;
            }
            setSubscribed((previous) => new Set(previous).add(projectId));
            setState('connected');
            void queryClient.invalidateQueries({ type: 'active' });
          },
        );
    }
    joinRef.current = join;

    socket.on('connect', () => {
      if (fallbackTimer) clearTimeout(fallbackTimer);
      authRetry = false;
      setState('connected');
      for (const projectId of projects.current.keys()) join(projectId);
      void queryClient.invalidateQueries({ type: 'active' });
    });
    socket.on('disconnect', (reason) => {
      reconnecting();
      if (reason === 'io server disconnect') socket.connect();
    });
    socket.on('connect_error', (error) => {
      if (!socket.active && error.message === 'Unauthorized' && !authRetry) {
        authRetry = true;
        void apiClient.refresh().then(
          () => {
            if (active) socket.connect();
          },
          (refreshError: unknown) => {
            console.error('Realtime session refresh failed', refreshError);
          },
        );
      } else if (!socket.active) {
        console.error('Realtime connection rejected', error);
        setState('polling');
      }
    });
    socket.on(SOCKET_EVENT_NAMES.CHECK_COMPLETED, (payload: unknown) => {
      const parsed = CheckCompletedSchema.safeParse(payload);
      if (!parsed.success) {
        console.error('Invalid realtime check event');
        return;
      }
      const event = parsed.data;
      if (!projects.current.has(event.projectId)) return;
      const next: CurrentMonitorStatus = {
        monitorId: event.monitorId,
        status: event.status,
        reason: event.reason,
        checkedAt: event.checkedAt,
        duration: event.duration,
      };
      const key = ['monitor-statuses', event.projectId];
      const previous = queryClient.getQueryData<CurrentMonitorStatus[]>(key);
      if (queryClient.getQueryState(key)?.fetchStatus === 'fetching') {
        void queryClient.cancelQueries({ queryKey: key, exact: true });
      }
      void queryClient.invalidateQueries({
        queryKey: ['monitor-checks', event.monitorId],
      });
      if (!previous) {
        void queryClient.invalidateQueries({ queryKey: key, exact: true });
        return;
      }
      queryClient.setQueryData<CurrentMonitorStatus[]>(key, (previous) => {
        if (!previous) return previous;
        const current = previous.find(
          (item) => item.monitorId === event.monitorId,
        );
        if (
          current &&
          Date.parse(current.checkedAt) > Date.parse(event.checkedAt)
        )
          return previous;
        return [
          ...previous.filter((item) => item.monitorId !== event.monitorId),
          next,
        ];
      });
    });
    const incidentEvent = (payload: unknown) => {
      const parsed = IncidentEventSchema.safeParse(payload);
      if (!parsed.success) {
        console.error('Invalid realtime incident event');
        return;
      }
      const event = parsed.data;
      if (!projects.current.has(event.projectId)) return;
      void queryClient.invalidateQueries({
        queryKey: ['incidents', event.projectId],
      });
      void queryClient.invalidateQueries({
        queryKey: ['incident', event.incidentId],
      });
      void queryClient.invalidateQueries({
        queryKey: ['incident-events', event.incidentId],
      });
    };
    socket.on(SOCKET_EVENT_NAMES.INCIDENT_OPENED, incidentEvent);
    socket.on(SOCKET_EVENT_NAMES.INCIDENT_RESOLVED, incidentEvent);
    reconnecting();
    socket.connect();
    return () => {
      active = false;
      if (fallbackTimer) clearTimeout(fallbackTimer);
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      joinRef.current = () => {};
      socketRef.current = null;
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [queryClient]);

  const subscribe = useCallback((projectId: string) => {
    const count = projects.current.get(projectId) ?? 0;
    projects.current.set(projectId, count + 1);
    if (count === 0) joinRef.current(projectId);
    let unsubscribed = false;
    return () => {
      if (unsubscribed) return;
      unsubscribed = true;
      const remaining = (projects.current.get(projectId) ?? 1) - 1;
      if (remaining > 0) {
        projects.current.set(projectId, remaining);
      } else {
        projects.current.delete(projectId);
        joinAttempts.current.delete(projectId);
        const timer = retryTimers.current.get(projectId);
        if (timer) clearTimeout(timer);
        retryTimers.current.delete(projectId);
        setSubscribed((previous) => {
          const next = new Set(previous);
          next.delete(projectId);
          return next;
        });
        if (socketRef.current?.connected)
          socketRef.current.emit(SOCKET_EVENT_NAMES.UNSUBSCRIBE, {
            projectId,
          });
      }
    };
  }, []);
  const value = useMemo<RealtimeContextValue>(
    () => ({ state, subscribed, subscribe }),
    [state, subscribed, subscribe],
  );
  return (
    <RealtimeContext.Provider value={value}>
      {children}
    </RealtimeContext.Provider>
  );
}

export function useProjectRealtime(projectId: string | undefined) {
  const { state, subscribed, subscribe } = useContext(RealtimeContext);
  useEffect(() => {
    if (projectId) return subscribe(projectId);
  }, [projectId, subscribe]);
  return (
    state === 'polling' ||
    (state === 'connected' && !!projectId && !subscribed.has(projectId))
  );
}

export function useRealtimeState() {
  return useContext(RealtimeContext).state;
}

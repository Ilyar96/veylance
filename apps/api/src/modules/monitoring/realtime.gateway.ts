import {
  Inject,
  UnauthorizedException,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { WebSocketGateway, type OnGatewayInit } from '@nestjs/websockets';
import { createAdapter } from '@socket.io/redis-adapter';
import {
  ProjectSubscriptionSchema,
  REALTIME_CHANNEL,
  RealtimeEventSchema,
  SOCKET_EVENT_NAMES,
  type ProjectAccess,
} from '@veylance/contracts';
import type { PrismaClient } from '@veylance/db';
import {
  createActiveSocketsGauge,
  createLogger,
  createQueueConnection,
  type createMetrics,
} from '@veylance/observability';
import type { Redis } from 'ioredis';
import type { DefaultEventsMap, Server, Socket } from 'socket.io';
import { AccessTokens } from '../../common/access-token.js';
import type { Env } from '../../config/env.js';
import { MONITORING_DB } from './scheduler.service.js';

export const REALTIME_ENV = Symbol('REALTIME_ENV');
export const REALTIME_LOGGER = Symbol('REALTIME_LOGGER');
export const REALTIME_METRICS = Symbol('REALTIME_METRICS');
export const REALTIME_PROJECT_ACCESS = Symbol('REALTIME_PROJECT_ACCESS');
type SocketData = { userId: string; expiresAt: number };
type RealtimeSocket = Socket<
  DefaultEventsMap,
  DefaultEventsMap,
  DefaultEventsMap,
  SocketData
>;
type RealtimeServer = Server<
  DefaultEventsMap,
  DefaultEventsMap,
  DefaultEventsMap,
  SocketData
>;
type Acknowledge = (response: { ok: boolean }) => void;

export class MonitoringProjectAccess implements ProjectAccess {
  constructor(@Inject(MONITORING_DB) private readonly db: PrismaClient) {}

  async hasAccess(ownerId: string, projectId: string): Promise<boolean> {
    const rows = await this.db.$queryRaw<{ projectId: string }[]>`
      SELECT project_id AS "projectId" FROM monitoring.project_ownership
      WHERE project_id = ${projectId}::uuid AND owner_id = ${ownerId}::uuid
    `;
    return rows.length > 0;
  }
}

@WebSocketGateway()
export class RealtimeGateway implements OnGatewayInit, OnApplicationShutdown {
  private readonly subscriber: Redis;
  private readonly adapterPublisher: Redis;
  private readonly adapterSubscriber: Redis;

  constructor(
    @Inject(AccessTokens) private readonly tokens: AccessTokens,
    @Inject(REALTIME_PROJECT_ACCESS) private readonly access: ProjectAccess,
    @Inject(REALTIME_ENV) env: Env,
    @Inject(REALTIME_LOGGER)
    private readonly logger: ReturnType<typeof createLogger>,
    @Inject(REALTIME_METRICS)
    private readonly metrics: ReturnType<typeof createMetrics>,
  ) {
    this.subscriber = createQueueConnection(env.REDIS_URL, false);
    this.subscriber.on('error', () =>
      this.logger.error('Realtime Redis subscriber error'),
    );
    this.adapterPublisher = createQueueConnection(env.REDIS_URL, false);
    this.adapterSubscriber = createQueueConnection(env.REDIS_URL, false);
    this.adapterPublisher.on('error', () =>
      this.logger.error('Socket adapter publisher error'),
    );
    this.adapterSubscriber.on('error', () =>
      this.logger.error('Socket adapter subscriber error'),
    );
  }

  afterInit(server: RealtimeServer): void {
    createActiveSocketsGauge(this.metrics, () => server.sockets.sockets.size);
    server.adapter(
      createAdapter(this.adapterPublisher, this.adapterSubscriber),
    );
    server.use((socket, next) => {
      const token: unknown = socket.handshake.auth.token;
      if (typeof token !== 'string') {
        next(new Error('Unauthorized'));
        return;
      }
      void this.tokens.verifyWithExpiry(token).then(
        ({ userId, expiresAt }) => {
          socket.data.userId = userId;
          socket.data.expiresAt = expiresAt;
          next();
        },
        (error: unknown) => {
          if (!(error instanceof UnauthorizedException))
            this.logger.error('Realtime authentication failed');
          next(new Error('Unauthorized'));
        },
      );
    });
    server.on('connection', (socket) => this.connect(socket));
    this.subscriber.on('message', (channel, message) => {
      if (channel !== REALTIME_CHANNEL) return;
      let raw: unknown;
      try {
        raw = JSON.parse(message);
      } catch {
        this.logger.warn('Invalid realtime message JSON');
        return;
      }
      const parsed = RealtimeEventSchema.safeParse(raw);
      if (!parsed.success) {
        this.logger.warn('Invalid realtime message');
        return;
      }
      server.local
        .to(parsed.data.projectId)
        .emit(parsed.data.type, parsed.data);
    });
    const subscribe = () => {
      void this.subscriber
        .subscribe(REALTIME_CHANNEL)
        .catch(() => this.logger.error('Realtime Redis subscription failed'));
    };
    this.subscriber.on('ready', subscribe);
    if (this.subscriber.status === 'ready') subscribe();
  }

  private connect(socket: RealtimeSocket): void {
    const expiresAt = socket.data.expiresAt;
    const userId = socket.data.userId;
    if (typeof expiresAt !== 'number' || typeof userId !== 'string') {
      socket.disconnect(true);
      return;
    }
    const timer = setTimeout(
      () => socket.disconnect(true),
      Math.max(0, expiresAt - Date.now()),
    );
    socket.once('disconnect', () => clearTimeout(timer));
    socket.on(
      SOCKET_EVENT_NAMES.SUBSCRIBE,
      (data: unknown, ack?: Acknowledge) => {
        if (typeof ack !== 'function') {
          this.logger.warn('Realtime subscription missing acknowledgement');
          return;
        }
        void this.subscribe(socket, userId, expiresAt, data).then(
          (ok) => ack({ ok }),
          () => {
            this.logger.error('Realtime project subscription failed');
            ack({ ok: false });
          },
        );
      },
    );
    socket.on(
      SOCKET_EVENT_NAMES.UNSUBSCRIBE,
      (data: unknown, ack?: Acknowledge) => {
        const parsed = ProjectSubscriptionSchema.safeParse(data);
        if (!parsed.success) {
          if (typeof ack === 'function') ack({ ok: false });
          return;
        }
        void Promise.resolve(socket.leave(parsed.data.projectId)).then(
          () => {
            if (typeof ack === 'function') ack({ ok: true });
          },
          () => {
            this.logger.error('Realtime project unsubscribe failed');
            if (typeof ack === 'function') ack({ ok: false });
          },
        );
      },
    );
  }

  private async subscribe(
    socket: RealtimeSocket,
    userId: string,
    expiresAt: number,
    data: unknown,
  ): Promise<boolean> {
    const parsed = ProjectSubscriptionSchema.safeParse(data);
    if (!parsed.success || expiresAt <= Date.now()) return false;
    const allowed = await this.access.hasAccess(userId, parsed.data.projectId);
    if (!allowed || !socket.connected || expiresAt <= Date.now()) return false;
    await socket.join(parsed.data.projectId);
    return true;
  }

  async onApplicationShutdown(): Promise<void> {
    try {
      if (this.adapterSubscriber.status === 'ready') {
        await this.adapterSubscriber.ping();
      }
    } catch {
      this.logger.error('Socket adapter shutdown failed');
    } finally {
      this.subscriber.disconnect();
      this.adapterPublisher.disconnect();
      this.adapterSubscriber.disconnect();
    }
  }
}

import { execFile, spawn, spawnSync } from 'node:child_process';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { channel } from 'node:diagnostics_channel';
import { once } from 'node:events';
import { ClientRequest, type Server } from 'node:http';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Module, type DynamicModule } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import { createPrismaClient, type PrismaClient } from '@veylance/db';
import {
  ProjectSchema,
  EmailChannelSchema,
  TelegramChannelSchema,
  TelegramLinkSchema,
  TelegramLinkStatusSchema,
  MonitorSchema,
  IncidentSchema,
  IncidentTimelineEventSchema,
  CurrentMonitorStatusSchema,
  CheckHistoryItemSchema,
  MonitorStatsSchema,
  ErrorResponseSchema,
  UserSchema,
  createCursorPageSchema,
  EVENT_NAMES,
  QUEUE_NAMES,
  REALTIME_CHANNEL,
  SOCKET_EVENT_NAMES,
  MonitorEventSchema,
  type MonitorEvent,
  type CheckCompleted,
} from '@veylance/contracts';
import {
  createLogger,
  createMetrics,
  createCheckMetrics,
  createJobFailureCounter,
  createJobCompletionCounter,
  createQueueConnection,
  QUEUE_PREFIX,
} from '@veylance/observability';
import { Redis } from 'ioredis';
import { Queue, Worker, type Job } from 'bullmq';
import type { CheckJob } from '@veylance/contracts';
import {
  createLocalJWKSet,
  importPKCS8,
  jwtVerify,
  SignJWT,
  type JSONWebKeySet,
} from 'jose';
import { io, type Socket } from 'socket.io-client';
import request, { type Response } from 'supertest';
import { GenericContainer, type StartedTestContainer } from 'testcontainers';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { z } from 'zod';
import { createApp } from '../src/app.js';
import { AccessTokens } from '../src/common/access-token.js';
import { parseEnv } from '../src/config/env.js';
import { InProcessEventBus } from '../src/common/event-publisher.js';
import {
  CHECKS_QUEUE,
  SchedulerService,
} from '../src/modules/monitoring/scheduler.service.js';
import type { Env } from '../src/config/env.js';

const credentials = {
  email: 'user@example.com',
  password: 'a-secure-password',
};
const tokenSchema = z.object({ accessToken: z.string() });
const execute = promisify(execFile);

function onceSocket(
  socket: Socket,
  event: 'connect' | 'connect_error' | 'disconnect',
): Promise<void> {
  return new Promise((resolve) => socket.once(event, () => resolve()));
}

function refreshCookie(response: Response): string {
  const cookies: unknown = response.headers['set-cookie'];
  if (!Array.isArray(cookies)) throw new Error('Missing Set-Cookie headers');
  const cookie = cookies.find(
    (value): value is string =>
      typeof value === 'string' && value.startsWith('veylance_refresh='),
  );
  if (!cookie) throw new Error('Missing refresh cookie');
  return cookie.split(';')[0]!;
}

describe('Auth with PostgreSQL and Redis', () => {
  let postgres: StartedPostgreSqlContainer | undefined;
  let redisContainer: StartedTestContainer | undefined;
  let app: NestExpressApplication | undefined;
  let db: PrismaClient | undefined;
  let redis: Redis | undefined;
  let url: string;
  let env: Env;
  const events: MonitorEvent[] = [];

  beforeAll(async () => {
    postgres = await new PostgreSqlContainer(
      'timescale/timescaledb:2.18.0-pg17',
    ).start();
    redisContainer = await new GenericContainer('redis:7.4.7-alpine')
      .withExposedPorts(6379)
      .start();
    const databaseUrl = postgres.getConnectionUri();
    const redisUrl = `redis://${redisContainer.getHost()}:${redisContainer.getMappedPort(6379)}`;
    await execute(
      process.execPath,
      [
        fileURLToPath(
          new URL(
            '../../../packages/db/node_modules/prisma/build/index.js',
            import.meta.url,
          ),
        ),
        'migrate',
        'deploy',
      ],
      {
        cwd: fileURLToPath(new URL('../../../packages/db/', import.meta.url)),
        env: { ...process.env, DATABASE_URL: databaseUrl },
      },
    );
    const { privateKey } = generateKeyPairSync('ec', {
      namedCurve: 'prime256v1',
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    env = parseEnv({
      DATABASE_URL: databaseUrl,
      REDIS_URL: redisUrl,
      JWT_PRIVATE_KEY: Buffer.from(privateKey).toString('base64'),
      JWT_KID: 'e2e',
      NODE_ENV: 'test',
      CORS_ORIGINS: 'https://web.example',
      LOG_LEVEL: 'silent',
      RATE_LIMIT_GLOBAL: '100',
      RATE_LIMIT_AUTH_IP: '100',
      RATE_LIMIT_LOGIN_EMAIL: '3',
      MONITOR_LIMIT_PER_USER: '2',
      SWAGGER_ENABLED: 'true',
      TELEGRAM_BOT_TOKEN: 'e2e-secret-token',
      TELEGRAM_BOT_USERNAME: 'veylance_test_bot',
    });
    db = createPrismaClient({ connectionString: databaseUrl });
    redis = new Redis(redisUrl);
    app = await createApp(env, createLogger('silent'));
    app.get(InProcessEventBus).subscribe((event) => {
      events.push(event);
      return Promise.resolve();
    });
    await app.listen(0, '127.0.0.1');
    const address = app.getHttpServer().address();
    if (address === null || typeof address === 'string')
      throw new Error('Expected TCP address');
    url = `http://127.0.0.1:${address.port}`;
  });

  beforeEach(async () => {
    if (!db || !redis) throw new Error('Test infrastructure unavailable');
    await db.project.deleteMany();
    await db.user.deleteMany();
    await redis.flushdb();
    events.length = 0;
  });

  afterAll(async () => {
    await app?.close();
    await db?.$disconnect();
    if (redis) await redis.quit();
    await redisContainer?.stop();
    await postgres?.stop();
  });

  async function register(): Promise<string> {
    const response = await request(url)
      .post('/api/auth/register')
      .send(credentials)
      .expect(201);
    return UserSchema.parse(response.body).id;
  }

  it('exports bounded HTTP route labels and the local socket count', async () => {
    await register();
    const token = tokenSchema.parse((await login()).body).accessToken;
    const socket = io(url, {
      transports: ['websocket'],
      auth: { token },
      reconnection: false,
    });
    try {
      await onceSocket(socket, 'connect');
      const ids = [randomUUID(), randomUUID()];
      for (const id of ids) {
        await request(url).get(`/api/monitors/${id}`).expect(401);
      }
      const response = await request(url).get('/metrics').expect(200);
      const body = response.text;
      const lines = body
        .split('\n')
        .filter((line) =>
          line.startsWith('veylance_http_request_duration_seconds_count{'),
        );
      const monitorLines = lines.filter((line) =>
        line.includes('route="/api/monitors/:id"'),
      );
      expect(monitorLines).toHaveLength(1);
      expect(monitorLines[0]).toMatch(/status_code="401".*\} 2$/);
      for (const id of ids) expect(body).not.toContain(id);
      expect(body).toMatch(/veylance_active_sockets\{application="api"\} 1/);
    } finally {
      socket.disconnect();
    }
    await vi.waitFor(async () => {
      const response = await request(url).get('/metrics').expect(200);
      expect(response.text).toMatch(
        /veylance_active_sockets\{application="api"\} 0/,
      );
    });
  });

  it('authenticates sockets and delivers Redis events once to authorized rooms across APIs', async () => {
    if (!app || !db || !redis)
      throw new Error('Test infrastructure unavailable');
    const ownerId = await register();
    const token = tokenSchema.parse((await login()).body).accessToken;
    const project = await db.project.create({
      data: { ownerId, name: 'Realtime' },
    });
    const anotherProject = await db.project.create({
      data: { ownerId, name: 'Other project' },
    });
    const otherToken = await app.get(AccessTokens).sign(randomUUID());
    const secondApp = await createApp(env, createLogger('silent'));
    const sockets: Socket[] = [];
    try {
      await secondApp.listen(0, '127.0.0.1');
      const address = secondApp.getHttpServer().address();
      if (!address || typeof address === 'string')
        throw new Error('Missing port');
      const secondUrl = `http://127.0.0.1:${address.port}`;
      await vi.waitFor(
        async () => {
          const result = await redis!.pubsub('NUMSUB', REALTIME_CHANNEL);
          expect(Number(result[1])).toBe(2);
        },
        { timeout: 10000 },
      );

      const open = (
        address: string,
        value?: string,
        origin?: string,
      ): Socket => {
        const socket = io(address, {
          transports: ['websocket'],
          reconnection: false,
          timeout: 3000,
          auth: value ? { token: value } : {},
          ...(origin ? { extraHeaders: { origin } } : {}),
        });
        sockets.push(socket);
        return socket;
      };
      const key = await importPKCS8(
        Buffer.from(env.JWT_PRIVATE_KEY, 'base64').toString('utf8'),
        'ES256',
      );
      const makeToken = (expiration: number) =>
        new SignJWT()
          .setProtectedHeader({ alg: 'ES256', kid: env.JWT_KID })
          .setSubject(ownerId)
          .setIssuer(env.JWT_ISSUER)
          .setAudience(env.JWT_AUDIENCE)
          .setIssuedAt()
          .setExpirationTime(expiration)
          .sign(key);
      const missing = open(url);
      await onceSocket(missing, 'connect_error');
      const untrustedOrigin = open(url, token, 'https://untrusted.example');
      await onceSocket(untrustedOrigin, 'connect_error');
      const expired = open(
        url,
        await makeToken(Math.floor(Date.now() / 1000) - 1),
      );
      await onceSocket(expired, 'connect_error');
      const first = open(url, token, 'https://web.example');
      const second = open(secondUrl, token);
      const outsider = open(secondUrl, otherToken);
      const bystander = open(secondUrl, token);
      await Promise.all([
        onceSocket(first, 'connect'),
        onceSocket(second, 'connect'),
        onceSocket(outsider, 'connect'),
        onceSocket(bystander, 'connect'),
      ]);
      expect(
        await first
          .timeout(3000)
          .emitWithAck(SOCKET_EVENT_NAMES.SUBSCRIBE, { projectId: project.id }),
      ).toEqual({ ok: true });
      expect(
        await second
          .timeout(3000)
          .emitWithAck(SOCKET_EVENT_NAMES.SUBSCRIBE, { projectId: project.id }),
      ).toEqual({ ok: true });
      expect(
        await outsider
          .timeout(3000)
          .emitWithAck(SOCKET_EVENT_NAMES.SUBSCRIBE, { projectId: project.id }),
      ).toEqual({ ok: false });
      expect(
        await bystander
          .timeout(3000)
          .emitWithAck(SOCKET_EVENT_NAMES.SUBSCRIBE, {
            projectId: anotherProject.id,
          }),
      ).toEqual({ ok: true });
      const received: unknown[][] = [[], [], [], []];
      [first, second, outsider, bystander].forEach((socket, index) =>
        socket.on(SOCKET_EVENT_NAMES.CHECK_COMPLETED, (event: unknown) =>
          received[index]!.push(event),
        ),
      );
      const event = {
        type: EVENT_NAMES.CHECK_COMPLETED,
        monitorId: randomUUID(),
        projectId: project.id,
        ownerId,
        monitorName: 'Site',
        monitorUrl: 'https://example.com',
        checkedAt: new Date().toISOString(),
        status: 'up',
        reason: null,
        statusCode: 200,
        duration: 10,
        correlationId: randomUUID(),
      };
      await redis.publish(REALTIME_CHANNEL, '{');
      await redis.publish(
        REALTIME_CHANNEL,
        JSON.stringify({ ...event, projectId: 'invalid' }),
      );
      await redis.publish(REALTIME_CHANNEL, JSON.stringify(event));
      await vi.waitFor(
        () => {
          expect(received[0]).toHaveLength(1);
          expect(received[1]).toHaveLength(1);
        },
        { timeout: 5000 },
      );
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(received).toEqual([[event], [event], [], []]);
      expect(
        await second.timeout(3000).emitWithAck(SOCKET_EVENT_NAMES.UNSUBSCRIBE, {
          projectId: project.id,
        }),
      ).toEqual({ ok: true });
      await redis.publish(REALTIME_CHANNEL, JSON.stringify(event));
      await vi.waitFor(() => expect(received[0]).toHaveLength(2));
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(received[1]).toHaveLength(1);

      const short = open(
        url,
        await makeToken(Math.floor(Date.now() / 1000) + 2),
      );
      await onceSocket(short, 'connect');
      await onceSocket(short, 'disconnect');
    } finally {
      sockets.forEach((socket) => socket.disconnect());
      await secondApp.close();
    }
  }, 30000);

  it('streams real mock-target status changes and incident transitions from the worker', async () => {
    if (!app || !postgres || !redisContainer)
      throw new Error('Test infrastructure unavailable');
    const checksPath = new URL(
      '../../worker/src/modules/checks/checks.module.ts',
      import.meta.url,
    ).href;
    const incidentsPath = new URL(
      '../../worker/src/modules/incidents/incidents.module.ts',
      import.meta.url,
    ).href;
    const envPath = new URL('../../worker/src/config/env.ts', import.meta.url)
      .href;
    const mockPath = new URL('../../mock-target/src/server.ts', import.meta.url)
      .href;
    const { ChecksModule } = (await import(checksPath)) as {
      ChecksModule: {
        configure: (
          env: object,
          logger: ReturnType<typeof createLogger>,
          metrics: ReturnType<typeof createCheckMetrics>,
          failures: ReturnType<typeof createJobFailureCounter>,
          completions: ReturnType<typeof createJobCompletionCounter>,
        ) => DynamicModule;
      };
    };
    const { IncidentsModule } = (await import(incidentsPath)) as {
      IncidentsModule: {
        configure: (
          env: object,
          logger: ReturnType<typeof createLogger>,
          failures: ReturnType<typeof createJobFailureCounter>,
          completions: ReturnType<typeof createJobCompletionCounter>,
        ) => DynamicModule;
      };
    };
    const { parseEnv: parseWorkerEnv } = (await import(envPath)) as {
      parseEnv: (input: Record<string, string>) => object;
    };
    const { createMockTargetServer } = (await import(mockPath)) as {
      createMockTargetServer: () => Server;
    };
    const target = createMockTargetServer();
    target.listen(0, '127.0.0.1');
    await once(target, 'listening');
    const address = target.address();
    if (!address || typeof address === 'string')
      throw new Error('Missing target port');
    const targetUrl = `http://127.0.0.1:${address.port}`;
    const workerEnv = parseWorkerEnv({
      DATABASE_URL: postgres.getConnectionUri(),
      REDIS_URL: `redis://${redisContainer.getHost()}:${redisContainer.getMappedPort(6379)}`,
      NODE_ENV: 'test',
      SSRF_ALLOWED_HOSTS: '127.0.0.1',
      CHECK_DEGRADED_THRESHOLD_MS: '10000',
    });
    const logger = createLogger('silent');
    const metrics = createMetrics('worker');
    const failures = createJobFailureCounter(metrics);
    const completions = createJobCompletionCounter(metrics);
    @Module({
      imports: [
        ChecksModule.configure(
          workerEnv,
          logger,
          createCheckMetrics(metrics),
          failures,
          completions,
        ),
        IncidentsModule.configure(workerEnv, logger, failures, completions),
      ],
    })
    class TestWorkerModule {}
    const workerApp = await NestFactory.createApplicationContext(
      TestWorkerModule,
      { logger: false },
    );
    let socket: Socket | undefined;
    try {
      await register();
      const token = tokenSchema.parse((await login()).body).accessToken;
      const project = ProjectSchema.parse(
        (
          await request(url)
            .post('/api/projects')
            .auth(token, { type: 'bearer' })
            .send({ name: 'Live' })
            .expect(201)
        ).body,
      );
      socket = io(url, {
        transports: ['websocket'],
        auth: { token },
        reconnection: false,
      });
      await onceSocket(socket, 'connect');
      expect(
        await socket
          .timeout(3000)
          .emitWithAck(SOCKET_EVENT_NAMES.SUBSCRIBE, { projectId: project.id }),
      ).toEqual({ ok: true });
      const statuses: string[] = [];
      const incidentTypes: string[] = [];
      socket.on(SOCKET_EVENT_NAMES.CHECK_COMPLETED, (value: CheckCompleted) =>
        statuses.push(value.status),
      );
      socket.on(SOCKET_EVENT_NAMES.INCIDENT_OPENED, () =>
        incidentTypes.push(EVENT_NAMES.INCIDENT_OPENED),
      );
      socket.on(SOCKET_EVENT_NAMES.INCIDENT_RESOLVED, () =>
        incidentTypes.push(EVENT_NAMES.INCIDENT_RESOLVED),
      );
      const monitor = MonitorSchema.parse(
        (
          await request(url)
            .post(`/api/projects/${project.id}/monitors`)
            .auth(token, { type: 'bearer' })
            .send({
              name: 'Live target',
              url: `${targetUrl}/ok`,
              method: 'GET',
              intervalSeconds: 30,
              timeoutSeconds: 3,
              expectedStatusCodes: [200],
              headers: {},
              body: null,
              keyword: null,
            })
            .expect(201)
        ).body,
      );
      const checks = app.get<Queue<CheckJob>>(CHECKS_QUEUE);
      const scheduler = await checks.getJobScheduler(monitor.id);
      if (!scheduler?.template?.data) throw new Error('Missing scheduler');
      await checks.upsertJobScheduler(
        monitor.id,
        { every: 1500 },
        {
          name: 'check',
          data: scheduler.template.data,
          opts: scheduler.template.opts,
        },
      );
      await vi.waitFor(() => expect(statuses).toContain('up'), {
        timeout: 10000,
      });
      await request(targetUrl).post('/control?mode=fail').expect(200);
      await vi.waitFor(
        () => {
          expect(statuses).toContain('down');
          expect(incidentTypes).toContain(EVENT_NAMES.INCIDENT_OPENED);
        },
        { timeout: 30000 },
      );
      await request(targetUrl).post('/control?mode=normal').expect(200);
      await vi.waitFor(
        () => {
          expect(statuses.lastIndexOf('up')).toBeGreaterThan(
            statuses.indexOf('down'),
          );
          expect(incidentTypes).toContain(EVENT_NAMES.INCIDENT_RESOLVED);
        },
        { timeout: 10000 },
      );
    } finally {
      socket?.disconnect();
      await workerApp.close();
      await new Promise<void>((resolve, reject) =>
        target.close((error) => (error ? reject(error) : resolve())),
      );
    }
  }, 60000);

  it('manages email channels only for their project owner', async () => {
    if (!db) throw new Error('Test database unavailable');
    const ownerId = await register();
    const token = tokenSchema.parse((await login()).body).accessToken;
    const project = await db.project.create({
      data: { ownerId, name: 'Channels' },
    });
    const path = `/api/projects/${project.id}/channels`;
    const auth = { Authorization: `Bearer ${token}` };
    const availabilityPath = '/api/channels/telegram/availability';
    await request(url).get(availabilityPath).expect(401);
    await request(url).get(availabilityPath).set(auth).expect(200, {
      available: true,
    });
    await request(url).get(path).expect(401);
    await request(url).get(path).set(auth).expect(200, []);
    const linkPath = `${path}/telegram/link`;
    await request(url).post(linkPath).expect(401);
    const configuredToken = env.TELEGRAM_BOT_TOKEN;
    env.TELEGRAM_BOT_TOKEN = '';
    try {
      await request(url).get(availabilityPath).set(auth).expect(200, {
        available: false,
      });
      await request(url).post(linkPath).set(auth).expect(503);
    } finally {
      env.TELEGRAM_BOT_TOKEN = configuredToken;
    }
    const link = TelegramLinkSchema.parse(
      (await request(url).post(linkPath).set(auth).expect(201)).body,
    );
    const startToken = new URL(link.url).searchParams.get('start');
    expect(link.url).toMatch(/^https:\/\/t\.me\/veylance_test_bot\?start=/);
    expect(startToken).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    const storedLink = await db.telegramLinkToken.findUniqueOrThrow({
      where: { id: link.id },
    });
    expect(storedLink.tokenHash).not.toBe(startToken);
    expect(storedLink.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(
      TelegramLinkStatusSchema.parse(
        (await request(url).get(`${linkPath}/${link.id}`).set(auth).expect(200))
          .body,
      ),
    ).toEqual({ state: 'pending', channelId: null });
    await request(url)
      .post(path)
      .set(auth)
      .send({ email: 'not-an-email' })
      .expect(400);
    const input = { email: 'owner@example.com' };
    const created = EmailChannelSchema.parse(
      (await request(url).post(path).set(auth).send(input).expect(201)).body,
    );
    const telegramChannel = await db.notificationChannel.create({
      data: {
        projectId: project.id,
        ownerId,
        type: 'telegram',
        settings: { chatId: '123456' },
        verifiedAt: new Date(),
      },
    });
    const allChannels = z
      .array(z.union([EmailChannelSchema, TelegramChannelSchema]))
      .parse((await request(url).get(path).set(auth).expect(200)).body);
    expect(allChannels).toHaveLength(2);
    expect(allChannels).toEqual(
      expect.arrayContaining([
        created,
        expect.objectContaining({ id: telegramChannel.id }),
      ]),
    );
    await db.telegramLinkToken.update({
      where: { id: link.id },
      data: { usedAt: new Date(), channelId: telegramChannel.id },
    });
    expect(
      TelegramLinkStatusSchema.parse(
        (await request(url).get(`${linkPath}/${link.id}`).set(auth).expect(200))
          .body,
      ),
    ).toEqual({ state: 'connected', channelId: telegramChannel.id });
    const expiredLink = TelegramLinkSchema.parse(
      (await request(url).post(linkPath).set(auth).expect(201)).body,
    );
    await db.telegramLinkToken.update({
      where: { id: expiredLink.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect(
      TelegramLinkStatusSchema.parse(
        (
          await request(url)
            .get(`${linkPath}/${expiredLink.id}`)
            .set(auth)
            .expect(200)
        ).body,
      ),
    ).toEqual({ state: 'expired', channelId: null });
    const item = `/api/channels/${created.id}`;
    for (const enabled of [false, true]) {
      const result = await request(url)
        .patch(item)
        .set(auth)
        .send({ enabled })
        .expect(200);
      expect(result.body).toMatchObject({
        enabled,
        disabledReason: enabled ? null : 'manual',
      });
    }
    await request(url).post(`${item}/test`).set(auth).expect(202);
    const otherCredentials = { ...credentials, email: 'other@example.com' };
    await request(url)
      .post('/api/auth/register')
      .send(otherCredentials)
      .expect(201);
    const otherToken = tokenSchema.parse(
      (
        await request(url)
          .post('/api/auth/login')
          .set('X-Veylance-Request', '1')
          .send(otherCredentials)
          .expect(200)
      ).body,
    ).accessToken;
    const other = { Authorization: `Bearer ${otherToken}` };
    await request(url).get(`${linkPath}/${link.id}`).set(other).expect(404);
    await request(url).post(linkPath).set(other).expect(404);
    await request(url).get(path).set(other).expect(404);
    await request(url).post(path).set(other).send(input).expect(404);
    await request(url)
      .patch(item)
      .set(other)
      .send({ enabled: false })
      .expect(404);
    await request(url).post(`${item}/test`).set(other).expect(404);
    await request(url).delete(item).set(other).expect(404);
    await request(url).delete(item).set(auth).expect(204);
    await request(url)
      .delete(`/api/channels/${telegramChannel.id}`)
      .set(auth)
      .expect(204);
    await request(url).get(path).set(auth).expect(200, []);
  });

  it('protects incident routes, paginates and acknowledges exactly once', async () => {
    if (!db) throw new Error('Test database unavailable');
    const ownerId = await register();
    const token = tokenSchema.parse((await login()).body).accessToken;
    const otherCredentials = { ...credentials, email: 'other@example.com' };
    await request(url)
      .post('/api/auth/register')
      .send(otherCredentials)
      .expect(201);
    const other = tokenSchema.parse(
      (
        await request(url)
          .post('/api/auth/login')
          .set('X-Veylance-Request', '1')
          .send(otherCredentials)
          .expect(200)
      ).body,
    ).accessToken;
    const project = await db.project.create({
      data: { ownerId, name: 'Incidents' },
    });
    const path = `/api/projects/${project.id}/incidents`;
    await request(url).get(path).expect(401);
    expect(
      (await request(url).get(path).auth(token, { type: 'bearer' }).expect(200))
        .body,
    ).toEqual({ items: [], nextCursor: null });
    await request(url).get(path).auth(other, { type: 'bearer' }).expect(404);
    const monitorId = randomUUID();
    const startedAt = new Date('2026-01-01T00:00:00.000Z');
    const closed = await db.incident.create({
      data: {
        monitorId,
        projectId: project.id,
        ownerId,
        monitorName: 'Site',
        monitorUrl: 'https://example.com',
        reason: 'status',
        startedAt,
        resolvedAt: new Date('2026-01-01T00:00:10.000Z'),
      },
    });
    const open = await db.incident.create({
      data: {
        monitorId,
        projectId: project.id,
        ownerId,
        monitorName: 'Site',
        monitorUrl: 'https://example.com',
        reason: 'status',
        startedAt,
      },
    });
    await db.incidentEvent.create({
      data: {
        incidentId: open.id,
        type: 'incident.opened',
        data: {},
        createdAt: startedAt,
      },
    });
    for (const route of [
      `/api/incidents/${open.id}`,
      `/api/incidents/${open.id}/events`,
    ]) {
      await request(url).get(route).auth(other, { type: 'bearer' }).expect(404);
    }
    expect(
      IncidentSchema.parse(
        (
          await request(url)
            .get(`/api/incidents/${open.id}`)
            .auth(token, { type: 'bearer' })
            .expect(200)
        ).body,
      ).id,
    ).toBe(open.id);
    await request(url)
      .post(`/api/incidents/${open.id}/acknowledge`)
      .auth(other, { type: 'bearer' })
      .expect(404);
    const pageSchema = createCursorPageSchema(IncidentSchema);
    const first = pageSchema.parse(
      (
        await request(url)
          .get(path)
          .query({ limit: 1 })
          .auth(token, { type: 'bearer' })
          .expect(200)
      ).body,
    );
    expect(first.nextCursor).not.toBeNull();
    const second = pageSchema.parse(
      (
        await request(url)
          .get(path)
          .query({ limit: 1, cursor: first.nextCursor })
          .auth(token, { type: 'bearer' })
          .expect(200)
      ).body,
    );
    expect(
      new Set([...first.items, ...second.items].map((item) => item.id)),
    ).toEqual(new Set([open.id, closed.id]));
    expect(second.nextCursor).toBeNull();
    const filtered = pageSchema.parse(
      (
        await request(url)
          .get(path)
          .query({ status: 'closed' })
          .auth(token, { type: 'bearer' })
          .expect(200)
      ).body,
    );
    expect(filtered.items.map((item) => item.id)).toEqual([closed.id]);
    const active = pageSchema.parse(
      (
        await request(url)
          .get(path)
          .query({ status: 'open' })
          .auth(token, { type: 'bearer' })
          .expect(200)
      ).body,
    );
    expect(active.items.map((item) => item.id)).toEqual([open.id]);
    const byMonitor = (id: string) =>
      request(url)
        .get(path)
        .query({ monitorId: id })
        .auth(token, { type: 'bearer' })
        .expect(200);
    expect(
      pageSchema.parse((await byMonitor(monitorId)).body).items,
    ).toHaveLength(2);
    expect(
      pageSchema.parse((await byMonitor(randomUUID())).body).items,
    ).toEqual([]);
    await request(url)
      .get(path)
      .query({ monitorId: 'not-a-uuid' })
      .auth(token, { type: 'bearer' })
      .expect(400);
    await request(url)
      .get(path)
      .query({ status: 'unknown' })
      .auth(token, { type: 'bearer' })
      .expect(400);
    const acknowledgements = await Promise.all(
      Array.from({ length: 3 }, () =>
        request(url)
          .post(`/api/incidents/${open.id}/acknowledge`)
          .auth(token, { type: 'bearer' })
          .expect(200),
      ),
    );
    for (const response of acknowledgements) {
      expect(IncidentSchema.parse(response.body)).toMatchObject({
        id: open.id,
        acknowledgedBy: ownerId,
      });
    }
    const timeline = z
      .array(IncidentTimelineEventSchema)
      .parse(
        (
          await request(url)
            .get(`/api/incidents/${open.id}/events`)
            .auth(token, { type: 'bearer' })
            .expect(200)
        ).body,
      );
    expect(timeline.map((item) => [item.type, item.authorId])).toEqual([
      ['incident.opened', null],
      ['incident.acknowledged', ownerId],
    ]);
    expect(
      await db.incidentEvent.count({
        where: { incidentId: open.id, type: 'incident.acknowledged' },
      }),
    ).toBe(1);
    const spec = (await request(url).get('/docs-json').expect(200)).body as {
      paths: Record<string, unknown>;
    };
    expect(spec.paths).toHaveProperty('/api/projects/{projectId}/incidents');
    expect(spec.paths).toHaveProperty('/api/incidents/{id}');
    expect(spec.paths).toHaveProperty('/api/incidents/{id}/events');
    expect(spec.paths).toHaveProperty('/api/incidents/{id}/acknowledge');
  });

  it('does not expose Bull Board in production and protects it in development', async () => {
    for (const mode of ['production', 'development'] as const) {
      const boardApp = await createApp(
        {
          ...env,
          NODE_ENV: mode,
          BULL_BOARD_USER: 'board',
          BULL_BOARD_PASSWORD: 'local-password',
        },
        createLogger('silent'),
      );
      try {
        await boardApp.init();
        const server = boardApp.getHttpServer();
        if (mode === 'production') {
          await request(server).get('/admin/queues').expect(404);
          await request(server).get('/admin/queues/api/queues').expect(404);
        } else {
          await request(server).get('/admin/queues').expect(401);
          await request(server)
            .get('/admin/queues')
            .auth('board', 'wrong')
            .expect(401);
          await request(server)
            .get('/admin/queues')
            .auth('board', 'local-password')
            .expect(200);
          await request(server)
            .get('/admin/queues/api/queues')
            .auth('board', 'local-password')
            .expect(200);
        }
      } finally {
        await boardApp.close();
      }
    }
  });

  async function login(): Promise<Response> {
    return request(url)
      .post('/api/auth/login')
      .set('X-Veylance-Request', '1')
      .send(credentials)
      .expect(200);
  }

  function refresh(cookie: string) {
    return request(url)
      .post('/api/auth/refresh')
      .set('X-Veylance-Request', '1')
      .set('Cookie', cookie);
  }

  it('revokes the entire family when a rotated refresh token is reused', async () => {
    await register();
    const original = refreshCookie(await login());
    const rotated = refreshCookie(await refresh(original).expect(200));
    expect(rotated).not.toBe(original);
    await refresh(original).expect(401);
    await refresh(rotated).expect(401);
  });

  it('requires an access token for me and verifies the token with JWKS', async () => {
    const id = await register();
    const token = tokenSchema.parse((await login()).body).accessToken;
    await request(url).get('/api/auth/me').expect(401);
    const me = await request(url)
      .get('/api/auth/me')
      .auth(token, { type: 'bearer' })
      .expect(200);
    expect(UserSchema.parse(me.body).id).toBe(id);
    const jwks = await request(url).get('/.well-known/jwks.json').expect(200);
    const keySet = z
      .object({
        keys: z.array(
          z.object({ kid: z.string(), kty: z.string() }).passthrough(),
        ),
      })
      .parse(jwks.body);
    const verified = await jwtVerify(
      token,
      createLocalJWKSet(keySet as JSONWebKeySet),
      {
        algorithms: ['ES256'],
        issuer: 'veylance',
        audience: 'veylance-api',
      },
    );
    expect(verified.payload.sub).toBe(id);
    expect(verified.protectedHeader.kid).toBe('e2e');
  });

  it('revokes a session on logout', async () => {
    await register();
    const cookie = refreshCookie(await login());
    await request(url)
      .post('/api/auth/logout')
      .set('X-Veylance-Request', '1')
      .set('Cookie', cookie)
      .expect(204);
    await refresh(cookie).expect(401);
  });

  it('revokes both sessions on logout-all', async () => {
    await register();
    const first = await login();
    const second = await login();
    const token = tokenSchema.parse(first.body).accessToken;
    await request(url)
      .post('/api/auth/logout-all')
      .set('X-Veylance-Request', '1')
      .auth(token, { type: 'bearer' })
      .expect(204);
    await refresh(refreshCookie(first)).expect(401);
    await refresh(refreshCookie(second)).expect(401);
  });

  it('limits repeated login attempts', async () => {
    for (let i = 0; i < 3; i++) {
      await request(url)
        .post('/api/auth/login')
        .set('X-Veylance-Request', '1')
        .send(credentials)
        .expect(401);
    }
    const response = await request(url)
      .post('/api/auth/login')
      .set('X-Veylance-Request', '1')
      .send(credentials)
      .expect(429);
    expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('keeps ownership projections transactional before any checks', async () => {
    if (!db) throw new Error('Test database unavailable');
    const ownerId = randomUUID();
    const otherOwnerId = randomUUID();
    const project = await db.project.create({
      data: { ownerId, name: 'Project' },
    });
    const otherProject = await db.project.create({
      data: { ownerId: otherOwnerId, name: 'Other' },
    });
    const monitor = await db.monitor.create({
      data: {
        projectId: project.id,
        name: 'Site',
        url: 'https://example.com',
        method: 'GET',
        intervalSeconds: 30,
        timeoutSeconds: 10,
        expectedStatusCodes: [200],
        headers: {},
      },
    });
    expect(
      await db.monitorState.count({ where: { monitorId: monitor.id } }),
    ).toBe(0);
    expect(
      await db.monitoringProjectOwnership.findUnique({
        where: { projectId: project.id },
      }),
    ).toEqual({ projectId: project.id, ownerId });
    expect(
      await db.incidentProjectOwnership.findUnique({
        where: { projectId: project.id },
      }),
    ).toEqual({ projectId: project.id, ownerId });
    expect(
      await db.monitoringMonitorOwnership.findUnique({
        where: { monitorId: monitor.id },
      }),
    ).toEqual({ monitorId: monitor.id, projectId: project.id });

    await expect(
      db.$transaction(async (tx) => {
        await tx.project.update({
          where: { id: project.id },
          data: { ownerId: otherOwnerId },
        });
        await tx.monitor.delete({ where: { id: monitor.id } });
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    expect(
      await db.monitoringProjectOwnership.findUnique({
        where: { projectId: project.id },
      }),
    ).toEqual({ projectId: project.id, ownerId });
    expect(
      await db.incidentProjectOwnership.findUnique({
        where: { projectId: project.id },
      }),
    ).toEqual({ projectId: project.id, ownerId });
    expect(
      await db.monitoringMonitorOwnership.findUnique({
        where: { monitorId: monitor.id },
      }),
    ).not.toBeNull();

    await db.project.update({
      where: { id: project.id },
      data: { ownerId: otherOwnerId },
    });
    await db.monitor.update({
      where: { id: monitor.id },
      data: { projectId: otherProject.id },
    });
    expect(
      await db.monitoringProjectOwnership.findUnique({
        where: { projectId: project.id },
      }),
    ).toEqual({ projectId: project.id, ownerId: otherOwnerId });
    expect(
      await db.incidentProjectOwnership.findUnique({
        where: { projectId: project.id },
      }),
    ).toEqual({ projectId: project.id, ownerId: otherOwnerId });
    expect(
      await db.monitoringMonitorOwnership.findUnique({
        where: { monitorId: monitor.id },
      }),
    ).toEqual({ monitorId: monitor.id, projectId: otherProject.id });
    await db.project.delete({ where: { id: otherProject.id } });
    expect(
      await db.monitoringProjectOwnership.findUnique({
        where: { projectId: otherProject.id },
      }),
    ).toBeNull();
    expect(
      await db.incidentProjectOwnership.findUnique({
        where: { projectId: otherProject.id },
      }),
    ).toBeNull();
    expect(
      await db.monitoringMonitorOwnership.findUnique({
        where: { monitorId: monitor.id },
      }),
    ).toBeNull();
    await db.$executeRaw`TRUNCATE TABLE projects.projects CASCADE`;
    expect(await db.monitoringProjectOwnership.count()).toBe(0);
    expect(await db.monitoringMonitorOwnership.count()).toBe(0);
    expect(await db.incidentProjectOwnership.count()).toBe(0);
  });

  it('returns exact statistics and empty buckets only to the monitor owner', async () => {
    if (!db) throw new Error('Test database unavailable');
    const ownerId = await register();
    const token = tokenSchema.parse((await login()).body).accessToken;
    const otherCredentials = {
      ...credentials,
      email: 'stats-other@example.com',
    };
    await request(url)
      .post('/api/auth/register')
      .send(otherCredentials)
      .expect(201);
    const otherToken = tokenSchema.parse(
      (
        await request(url)
          .post('/api/auth/login')
          .set('X-Veylance-Request', '1')
          .send(otherCredentials)
          .expect(200)
      ).body,
    ).accessToken;
    const project = await db.project.create({
      data: { ownerId, name: 'Statistics' },
    });
    const monitor = await db.monitor.create({
      data: {
        projectId: project.id,
        name: 'Site',
        url: 'https://example.com',
        method: 'GET',
        intervalSeconds: 30,
        timeoutSeconds: 10,
        expectedStatusCodes: [200],
        headers: {},
      },
    });
    const path = `/api/monitors/${monitor.id}/stats`;
    const empty = MonitorStatsSchema.parse(
      (await request(url).get(path).auth(token, { type: 'bearer' }).expect(200))
        .body,
    );
    expect(empty.range).toBe('24h');
    expect(empty.points).toHaveLength(24);
    expect(empty.summary).toEqual({
      checks: 0,
      uptimePercent: null,
      avgLatencyMs: null,
      p95LatencyMs: null,
    });
    const now = Date.now();
    await db.checkResult.createMany({
      data: [
        { hours: 2, status: 'up', latency: 10 },
        { hours: 2, status: 'degraded', latency: 20 },
        { hours: 3, status: 'down', latency: 40 },
        { hours: 29, status: 'up', latency: 90 },
        { hours: 200, status: 'down', latency: 400 },
      ].map(({ hours, status, latency }, index) => ({
        monitorId: monitor.id,
        checkedAt: new Date(now - hours * 3_600_000 - index * 1_000),
        status,
        dnsMs: 1,
        totalMs: latency,
      })),
    });
    const pending = MonitorStatsSchema.parse(
      (await request(url).get(path).auth(token, { type: 'bearer' }).expect(200))
        .body,
    );
    expect(pending.summary.checks).toBe(0);
    await db.$executeRaw`
      CALL refresh_continuous_aggregate(
        'monitoring.check_results_hourly_distribution', ${new Date(now - 210 * 3_600_000)}::timestamptz,
        time_bucket(INTERVAL '1 hour', now()) + INTERVAL '1 hour'
      )
    `;
    await request(url).get(path).expect(401);
    await request(url)
      .get(path)
      .auth(otherToken, { type: 'bearer' })
      .expect(404);
    await request(url)
      .get(path)
      .query({ range: 'invalid' })
      .auth(token, { type: 'bearer' })
      .expect(400);

    for (const [range, count] of [
      ['24h', 24],
      ['7d', 168],
      ['30d', 720],
    ] as const) {
      const response = await request(url)
        .get(path)
        .query({ range })
        .auth(token, { type: 'bearer' })
        .expect(200);
      const stats = MonitorStatsSchema.parse(response.body);
      expect(stats.points).toHaveLength(count);
      expect(stats.points.some((point) => point.checks === 0)).toBe(true);
      expect(stats.points.find((point) => point.checks === 0)).toMatchObject({
        uptimePercent: null,
        avgLatencyMs: null,
        p95LatencyMs: null,
      });
      const [direct] = await db.$queryRaw<
        { checks: number; available: number; average: number; p95: number }[]
      >`
        SELECT count(*)::float8 AS checks,
               count(*) FILTER (WHERE status IN ('up', 'degraded'))::float8 AS available,
               avg(total_ms) AS average,
               percentile_cont(0.95) WITHIN GROUP (ORDER BY total_ms) AS p95
        FROM monitoring.check_results
        WHERE monitor_id = ${monitor.id}::uuid
          AND checked_at >= ${new Date(stats.from)} AND checked_at < ${new Date(stats.to)}
      `;
      expect(direct).toBeDefined();
      expect(stats.summary.checks).toBe(direct!.checks);
      expect(stats.summary.uptimePercent).toBeCloseTo(
        (100 * direct!.available) / direct!.checks,
      );
      expect(stats.summary.avgLatencyMs).toBeCloseTo(direct!.average);
      expect(stats.summary.p95LatencyMs).toBeCloseTo(direct!.p95);
    }
  });

  it('refuses the demo seed in production and without confirmation', async () => {
    if (!db || !postgres) throw new Error('Test database unavailable');
    const ownerId = await register();
    const script = fileURLToPath(
      new URL('../../../packages/db/scripts/seed-demo.mjs', import.meta.url),
    );
    for (const [nodeEnv, input, message] of [
      ['production', 'SEED\n', 'disabled in production'],
      ['test', 'NO\n', 'not confirmed'],
    ] as const) {
      const result = spawnSync(process.execPath, [script, ownerId], {
        input,
        encoding: 'utf8',
        env: {
          ...process.env,
          DATABASE_URL: postgres.getConnectionUri(),
          NODE_ENV: nodeEnv,
        },
      });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(message);
    }
    expect(await db.project.count()).toBe(0);
  });

  it.skipIf(process.env.VEYLANCE_STATS_BENCHMARK !== '1')(
    'measures statistics against the demo seed',
    async () => {
      if (!db || !postgres) throw new Error('Test database unavailable');
      const ownerId = await register();
      const token = tokenSchema.parse((await login()).body).accessToken;
      const seed = spawn(
        process.execPath,
        [
          fileURLToPath(
            new URL(
              '../../../packages/db/scripts/seed-demo.mjs',
              import.meta.url,
            ),
          ),
          ownerId,
        ],
        {
          env: {
            ...process.env,
            DATABASE_URL: postgres.getConnectionUri(),
            NODE_ENV: 'test',
          },
          stdio: ['pipe', 'pipe', 'pipe'],
        },
      );
      let output = '';
      seed.stdout.setEncoding('utf8').on('data', (data: string) => {
        output += data;
      });
      seed.stderr.setEncoding('utf8').on('data', (data: string) => {
        output += data;
      });
      seed.stdin.end('SEED\n');
      const [code] = (await once(seed, 'close')) as [number | null];
      if (code !== 0) throw new Error(`Demo seed failed: ${output}`);
      const project = await db.project.findFirstOrThrow({
        where: { ownerId, name: 'Demo statistics' },
        include: { monitors: true },
      });
      const monitor = project.monitors[0];
      if (!monitor) throw new Error('Demo monitor missing');
      const times: number[] = [];
      for (let index = 0; index < 7; index += 1) {
        const start = performance.now();
        const response = await request(url)
          .get(`/api/monitors/${monitor.id}/stats?range=30d`)
          .auth(token, { type: 'bearer' })
          .expect(200);
        const elapsed = performance.now() - start;
        const stats = MonitorStatsSchema.parse(response.body);
        expect(stats.summary.checks).toBeGreaterThan(80_000);
        if (index > 0) times.push(elapsed);
      }
      console.info('Demo seed stats HTTP times (ms):', times);
      expect(Math.max(...times)).toBeLessThan(100);
    },
    180_000,
  );

  it('reads confirmed statuses and paginates history only for the current owner', async () => {
    if (!db) throw new Error('Test database unavailable');
    const ownerId = await register();
    const token = tokenSchema.parse((await login()).body).accessToken;
    const otherCredentials = { ...credentials, email: 'other@example.com' };
    const otherId = UserSchema.parse(
      (
        await request(url)
          .post('/api/auth/register')
          .send(otherCredentials)
          .expect(201)
      ).body,
    ).id;
    const otherToken = tokenSchema.parse(
      (
        await request(url)
          .post('/api/auth/login')
          .set('X-Veylance-Request', '1')
          .send(otherCredentials)
          .expect(200)
      ).body,
    ).accessToken;
    const project = await db.project.create({
      data: { ownerId, name: 'History' },
    });
    const statuses = `/api/projects/${project.id}/monitor-statuses`;
    expect(
      (
        await request(url)
          .get(statuses)
          .auth(token, { type: 'bearer' })
          .expect(200)
      ).body,
    ).toEqual([]);
    const monitor = await db.monitor.create({
      data: {
        projectId: project.id,
        name: 'Site',
        url: 'https://example.com',
        method: 'GET',
        intervalSeconds: 30,
        timeoutSeconds: 10,
        expectedStatusCodes: [200],
        headers: {},
      },
    });
    const history = `/api/monitors/${monitor.id}/checks`;
    const certificates = `/api/projects/${project.id}/ssl-certificates`;
    await db.sslCertificate.create({
      data: {
        monitorId: monitor.id,
        origin: 'https://example.com',
        checkedAt: new Date(),
        validTo: new Date(Date.now() + 14 * 86_400_000),
        altNames: [],
        issuer: { CN: 'Test issuer' },
        trustError: 'SELF_SIGNED_CERT',
      },
    });
    await request(url).get(certificates).expect(401);
    await request(url)
      .get(certificates)
      .auth(otherToken, { type: 'bearer' })
      .expect(404);
    expect(
      (
        await request(url)
          .get(certificates)
          .auth(token, { type: 'bearer' })
          .expect(200)
      ).body,
    ).toMatchObject([
      {
        monitorId: monitor.id,
        issuer: { CN: 'Test issuer' },
        daysRemaining: 14,
        expired: false,
        trustError: 'SELF_SIGNED_CERT',
      },
    ]);
    await request(url).get(statuses).expect(401);
    await request(url)
      .get(statuses)
      .auth(otherToken, { type: 'bearer' })
      .expect(404);
    await request(url)
      .get(history)
      .auth(otherToken, { type: 'bearer' })
      .expect(404);
    expect(
      (
        await request(url)
          .get(statuses)
          .auth(token, { type: 'bearer' })
          .expect(200)
      ).body,
    ).toEqual([]);
    expect(
      (
        await request(url)
          .get(history)
          .auth(token, { type: 'bearer' })
          .expect(200)
      ).body,
    ).toEqual({ items: [], nextCursor: null });
    const dates = Array.from(
      { length: 43 },
      (_, index) => new Date(Date.UTC(2026, 0, 1, 0, 0, index)),
    );
    await db.checkResult.createMany({
      data: dates.map((checkedAt, index) => ({
        monitorId: monitor.id,
        checkedAt,
        status: index === 41 ? 'down' : 'up',
        reason: index === 41 ? 'timeout' : null,
        statusCode: index === 41 ? null : 200,
        dnsMs: 1,
        tcpMs: 2,
        tlsMs: null,
        ttfbMs: 3,
        totalMs: 6,
        error: index === 41 ? 'timeout' : null,
        isRecheck: index === 41,
      })),
    });
    await db.monitorState.create({
      data: {
        monitorId: monitor.id,
        projectId: project.id,
        ownerId,
        status: 'down',
        checkedAt: dates[41]!,
        duration: 6,
      },
    });
    const statusResponse = await request(url)
      .get(statuses)
      .auth(token, { type: 'bearer' })
      .expect(200);
    expect(
      z.array(CurrentMonitorStatusSchema).parse(statusResponse.body),
    ).toEqual([
      {
        monitorId: monitor.id,
        status: 'down',
        reason: 'timeout',
        checkedAt: dates[41]!.toISOString(),
        duration: 6,
      },
    ]);
    const pageSchema = createCursorPageSchema(CheckHistoryItemSchema);
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const response = await request(url)
        .get(history)
        .auth(token, { type: 'bearer' })
        .query({ limit: 10, ...(cursor ? { cursor } : {}) })
        .expect(200);
      const page = pageSchema.parse(response.body);
      seen.push(...page.items.map((item) => item.checkedAt));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toEqual(dates.map((date) => date.toISOString()).reverse());
    const plan = await db.$queryRaw<unknown[]>`
      EXPLAIN (FORMAT JSON)
      SELECT r.* FROM monitoring.monitor_ownership m
      JOIN monitoring.project_ownership p ON p.project_id = m.project_id
      LEFT JOIN LATERAL (
        SELECT * FROM monitoring.check_results c
        WHERE c.monitor_id = m.monitor_id
          AND (${dates[40]}::timestamptz IS NULL OR c.checked_at < ${dates[40]}::timestamptz)
        ORDER BY c.checked_at DESC LIMIT 11
      ) r ON true
      WHERE m.monitor_id = ${monitor.id}::uuid AND p.owner_id = ${ownerId}::uuid
      ORDER BY r.checked_at DESC NULLS LAST
    `;
    expect(JSON.stringify(plan)).toContain('check_results_pkey');
    await request(url)
      .get(history)
      .auth(token, { type: 'bearer' })
      .query({ cursor: 'bad' })
      .expect(400);

    await db.project.update({
      where: { id: project.id },
      data: { ownerId: otherId },
    });
    await request(url)
      .get(statuses)
      .auth(token, { type: 'bearer' })
      .expect(404);
    await request(url).get(history).auth(token, { type: 'bearer' }).expect(404);
    await request(url)
      .get(statuses)
      .auth(otherToken, { type: 'bearer' })
      .expect(200);
    await request(url)
      .get(history)
      .auth(otherToken, { type: 'bearer' })
      .expect(200);
    await db.monitor.delete({ where: { id: monitor.id } });
    await request(url)
      .get(history)
      .auth(otherToken, { type: 'bearer' })
      .expect(404);
    expect(
      (
        await request(url)
          .get(statuses)
          .auth(otherToken, { type: 'bearer' })
          .expect(200)
      ).body,
    ).toEqual([]);
    await db.project.delete({ where: { id: project.id } });
    await request(url)
      .get(statuses)
      .auth(otherToken, { type: 'bearer' })
      .expect(404);
  });

  it('isolates CRUD and paginates 50 projects with identical creation times', async () => {
    const ownerId = await register();
    const ownerToken = tokenSchema.parse((await login()).body).accessToken;
    const otherCredentials = { ...credentials, email: 'other@example.com' };
    await request(url)
      .post('/api/auth/register')
      .send(otherCredentials)
      .expect(201);
    const otherLogin = await request(url)
      .post('/api/auth/login')
      .set('X-Veylance-Request', '1')
      .send(otherCredentials)
      .expect(200);
    const otherToken = tokenSchema.parse(otherLogin.body).accessToken;
    await request(url).get('/api/projects').expect(401);
    const created = await request(url)
      .post('/api/projects')
      .auth(ownerToken, { type: 'bearer' })
      .send({ name: ' Project ' })
      .expect(201);
    const project = ProjectSchema.parse(created.body);
    expect(project.name).toBe('Project');
    for (const method of ['get', 'patch', 'delete'] as const) {
      let req = request(url)
        [method](`/api/projects/${project.id}`)
        .auth(otherToken, { type: 'bearer' });
      if (method === 'patch') req = req.send({ name: 'stolen' });
      await req.expect(404);
    }
    await request(url)
      .get(`/api/projects/${project.id}`)
      .auth(ownerToken, { type: 'bearer' })
      .expect(200);
    await request(url)
      .patch(`/api/projects/${project.id}`)
      .auth(ownerToken, { type: 'bearer' })
      .send({ name: 'Changed' })
      .expect(200);
    await request(url)
      .delete(`/api/projects/${project.id}`)
      .auth(ownerToken, { type: 'bearer' })
      .expect(204);
    if (!db) throw new Error('Test database unavailable');
    await db.project.createMany({
      data: Array.from({ length: 50 }, (_, index) => ({
        ownerId,
        name: `Project ${index}`,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
      })),
    });

    const pageSchema = createCursorPageSchema(ProjectSchema);
    const ids: string[] = [];
    let cursor: string | null = null;
    const counts: number[] = [];
    do {
      const response = await request(url)
        .get('/api/projects')
        .auth(ownerToken, { type: 'bearer' })
        .query({ limit: 20, ...(cursor ? { cursor } : {}) })
        .expect(200);
      const page = pageSchema.parse(response.body);
      counts.push(page.items.length);
      ids.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(counts).toEqual([20, 20, 10]);
    expect(new Set(ids).size).toBe(50);
    await request(url)
      .get('/api/projects')
      .auth(otherToken, { type: 'bearer' })
      .expect(200)
      .expect(({ body }) =>
        expect(pageSchema.parse(body).items).toHaveLength(0),
      );
    await request(url)
      .get('/api/projects')
      .auth(ownerToken, { type: 'bearer' })
      .query({ cursor: 'bad' })
      .expect(400);
    const spec = await request(url).get('/docs-json').expect(200);
    const paths = z
      .object({ paths: z.record(z.string(), z.unknown()) })
      .parse(spec.body).paths;
    expect(paths['/api/projects']).toHaveProperty('post');
    expect(paths['/api/projects/{id}']).toHaveProperty('delete');
    expect(paths['/api/projects/{projectId}/monitors']).toHaveProperty('post');
    expect(paths['/api/monitors/{id}/pause']).toHaveProperty('post');
    expect(paths['/api/projects/{projectId}/monitor-statuses']).toHaveProperty(
      'get',
    );
    expect(paths['/api/monitors/{id}/checks']).toHaveProperty('get');
    expect(paths['/api/monitors/{id}/stats']).toHaveProperty('get');
    await request(url).get('/docs').expect(200);
  });

  it('enforces monitor ownership, validation, status and concurrent user limits', async () => {
    const ownerId = await register();
    const token = tokenSchema.parse((await login()).body).accessToken;
    const otherCredentials = { ...credentials, email: 'other@example.com' };
    await request(url)
      .post('/api/auth/register')
      .send(otherCredentials)
      .expect(201);
    const otherLogin = await request(url)
      .post('/api/auth/login')
      .set('X-Veylance-Request', '1')
      .send(otherCredentials)
      .expect(200);
    const other = tokenSchema.parse(otherLogin.body).accessToken;
    const project = ProjectSchema.parse(
      (
        await request(url)
          .post('/api/projects')
          .auth(token, { type: 'bearer' })
          .send({ name: 'Monitors' })
          .expect(201)
      ).body,
    );
    const input = {
      name: 'Site',
      url: 'https://example.com',
      method: 'GET',
      intervalSeconds: 30,
      timeoutSeconds: 10,
      expectedStatusCodes: [200],
      headers: { authorization: 'private-test-token' },
      body: null,
      keyword: null,
    };
    const path = `/api/projects/${project.id}/monitors`;
    for (const invalid of [
      { url: 'ftp://example.com' },
      { intervalSeconds: 29 },
    ]) {
      const response = await request(url)
        .post(path)
        .auth(token, { type: 'bearer' })
        .send({ ...input, ...invalid })
        .expect(400);
      expect(ErrorResponseSchema.parse(response.body).details?.[0]?.path).toBe(
        Object.keys(invalid)[0],
      );
    }
    await request(url)
      .post(path)
      .auth(other, { type: 'bearer' })
      .send(input)
      .expect(404);
    await request(url).get(path).auth(other, { type: 'bearer' }).expect(404);
    const first = MonitorSchema.parse(
      (
        await request(url)
          .post(path)
          .auth(token, { type: 'bearer' })
          .set('x-correlation-id', 'monitor-create-test')
          .send(input)
          .expect(201)
      ).body,
    );
    const createdEvent = MonitorEventSchema.parse(events[0]);
    expect(createdEvent).toMatchObject({
      type: EVENT_NAMES.MONITOR_CREATED,
      correlationId: 'monitor-create-test',
      payload: { ownerId, monitor: first },
    });
    const checks = app!.get<Queue<CheckJob>>(CHECKS_QUEUE);
    expect(await checks.getJobScheduler(first.id)).toMatchObject({
      every: 30000,
      name: 'check',
      template: {
        data: { monitor: first, correlationId: 'monitor-create-test' },
      },
    });
    await app!.get(SchedulerService).handle(createdEvent);
    expect(await checks.getJobSchedulersCount()).toBe(1);
    const parallel = await Promise.all(
      [0, 1].map(() =>
        request(url).post(path).auth(token, { type: 'bearer' }).send(input),
      ),
    );
    expect(parallel.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(
      ErrorResponseSchema.parse(parallel.find((r) => r.status === 409)?.body)
        .code,
    ).toBe('MONITOR_LIMIT_EXCEEDED');
    await request(url)
      .post(path)
      .auth(token, { type: 'bearer' })
      .send(input)
      .expect(409)
      .expect(({ body }) =>
        expect(ErrorResponseSchema.parse(body).code).toBe(
          'MONITOR_LIMIT_EXCEEDED',
        ),
      );
    const anotherProject = ProjectSchema.parse(
      (
        await request(url)
          .post('/api/projects')
          .auth(token, { type: 'bearer' })
          .send({ name: 'Another project' })
          .expect(201)
      ).body,
    );
    await request(url)
      .post(`/api/projects/${anotherProject.id}/monitors`)
      .auth(token, { type: 'bearer' })
      .send(input)
      .expect(409);
    for (const method of ['get', 'patch', 'delete'] as const) {
      let req = request(url)
        [method](`/api/monitors/${first.id}`)
        .auth(other, { type: 'bearer' });
      if (method === 'patch') req = req.send({ name: 'stolen' });
      await req.expect(404);
    }
    for (const action of ['pause', 'resume']) {
      await request(url)
        .post(`/api/monitors/${first.id}/${action}`)
        .auth(other, { type: 'bearer' })
        .expect(404);
    }
    await request(url)
      .patch(`/api/monitors/${first.id}`)
      .auth(token, { type: 'bearer' })
      .send({ timeoutSeconds: 30 })
      .expect(400);
    const changed = await request(url)
      .patch(`/api/monitors/${first.id}`)
      .auth(token, { type: 'bearer' })
      .send({ name: 'Updated', intervalSeconds: 60 })
      .expect(200);
    expect(MonitorSchema.parse(changed.body).name).toBe('Updated');
    expect(await checks.getJobScheduler(first.id)).toMatchObject({
      every: 60000,
      template: { data: { monitor: { name: 'Updated', intervalSeconds: 60 } } },
    });
    const firstPage = createCursorPageSchema(MonitorSchema).parse(
      (
        await request(url)
          .get(path)
          .auth(token, { type: 'bearer' })
          .query({ limit: 1 })
          .expect(200)
      ).body,
    );
    expect(firstPage.nextCursor).not.toBeNull();
    const secondPage = createCursorPageSchema(MonitorSchema).parse(
      (
        await request(url)
          .get(path)
          .auth(token, { type: 'bearer' })
          .query({ limit: 1, cursor: firstPage.nextCursor })
          .expect(200)
      ).body,
    );
    expect(secondPage.items[0]?.id).not.toBe(firstPage.items[0]?.id);
    expect(secondPage.nextCursor).toBeNull();
    let updatedAt: string | undefined;
    for (let i = 0; i < 2; i++) {
      const paused = await request(url)
        .post(`/api/monitors/${first.id}/pause`)
        .auth(token, { type: 'bearer' })
        .expect(200);
      const monitor = MonitorSchema.parse(paused.body);
      expect(monitor.enabled).toBe(false);
      if (updatedAt) expect(monitor.updatedAt).toBe(updatedAt);
      updatedAt = monitor.updatedAt;
    }
    expect(await checks.getJobScheduler(first.id)).toBeUndefined();
    const pausedPage = createCursorPageSchema(MonitorSchema).parse(
      (
        await request(url)
          .get(path)
          .auth(token, { type: 'bearer' })
          .query({ status: 'paused' })
          .expect(200)
      ).body,
    );
    expect(pausedPage.items.map((monitor) => monitor.id)).toEqual([first.id]);
    const activePage = createCursorPageSchema(MonitorSchema).parse(
      (
        await request(url)
          .get(path)
          .auth(token, { type: 'bearer' })
          .query({ status: 'active', limit: 1 })
          .expect(200)
      ).body,
    );
    expect(activePage.items).toHaveLength(1);
    const resumed = await request(url)
      .post(`/api/monitors/${first.id}/resume`)
      .auth(token, { type: 'bearer' })
      .expect(200);
    expect(MonitorSchema.parse(resumed.body).enabled).toBe(true);
    expect(await checks.getJobScheduler(first.id)).toMatchObject({
      every: 60000,
    });
    const beforeDelete = events.length;
    await request(url)
      .delete(`/api/monitors/${first.id}`)
      .auth(other, { type: 'bearer' })
      .expect(404);
    expect(events).toHaveLength(beforeDelete);
    await request(url)
      .delete(`/api/monitors/${first.id}`)
      .auth(token, { type: 'bearer' })
      .expect(204);
    expect(await checks.getJobScheduler(first.id)).toBeUndefined();
    await request(url)
      .delete(`/api/projects/${project.id}`)
      .auth(token, { type: 'bearer' })
      .expect(204);
    await request(url)
      .get(`/api/monitors/${first.id}`)
      .auth(token, { type: 'bearer' })
      .expect(404);
    const parsedEvents = events.map((event) => MonitorEventSchema.parse(event));
    expect(parsedEvents.map((event) => event.type)).toEqual([
      EVENT_NAMES.MONITOR_CREATED,
      EVENT_NAMES.MONITOR_CREATED,
      EVENT_NAMES.MONITOR_UPDATED,
      EVENT_NAMES.MONITOR_UPDATED,
      EVENT_NAMES.MONITOR_UPDATED,
      EVENT_NAMES.MONITOR_DELETED,
      EVENT_NAMES.MONITOR_DELETED,
    ]);
    expect(parsedEvents[2]).toMatchObject({
      payload: {
        monitor: {
          id: first.id,
          name: 'Updated',
          intervalSeconds: 60,
          enabled: true,
          headers: input.headers,
        },
      },
    });
    expect(parsedEvents[3]).toMatchObject({
      payload: { monitor: { id: first.id, enabled: false } },
    });
    expect(parsedEvents[4]).toMatchObject({
      payload: { monitor: { id: first.id, enabled: true } },
    });
    expect(new Set(parsedEvents.map((event) => event.eventId)).size).toBe(
      parsedEvents.length,
    );
    expect(parsedEvents[5]).toMatchObject({
      payload: { monitorId: first.id, projectId: project.id },
    });
    expect(parsedEvents[6]).toMatchObject({
      payload: {
        monitorId:
          secondPage.items[0]?.id === first.id
            ? firstPage.items[0]?.id
            : secondPage.items[0]?.id,
        projectId: project.id,
      },
    });
  });

  it('publishes a deletion for every monitor when a project is deleted', async () => {
    const ownerId = await register();
    const token = tokenSchema.parse((await login()).body).accessToken;
    const project = ProjectSchema.parse(
      (
        await request(url)
          .post('/api/projects')
          .auth(token, { type: 'bearer' })
          .send({ name: 'Cascade' })
          .expect(201)
      ).body,
    );
    const ids: string[] = [];
    for (const name of ['First', 'Second']) {
      const response = await request(url)
        .post(`/api/projects/${project.id}/monitors`)
        .auth(token, { type: 'bearer' })
        .send({
          name,
          url: 'https://example.com',
          method: 'GET',
          intervalSeconds: 30,
          timeoutSeconds: 10,
          expectedStatusCodes: [200],
          headers: {},
          body: null,
          keyword: null,
        })
        .expect(201);
      ids.push(MonitorSchema.parse(response.body).id);
    }
    events.length = 0;
    await request(url)
      .delete(`/api/projects/${project.id}`)
      .auth(token, { type: 'bearer' })
      .set('x-correlation-id', 'cascade-request')
      .expect(204);
    const deleted = events.map((event) => MonitorEventSchema.parse(event));
    expect(deleted).toHaveLength(2);
    expect(
      deleted
        .map((event) => event.payload)
        .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    ).toEqual(
      ids
        .map((monitorId) => ({ ownerId, projectId: project.id, monitorId }))
        .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    );
    expect(
      deleted.every(
        (event) =>
          event.type === EVENT_NAMES.MONITOR_DELETED &&
          event.correlationId === 'cascade-request',
      ),
    ).toBe(true);
  });

  it('runs scheduled checks through the API and worker, including lifecycle and blocked addresses', async () => {
    if (!app || !db || !postgres || !redisContainer)
      throw new Error('Test infrastructure unavailable');
    const workerPath = new URL(
      '../../worker/src/modules/checks/process-check.ts',
      import.meta.url,
    ).href;
    const envPath = new URL('../../worker/src/config/env.ts', import.meta.url)
      .href;
    const mockPath = new URL('../../mock-target/src/server.ts', import.meta.url)
      .href;
    const { processCheck } = (await import(workerPath)) as {
      processCheck: (
        job: Job<CheckJob>,
        db: PrismaClient,
        events: Queue<CheckCompleted>,
        env: object,
        checks: Queue<CheckJob>,
      ) => Promise<void>;
    };
    const { parseEnv: parseWorkerEnv } = (await import(envPath)) as {
      parseEnv: (input: Record<string, string>) => object;
    };
    const { createMockTargetServer } = (await import(mockPath)) as {
      createMockTargetServer: () => Server;
    };
    const target = createMockTargetServer();
    target.listen(0);
    await once(target, 'listening');
    const address = target.address();
    if (!address || typeof address === 'string')
      throw new Error('Missing target port');
    let targetConnections = 0;
    target.on('connection', () => targetConnections++);
    const requestHosts: string[] = [];
    const requests = channel('http.client.request.created');
    const recordRequest = (message: unknown): void => {
      if (
        typeof message === 'object' &&
        message !== null &&
        'request' in message &&
        message.request instanceof ClientRequest
      ) {
        const host = message.request.getHeader('host');
        if (typeof host === 'string') requestHosts.push(host);
      }
    };
    requests.subscribe(recordRequest);
    const redisUrl = `redis://${redisContainer.getHost()}:${redisContainer.getMappedPort(6379)}`;
    const producerConnection = createQueueConnection(redisUrl, false);
    const workerConnection = createQueueConnection(redisUrl, true);
    const checks = app.get<Queue<CheckJob>>(CHECKS_QUEUE);
    const completed = new Queue<CheckCompleted>(QUEUE_NAMES.EVENTS, {
      connection: producerConnection,
      prefix: QUEUE_PREFIX,
    });
    const workerEnv = parseWorkerEnv({
      DATABASE_URL: postgres.getConnectionUri(),
      REDIS_URL: redisUrl,
      NODE_ENV: 'test',
      SSRF_ALLOWED_HOSTS: 'localhost',
      CHECK_DEGRADED_THRESHOLD_MS: '10000',
    });
    const worker = new Worker<CheckJob>(
      QUEUE_NAMES.CHECKS,
      (job) => processCheck(job, db!, completed, workerEnv, checks),
      { connection: workerConnection, prefix: QUEUE_PREFIX },
    );
    try {
      await register();
      const token = tokenSchema.parse((await login()).body).accessToken;
      const project = ProjectSchema.parse(
        (
          await request(url)
            .post('/api/projects')
            .auth(token, { type: 'bearer' })
            .send({ name: 'Pipeline' })
            .expect(201)
        ).body,
      );
      const path = `/api/projects/${project.id}/monitors`;
      const input = {
        name: 'Pipeline',
        url: `http://localhost:${address.port}/flaky?pattern=SFS`,
        method: 'GET',
        intervalSeconds: 30,
        timeoutSeconds: 3,
        expectedStatusCodes: [200],
        headers: {},
        body: null,
        keyword: null,
      };
      await request(url)
        .post(path)
        .auth(token, { type: 'bearer' })
        .send({ ...input, intervalSeconds: 1 })
        .expect(400);
      const monitor = MonitorSchema.parse(
        (
          await request(url)
            .post(path)
            .auth(token, { type: 'bearer' })
            .set('x-correlation-id', 'pipeline-test')
            .send(input)
            .expect(201)
        ).body,
      );
      const scheduler = await checks.getJobScheduler(monitor.id);
      expect(scheduler).toMatchObject({ every: 30000 });
      if (!scheduler?.template?.data)
        throw new Error('Missing scheduler template');
      await checks.upsertJobScheduler(
        monitor.id,
        { every: 1500 },
        {
          name: 'check',
          data: scheduler.template.data,
          opts: scheduler.template.opts,
        },
      );
      await vi.waitFor(
        async () => {
          expect(
            await db!.checkResult.count({ where: { monitorId: monitor.id } }),
          ).toBeGreaterThanOrEqual(3);
          expect(
            (await completed.getWaiting()).filter(
              (job) => job.data.monitorId === monitor.id,
            ),
          ).toHaveLength(2);
        },
        { timeout: 10000, interval: 50 },
      );
      await request(url)
        .post(`/api/monitors/${monitor.id}/pause`)
        .auth(token, { type: 'bearer' })
        .expect(200);
      const results = await db.checkResult.findMany({
        where: { monitorId: monitor.id },
        orderBy: { checkedAt: 'asc' },
      });
      expect(
        results.map((result) => [
          result.status,
          result.reason,
          result.isRecheck,
        ]),
      ).toEqual([
        ['up', null, false],
        ['down', 'status', false],
        ['up', null, false],
      ]);
      const published = (await completed.getWaiting()).filter(
        (job) => job.data.monitorId === monitor.id,
      );
      expect(
        published.map((job) => [job.data.status, job.data.correlationId]),
      ).toEqual([
        ['up', 'pipeline-test'],
        ['up', 'pipeline-test'],
      ]);
      expect(requestHosts).toContain(`localhost:${address.port}`);
      expect(await checks.getJobScheduler(monitor.id)).toBeUndefined();
      await new Promise((resolve) => setTimeout(resolve, 2000));
      expect(
        await db.checkResult.count({ where: { monitorId: monitor.id } }),
      ).toBe(3);
      await request(url)
        .post(`/api/monitors/${monitor.id}/resume`)
        .auth(token, { type: 'bearer' })
        .expect(200);
      await vi.waitFor(
        async () => {
          expect(
            await db!.checkResult.count({ where: { monitorId: monitor.id } }),
          ).toBeGreaterThan(3);
        },
        { timeout: 10000, interval: 100 },
      );
      await request(url)
        .patch(`/api/monitors/${monitor.id}`)
        .auth(token, { type: 'bearer' })
        .send({ intervalSeconds: 60 })
        .expect(200);
      expect(await checks.getJobScheduler(monitor.id)).toMatchObject({
        every: 60000,
      });
      await request(url)
        .delete(`/api/monitors/${monitor.id}`)
        .auth(token, { type: 'bearer' })
        .expect(204);
      expect(await checks.getJobScheduler(monitor.id)).toBeUndefined();
      expect(
        await db.monitorState.findUnique({ where: { monitorId: monitor.id } }),
      ).toBeNull();
      expect(
        await db.monitorConfig.findUnique({ where: { monitorId: monitor.id } }),
      ).toBeNull();
      expect(
        await db.checkConfirmation.findUnique({
          where: { monitorId: monitor.id },
        }),
      ).toBeNull();

      for (const blockedUrl of [
        `http://127.0.0.1:${address.port}/ok`,
        'http://169.254.169.254/',
      ]) {
        const connectionsBefore = targetConnections;
        const blocked = MonitorSchema.parse(
          (
            await request(url)
              .post(path)
              .auth(token, { type: 'bearer' })
              .send({ ...input, url: blockedUrl })
              .expect(201)
          ).body,
        );
        await vi.waitFor(
          async () => {
            expect(
              await db!.checkResult.findMany({
                where: { monitorId: blocked.id },
              }),
            ).toMatchObject([
              { status: 'down', reason: 'ssrf', tcpMs: null, statusCode: null },
            ]);
          },
          { timeout: 10000, interval: 50 },
        );
        expect(targetConnections).toBe(connectionsBefore);
        expect(requestHosts).not.toContain(new URL(blockedUrl).host);
        await request(url)
          .delete(`/api/monitors/${blocked.id}`)
          .auth(token, { type: 'bearer' })
          .expect(204);
      }
    } finally {
      requests.unsubscribe(recordRequest);
      await worker.close();
      await completed.close();
      workerConnection.disconnect();
      producerConnection.disconnect();
      await new Promise<void>((resolve, reject) =>
        target.close((error) => (error ? reject(error) : resolve())),
      );
    }
  }, 30000);
});

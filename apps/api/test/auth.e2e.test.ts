import { execFile } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import { createPrismaClient, type PrismaClient } from '@veylance/db';
import {
  ProjectSchema,
  UserSchema,
  createCursorPageSchema,
} from '@veylance/contracts';
import { createLogger } from '@veylance/observability';
import { Redis } from 'ioredis';
import { createLocalJWKSet, jwtVerify, type JSONWebKeySet } from 'jose';
import request, { type Response } from 'supertest';
import { GenericContainer, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';

const credentials = {
  email: 'user@example.com',
  password: 'a-secure-password',
};
const tokenSchema = z.object({ accessToken: z.string() });
const execute = promisify(execFile);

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
    const env = parseEnv({
      DATABASE_URL: databaseUrl,
      REDIS_URL: redisUrl,
      JWT_PRIVATE_KEY: Buffer.from(privateKey).toString('base64'),
      JWT_KID: 'e2e',
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      RATE_LIMIT_GLOBAL: '100',
      RATE_LIMIT_AUTH_IP: '100',
      RATE_LIMIT_LOGIN_EMAIL: '3',
      SWAGGER_ENABLED: 'true',
    });
    db = createPrismaClient({ connectionString: databaseUrl });
    redis = new Redis(redisUrl);
    app = await createApp(env, createLogger('silent'));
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
    await request(url).get('/docs').expect(200);
  });
});

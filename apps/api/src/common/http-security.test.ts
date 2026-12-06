import 'reflect-metadata';
import {
  Controller,
  Module,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ThrottlerModule } from '@nestjs/throttler';
import { ErrorResponseSchema } from '@veylance/contracts';
import { createLogger } from '@veylance/observability';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseEnv } from '../config/env.js';
import { AllExceptionsFilter } from './all-exceptions.filter.js';
import { configureHttpSecurity } from './http-security.js';
import {
  AuthRateLimit,
  LoginRateLimit,
  RateLimitGuard,
  rateLimitOptions,
} from './rate-limit.js';

const env = parseEnv({
  DATABASE_URL: 'postgresql://localhost/db',
  REDIS_URL: 'redis://localhost',
  JWT_PRIVATE_KEY: 'test',
  JWT_KID: 'test',
  CORS_ORIGINS: 'https://trusted.example',
  TRUST_PROXY_HOPS: '1',
  RATE_LIMIT_GLOBAL: '100',
  RATE_LIMIT_AUTH_IP: '2',
  RATE_LIMIT_LOGIN_EMAIL: '2',
});

@Controller('auth')
class TestController {
  @Post('login')
  @AuthRateLimit()
  @LoginRateLimit()
  login(): never {
    throw new UnauthorizedException();
  }
}

@Module({
  imports: [ThrottlerModule.forRoot(rateLimitOptions(env))],
  controllers: [TestController],
  providers: [{ provide: APP_GUARD, useClass: RateLimitGuard }],
})
class TestModule {}

describe('HTTP security', () => {
  let app: NestExpressApplication;
  let url: string;

  beforeEach(async () => {
    app = await NestFactory.create<NestExpressApplication>(TestModule, {
      logger: false,
      bodyParser: false,
    });
    configureHttpSecurity(app, env);
    app.useGlobalFilters(new AllExceptionsFilter(createLogger('silent')));
    await app.listen(0, '127.0.0.1');
    const address = app.getHttpServer().address();
    if (address === null || typeof address === 'string')
      throw new Error('Expected TCP address');
    url = `http://127.0.0.1:${address.port}/auth/login`;
  });

  afterEach(async () => app.close());

  function login(
    email: string,
    ip: string,
    origin = 'https://trusted.example',
  ) {
    return fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin,
        'x-forwarded-for': ip,
      },
      body: JSON.stringify({ email, password: 'wrong-password' }),
    });
  }

  it('limits a login IP and returns a standard 429 with Retry-After', async () => {
    expect((await login('a@example.com', '192.0.2.1')).status).toBe(401);
    expect((await login('b@example.com', '192.0.2.1')).status).toBe(401);
    const response = await login('c@example.com', '192.0.2.1');
    expect(response.status).toBe(429);
    expect(Number(response.headers.get('retry-after'))).toBeGreaterThan(0);
    const body = ErrorResponseSchema.parse(await response.json());
    expect(body.code).toBe('HTTP_429');
  });

  it('limits a normalized email across IPs', async () => {
    expect((await login('User@example.com', '192.0.2.1')).status).toBe(401);
    expect((await login(' user@example.com ', '192.0.2.2')).status).toBe(401);
    expect((await login('user@example.com', '192.0.2.3')).status).toBe(429);
  });

  it('does not allow a foreign origin and sets security headers', async () => {
    const response = await login(
      'a@example.com',
      '192.0.2.1',
      'https://evil.example',
    );
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    const trusted = await login('b@example.com', '192.0.2.2');
    expect(trusted.headers.get('access-control-allow-origin')).toBe(
      'https://trusted.example',
    );
    expect(trusted.headers.get('access-control-allow-credentials')).toBe(
      'true',
    );
  });

  it('rejects request bodies above the configured limit', async () => {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'a@example.com',
        padding: 'x'.repeat(65536),
      }),
    });
    expect(response.status).toBe(413);
    expect(ErrorResponseSchema.parse(await response.json()).code).toBe(
      'HTTP_413',
    );
  });

  it('returns a standard 400 for malformed JSON', async () => {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{',
    });
    expect(response.status).toBe(400);
    expect(ErrorResponseSchema.parse(await response.json()).code).toBe(
      'HTTP_400',
    );
  });
});

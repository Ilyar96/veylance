import { Injectable, SetMetadata, type ExecutionContext } from '@nestjs/common';
import {
  ThrottlerGuard,
  type ThrottlerLimitDetail,
  type ThrottlerModuleOptions,
} from '@nestjs/throttler';
import { EmailSchema } from '@veylance/contracts';
import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import type { Env } from '../config/env.js';

const AUTH_LIMIT = 'auth-rate-limit';
const LOGIN_LIMIT = 'login-rate-limit';

export const AuthRateLimit = () => SetMetadata(AUTH_LIMIT, true);
export const LoginRateLimit = () => SetMetadata(LOGIN_LIMIT, true);

function emailFromRequest(context: ExecutionContext): string | undefined {
  const body: unknown = context.switchToHttp().getRequest<Request>().body;
  if (typeof body !== 'object' || body === null || !('email' in body))
    return undefined;
  const result = EmailSchema.safeParse(body.email);
  return result.success ? result.data : undefined;
}

export function skipAuthLimit(context: ExecutionContext): boolean {
  return !Reflect.getMetadata(AUTH_LIMIT, context.getHandler());
}

export function skipEmailLimit(context: ExecutionContext): boolean {
  return (
    !Reflect.getMetadata(LOGIN_LIMIT, context.getHandler()) ||
    emailFromRequest(context) === undefined
  );
}

export function emailTracker(
  _request: Record<string, unknown>,
  context: ExecutionContext,
): string {
  const email = emailFromRequest(context);
  if (email === undefined) throw new Error('Missing email rate limit tracker');
  return email;
}

export function rateLimitKey(
  _context: ExecutionContext,
  tracker: string,
  name: string,
): string {
  return createHash('sha256').update(`${name}:${tracker}`).digest('hex');
}

export function rateLimitOptions(env: Env): ThrottlerModuleOptions {
  const ttl = env.RATE_LIMIT_TTL_SECONDS * 1000;
  return {
    generateKey: rateLimitKey,
    throttlers: [
      { name: 'default', ttl, limit: env.RATE_LIMIT_GLOBAL },
      {
        name: 'auth',
        ttl,
        limit: env.RATE_LIMIT_AUTH_IP,
        skipIf: skipAuthLimit,
      },
      {
        name: 'email',
        ttl,
        limit: env.RATE_LIMIT_LOGIN_EMAIL,
        skipIf: skipEmailLimit,
        getTracker: emailTracker,
      },
    ],
  };
}

@Injectable()
export class RateLimitGuard extends ThrottlerGuard {
  protected override async throwThrottlingException(
    context: ExecutionContext,
    details: ThrottlerLimitDetail,
  ): Promise<void> {
    context
      .switchToHttp()
      .getResponse<Response>()
      .setHeader('Retry-After', details.timeToBlockExpire);
    return super.throwThrottlingException(context, details);
  }
}

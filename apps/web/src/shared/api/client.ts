import { ErrorResponseSchema, type ErrorResponse } from '@veylance/contracts';
import { z } from 'zod';

const TokenSchema = z.object({ accessToken: z.string().min(1) });
const csrfHeaders = { 'X-Veylance-Request': '1' };

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly response: ErrorResponse | undefined,
    public readonly retryAfter: string | null,
  ) {
    super(response?.message ?? `HTTP ${status}`);
  }
}

async function checkResponse(response: Response): Promise<Response> {
  if (response.ok) return response;
  const body: unknown = await response.json().catch(() => undefined);
  const parsed = ErrorResponseSchema.safeParse(body);
  throw new ApiError(
    response.status,
    parsed.success ? parsed.data : undefined,
    response.headers.get('Retry-After'),
  );
}

export class ApiClient {
  private token: string | null = null;
  private refreshing: Promise<void> | null = null;
  private sessionLost = false;
  private onSessionLost: () => void = () => {};

  setSessionLostHandler(handler: () => void) {
    this.onSessionLost = handler;
  }

  private async withSessionLock<T>(action: () => Promise<T>): Promise<T> {
    if (!navigator.locks) {
      throw new Error(
        'Браузер не поддерживает безопасное обновление сессии. Используйте современный браузер и HTTPS.',
      );
    }
    return navigator.locks.request('veylance-session', action);
  }

  async register(input: { email: string; password: string }): Promise<void> {
    await checkResponse(
      await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      }),
    );
  }

  async login(input: { email: string; password: string }): Promise<void> {
    await this.withSessionLock(async () => {
      const response = await checkResponse(
        await fetch('/api/auth/login', {
          method: 'POST',
          headers: { ...csrfHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        }),
      );
      this.token = TokenSchema.parse(await response.json()).accessToken;
      this.sessionLost = false;
    });
  }

  restore(): Promise<void> {
    return this.token ? Promise.resolve() : this.refresh();
  }

  async accessToken(): Promise<string> {
    await this.restore();
    if (!this.token) throw new Error('Сессия завершена. Войдите снова.');
    return this.token;
  }

  refresh(): Promise<void> {
    if (this.sessionLost) {
      return Promise.reject(new Error('Сессия завершена. Войдите снова.'));
    }
    if (!this.refreshing) {
      this.refreshing = this.withSessionLock(async () => {
        const response = await checkResponse(
          await fetch('/api/auth/refresh', {
            method: 'POST',
            headers: csrfHeaders,
          }),
        );
        this.token = TokenSchema.parse(await response.json()).accessToken;
      })
        .catch((error: unknown) => {
          this.token = null;
          this.sessionLost = true;
          this.onSessionLost();
          throw error;
        })
        .finally(() => {
          this.refreshing = null;
        });
    }
    return this.refreshing;
  }

  async request(path: string, init?: RequestInit): Promise<Response> {
    const send = (token: string | null) => {
      const headers = new Headers(init?.headers);
      if (token) headers.set('Authorization', `Bearer ${token}`);
      return fetch(path, { ...init, headers });
    };
    const usedToken = this.token;
    let response = await send(usedToken);
    if (response.status === 401) {
      if (!this.token || this.token === usedToken) await this.refresh();
      response = await send(this.token);
    }
    return checkResponse(response);
  }

  async logout(): Promise<void> {
    await this.withSessionLock(async () => {
      await checkResponse(
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: csrfHeaders,
        }),
      );
      this.token = null;
      this.sessionLost = true;
    });
  }
}

export const apiClient = new ApiClient();

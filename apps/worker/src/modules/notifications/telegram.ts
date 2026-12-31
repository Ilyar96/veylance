import { createHash, randomUUID } from 'node:crypto';
import {
  EVENT_NAMES,
  type IncidentEvent,
  type SslExpiring,
} from '@veylance/contracts';
import type { PrismaClient } from '@veylance/db';
import type {
  createLogger,
  createQueueConnection,
} from '@veylance/observability';
import { z } from 'zod';
import type { Env } from '../../config/env.js';

const LOCK_KEY = 'veylance:notifications:telegram-polling';
const LOCK_TTL_MS = 90_000;

type TelegramUpdate = {
  update_id: number;
  message?: {
    chat: { id: number | string };
    text?: string;
  };
};

const TelegramResponseSchema = z
  .object({
    ok: z.boolean(),
    result: z.unknown().optional(),
    error_code: z.number().optional(),
    description: z.string().optional(),
    parameters: z
      .object({ retry_after: z.number().positive().optional() })
      .optional(),
  })
  .passthrough();
const TelegramUpdatesSchema = z.array(
  z.object({
    update_id: z.number().int(),
    message: z
      .object({
        chat: z.object({ id: z.union([z.number(), z.string()]) }),
        text: z.string().optional(),
      })
      .optional(),
  }),
);

export class TelegramRetryableError extends Error {
  constructor(
    readonly retryAfterSeconds?: number,
    readonly code = 'TELEGRAM_NETWORK',
  ) {
    super('Telegram request can be retried');
    this.name = 'TelegramRetryableError';
  }
}

export class TelegramPermanentError extends Error {
  constructor(readonly disableChannel = false) {
    super('Telegram request cannot be retried');
    this.name = 'TelegramPermanentError';
  }
}

function isRetryableStatus(status: number) {
  return status === 408 || status === 429 || status >= 500;
}

async function telegramRequest(
  env: Env,
  method: 'getUpdates' | 'sendMessage',
  body: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<unknown> {
  if (!env.TELEGRAM_BOT_TOKEN) throw new TelegramPermanentError();
  const url = `${env.TELEGRAM_API_BASE_URL}/bot${env.TELEGRAM_BOT_TOKEN}/${method}`;
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(35_000)])
        : AbortSignal.timeout(10_000),
    });
  } catch {
    throw new TelegramRetryableError();
  }

  let result: z.infer<typeof TelegramResponseSchema>;
  try {
    result = TelegramResponseSchema.parse(await response.json());
  } catch {
    if (!response.ok && !isRetryableStatus(response.status))
      throw new TelegramPermanentError(response.status === 403);
    throw new TelegramRetryableError(
      undefined,
      response.ok
        ? 'TELEGRAM_INVALID_RESPONSE'
        : `TELEGRAM_HTTP_${response.status}`,
    );
  }
  if (!response.ok || !result.ok) {
    const status = result.error_code ?? response.status;
    if (isRetryableStatus(status))
      throw new TelegramRetryableError(
        status === 429 ? result.parameters?.retry_after : undefined,
        `TELEGRAM_HTTP_${status}`,
      );
    throw new TelegramPermanentError(
      status === 403 ||
        (status === 400 && /chat not found/i.test(result.description ?? '')),
    );
  }
  return result.result;
}

function escapeHtml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function renderTelegramMessage(event?: IncidentEvent | SslExpiring) {
  if (!event) return '<b>Veylance: тестовое уведомление</b>';
  if (event.type === EVENT_NAMES.SSL_EXPIRING) {
    return [
      '<b>Истекает SSL-сертификат</b>',
      escapeHtml(event.monitorName),
      `Хост: ${escapeHtml(event.host)}`,
      `Срок действия: ${escapeHtml(event.expiresAt)}`,
      `Осталось дней: ${event.daysRemaining}`,
    ].join('\n');
  }
  const opened = event.type === 'incident.opened';
  const lines = [
    `<b>${opened ? 'Инцидент открыт' : 'Инцидент закрыт'}</b>`,
    escapeHtml(event.monitorName),
    escapeHtml(event.monitorUrl),
    `Начало: ${escapeHtml(event.startedAt)}`,
    opened
      ? `Причина: ${escapeHtml(event.reason)}`
      : `Завершение: ${escapeHtml(event.resolvedAt ?? '')} (${event.duration ?? 0} мс)`,
  ];
  return lines.join('\n');
}

export function createTelegramSender(env: Env) {
  return async (chatId: string, event?: IncidentEvent | SslExpiring) => {
    await telegramRequest(env, 'sendMessage', {
      chat_id: chatId,
      text: renderTelegramMessage(event),
      parse_mode: 'HTML',
    });
  };
}

export async function bindTelegramChat(
  db: PrismaClient,
  token: string,
  chatId: string,
): Promise<boolean> {
  const tokenHash = createHash('sha256').update(token).digest('hex');
  return db.$transaction(async (tx) => {
    const now = new Date();
    const claimed = await tx.telegramLinkToken.updateMany({
      where: { tokenHash, usedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now, chatId },
    });
    if (!claimed.count) {
      return false;
    }

    const link = await tx.telegramLinkToken.findUniqueOrThrow({
      where: { tokenHash },
      select: { id: true, ownerId: true, projectId: true },
    });
    const existing = await tx.notificationChannel.findFirst({
      where: {
        ownerId: link.ownerId,
        projectId: link.projectId,
        type: 'telegram',
      },
      select: { id: true },
    });
    const channel = existing
      ? await tx.notificationChannel.update({
          where: { id: existing.id },
          data: {
            settings: { chatId },
            enabled: true,
            disabledReason: null,
            verifiedAt: now,
          },
          select: { id: true },
        })
      : await tx.notificationChannel.create({
          data: {
            ownerId: link.ownerId,
            projectId: link.projectId,
            type: 'telegram',
            settings: { chatId },
            enabled: true,
            verifiedAt: now,
          },
          select: { id: true },
        });
    await tx.telegramLinkToken.update({
      where: { id: link.id },
      data: { channelId: channel.id },
    });
    return true;
  });
}

function sleep(milliseconds: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(done, milliseconds);
    signal.addEventListener('abort', done, { once: true });
    function done() {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
  });
}

export class TelegramPollingService {
  private readonly controller = new AbortController();
  private readonly lockValue = randomUUID();
  private readonly lockKey: string;
  private polling?: Promise<void>;
  private ownsLock = false;
  private started = false;

  constructor(
    private readonly env: Env,
    private readonly db: PrismaClient,
    private readonly redis: ReturnType<typeof createQueueConnection>,
    private readonly logger: ReturnType<typeof createLogger>,
  ) {
    const botHash = createHash('sha256')
      .update(env.TELEGRAM_BOT_TOKEN)
      .digest('hex')
      .slice(0, 16);
    this.lockKey = `${LOCK_KEY}:${botHash}`;
    this.redis.on('error', () =>
      this.logger.error('Telegram polling Redis connection error'),
    );
  }

  start() {
    if (!this.env.TELEGRAM_BOT_TOKEN) {
      this.logger.info(
        'Telegram polling disabled: bot token is not configured',
      );
      return;
    }
    this.started = true;
    this.polling = this.poll();
  }

  async close() {
    this.controller.abort();
    await this.polling;
    try {
      if (this.started)
        await this.redis.eval(
          "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
          1,
          this.lockKey,
          this.lockValue,
        );
    } finally {
      this.redis.disconnect();
    }
  }

  private async poll() {
    let offset: number | undefined;
    while (!this.controller.signal.aborted) {
      try {
        if (!(await this.acquireOrRenewLock())) {
          await sleep(5000, this.controller.signal);
          continue;
        }

        const rawUpdates = await telegramRequest(
          this.env,
          'getUpdates',
          {
            ...(offset === undefined ? {} : { offset }),
            timeout: 20,
            allowed_updates: ['message'],
          },
          this.controller.signal,
        );
        const updates = TelegramUpdatesSchema.parse(rawUpdates);
        for (const update of updates) {
          if (this.controller.signal.aborted) break;
          if (!(await this.renewLock())) break;
          await this.handleUpdate(update);
          offset = update.update_id + 1;
        }
      } catch (error) {
        if (this.controller.signal.aborted) break;
        const retryAfter =
          error instanceof TelegramRetryableError
            ? error.retryAfterSeconds
            : undefined;
        this.logger.warn(
          {
            retryAfterSeconds: retryAfter,
            errorType: error instanceof Error ? error.name : 'UnknownError',
          },
          'Telegram polling request failed',
        );
        await sleep(
          Math.max(1000, (retryAfter ?? 5) * 1000),
          this.controller.signal,
        );
      }
    }
  }

  private async acquireOrRenewLock() {
    if (this.ownsLock && (await this.renewLock())) return true;
    this.ownsLock =
      (await this.redis.set(
        this.lockKey,
        this.lockValue,
        'PX',
        LOCK_TTL_MS,
        'NX',
      )) === 'OK';
    return this.ownsLock;
  }

  private async renewLock() {
    const renewed = await this.redis.eval(
      "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end",
      1,
      this.lockKey,
      this.lockValue,
      LOCK_TTL_MS,
    );
    this.ownsLock = renewed === 1;
    return this.ownsLock;
  }

  private async handleUpdate(update: TelegramUpdate) {
    const message = update.message;
    if (!message?.text) return;
    const command = message.text.match(
      /^\/start(?:@[A-Za-z0-9_]+)?(?:\s+(\S+))?\s*$/,
    );
    if (!command) return;
    const chatId = String(message.chat.id);
    const token = command[1];
    if (!token) {
      await this.reply(chatId, 'Откройте ссылку привязки из настроек проекта.');
      return;
    }
    const linked =
      token.length <= 64 && /^[A-Za-z0-9_-]{1,64}$/.test(token)
        ? await bindTelegramChat(this.db, token, chatId)
        : false;
    await this.reply(
      chatId,
      linked
        ? 'Чат Telegram успешно привязан. Уведомления об инцидентах включены.'
        : 'Эта ссылка недействительна или срок её действия истёк. Создайте новую ссылку в настройках проекта.',
    );
  }

  private async reply(chatId: string, text: string) {
    await telegramRequest(this.env, 'sendMessage', {
      chat_id: chatId,
      text,
    });
  }
}

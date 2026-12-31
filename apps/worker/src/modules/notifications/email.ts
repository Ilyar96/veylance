import {
  EVENT_NAMES,
  type IncidentEvent,
  type SslExpiring,
} from '@veylance/contracts';
import nodemailer from 'nodemailer';
import type { createEmailCounter } from '@veylance/observability';
import type { Env } from '../../config/env.js';

function escapeHtml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function renderEmail(event?: IncidentEvent | SslExpiring) {
  if (!event) {
    const subject = 'Veylance: тестовое уведомление';
    return { subject, text: subject, html: `<p>${subject}</p>` };
  }
  if (event.type === EVENT_NAMES.SSL_EXPIRING) {
    const subject = 'Veylance: истекает SSL-сертификат';
    const lines = [
      event.monitorName,
      `Хост: ${event.host}`,
      `Срок действия: ${event.expiresAt}`,
      `Осталось дней: ${event.daysRemaining}`,
    ];
    return {
      subject,
      text: [subject, ...lines].join('\n'),
      html: `<h1>${subject}</h1>${lines.map((line) => `<p>${escapeHtml(line)}</p>`).join('')}`,
    };
  }
  const opened = event.type === EVENT_NAMES.INCIDENT_OPENED;
  const subject = opened
    ? 'Veylance: инцидент открыт'
    : 'Veylance: инцидент закрыт';
  const lines = [
    event.monitorName,
    event.monitorUrl,
    `Начало: ${event.startedAt}`,
    opened
      ? `Причина: ${event.reason}`
      : `Завершение: ${event.resolvedAt} (${event.duration} мс)`,
  ];
  return {
    subject,
    text: [subject, ...lines].join('\n'),
    html: `<h1>${subject}</h1>${lines.map((line) => `<p>${escapeHtml(line)}</p>`).join('')}`,
  };
}

export function createEmailSender(
  env: Env,
  counter: ReturnType<typeof createEmailCounter>,
) {
  const transport = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_PORT === 465,
    ...(env.SMTP_USER && env.SMTP_PASSWORD
      ? {
          auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD },
          requireTLS: true,
        }
      : {}),
  });
  return async (to: string, event?: IncidentEvent | SslExpiring) => {
    try {
      await transport.sendMail({
        from: env.SMTP_FROM,
        to,
        ...renderEmail(event),
      });
    } catch (error) {
      counter.inc({ outcome: 'failed' });
      throw error;
    }
    counter.inc({ outcome: 'sent' });
  };
}

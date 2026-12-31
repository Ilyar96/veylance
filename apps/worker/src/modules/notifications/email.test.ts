import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { renderEmail } from './email.js';
import { renderTelegramMessage } from './telegram.js';

describe('incident mail', () => {
  it.each(['incident.opened', 'incident.resolved'] as const)(
    'escapes user input in %s but preserves plain text',
    (type) => {
      const opened = type === 'incident.opened';
      const mail = renderEmail({
        type,
        incidentId: randomUUID(),
        monitorId: randomUUID(),
        projectId: randomUUID(),
        ownerId: randomUUID(),
        correlationId: 'test',
        reason: 'status',
        monitorName: '<b>"Site"</b>',
        monitorUrl: 'https://example.com/?x=1&y=<tag>',
        startedAt: '2026-01-01T00:00:00Z',
        resolvedAt: opened ? null : '2026-01-01T00:00:10Z',
        duration: opened ? null : 10000,
      });

      expect(mail.subject).toContain(opened ? 'открыт' : 'закрыт');
      expect(mail.html).toContain('&lt;b&gt;&quot;Site&quot;&lt;/b&gt;');
      expect(mail.html).toContain('x=1&amp;y=&lt;tag&gt;');
      expect(mail.text).toContain('<b>"Site"</b>');
      expect(mail.text).toContain('x=1&y=<tag>');
    },
  );
});

it('renders and escapes SSL expiry details in both channels', () => {
  const event = {
    type: 'ssl.expiring' as const,
    monitorId: randomUUID(),
    projectId: randomUUID(),
    ownerId: randomUUID(),
    monitorName: '<Site>',
    host: 'example.com',
    expiresAt: '2026-01-31T00:00:00.000Z',
    daysRemaining: 14,
    threshold: 14 as const,
    fingerprint: 'AA',
    correlationId: 'test',
  };
  const email = renderEmail(event);
  const telegram = renderTelegramMessage(event);
  for (const message of [email.html, telegram]) {
    expect(message).toContain('&lt;Site&gt;');
    expect(message).toContain('example.com');
    expect(message).toContain(event.expiresAt);
    expect(message).toContain('Осталось дней: 14');
  }
  expect(email.text).toContain('<Site>');
});

import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { renderEmail } from './email.js';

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

import {
  createMetrics,
  createNotificationCounter,
} from '@veylance/observability';
import { describe, expect, it, vi } from 'vitest';
import { instrumentSender } from './notifications.module.js';

describe('notification metrics', () => {
  it('counts attempts by channel and preserves sender errors', async () => {
    const registry = createMetrics();
    const counter = createNotificationCounter(registry);
    const error = new Error('delivery failed');
    const sender = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(error);
    const send = instrumentSender(sender, counter, 'telegram');
    await send();
    await expect(send()).rejects.toBe(error);
    const output = await registry.metrics();
    expect(output).toContain(
      'veylance_notification_attempts_total{channel="telegram",outcome="sent"} 1',
    );
    expect(output).toContain(
      'veylance_notification_attempts_total{channel="telegram",outcome="failed"} 1',
    );
  });
});

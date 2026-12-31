import { describe, expect, it } from 'vitest';
import { createActiveSocketsGauge, createMetrics } from './metrics.js';

describe('metrics', () => {
  it('collects current socket count with the application label', async () => {
    const registry = createMetrics('api');
    let sockets = 2;
    createActiveSocketsGauge(registry, () => sockets);
    expect(await registry.metrics()).toContain(
      'veylance_active_sockets{application="api"} 2',
    );
    sockets = 0;
    expect(await registry.metrics()).toContain(
      'veylance_active_sockets{application="api"} 0',
    );
  });
});

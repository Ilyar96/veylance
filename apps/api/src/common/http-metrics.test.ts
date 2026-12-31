import 'reflect-metadata';
import { Controller, Get, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  createHttpDurationHistogram,
  createMetrics,
} from '@veylance/observability';
import { describe, expect, it } from 'vitest';
import { httpMetricsMiddleware } from './http-metrics.js';

@Controller('monitors')
class ControllerForMetrics {
  @Get(':id')
  get() {
    return { ok: true };
  }
}

@Module({ controllers: [ControllerForMetrics] })
class MetricsTestModule {}

describe('HTTP metrics', () => {
  it('uses the route template for different IDs and bounds unmatched paths', async () => {
    const metrics = createMetrics();
    const app = await NestFactory.create<NestExpressApplication>(
      MetricsTestModule,
      { logger: false },
    );
    app.use(httpMetricsMiddleware(createHttpDurationHistogram(metrics)));
    await app.listen(0, '127.0.0.1');
    try {
      const address = app.getHttpServer().address();
      if (!address || typeof address === 'string')
        throw new Error('No TCP address');
      const url = `http://127.0.0.1:${address.port}`;
      await fetch(`${url}/monitors/first`);
      await fetch(`${url}/monitors/second`);
      await fetch(`${url}/missing/secret`);
      const output = await metrics.metrics();
      expect(output).toContain(
        'veylance_http_request_duration_seconds_count{method="GET",route="/monitors/:id",status_code="200"} 2',
      );
      expect(output).toContain('route="unmatched",status_code="404"} 1');
      expect(output).not.toContain('first');
      expect(output).not.toContain('secret');
    } finally {
      await app.close();
    }
  });
});

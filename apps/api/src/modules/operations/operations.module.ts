import {
  Controller,
  Get,
  Inject,
  Module,
  Res,
  type DynamicModule,
  type OnModuleDestroy,
} from '@nestjs/common';
import {
  HealthChecks,
  createLogger,
  createMetrics,
} from '@veylance/observability';
import type { ServerResponse } from 'node:http';
import type { Env } from '../../config/env.js';
import { SkipThrottle } from '@nestjs/throttler';

type Logger = ReturnType<typeof createLogger>;
const HEALTH = Symbol('HEALTH');
const METRICS = Symbol('METRICS');
type Metrics = ReturnType<typeof createMetrics>;

@Controller()
@SkipThrottle({ default: true, auth: true, email: true })
class OperationsController {
  constructor(
    @Inject(HEALTH) private readonly health: HealthChecks,
    @Inject(METRICS) private readonly metrics: Metrics,
  ) {}

  @Get('health')
  async healthCheck(@Res({ passthrough: true }) response: ServerResponse) {
    const result = await this.health.check();
    response.statusCode = result.status === 'ok' ? 200 : 503;
    return result;
  }

  @Get('metrics')
  async getMetrics(@Res({ passthrough: true }) response: ServerResponse) {
    response.setHeader('content-type', this.metrics.contentType);
    return this.metrics.metrics();
  }
}

class Cleanup implements OnModuleDestroy {
  constructor(@Inject(HEALTH) private readonly health: HealthChecks) {}
  async onModuleDestroy(): Promise<void> {
    await this.health.close();
  }
}

@Module({})
export class OperationsModule {
  static configure(env: Env, logger: Logger, metrics: Metrics): DynamicModule {
    return {
      module: OperationsModule,
      controllers: [OperationsController],
      providers: [
        {
          provide: HEALTH,
          useValue: new HealthChecks(env.DATABASE_URL, env.REDIS_URL, logger),
        },
        { provide: METRICS, useValue: metrics },
        Cleanup,
      ],
    };
  }
}

import {
  Module,
  type DynamicModule,
  type OnModuleDestroy,
} from '@nestjs/common';
import {
  correlationMiddleware,
  createLogger,
  createMetrics,
  HealthChecks,
} from '@veylance/observability';
import { createServer, type Server } from 'node:http';
import type { Env } from '../../config/env.js';
import { QueueMetrics } from './queue-metrics.js';

type Logger = ReturnType<typeof createLogger>;
const SERVICE = Symbol('SERVICE');

class OperationsService implements OnModuleDestroy {
  private readonly health: HealthChecks;
  private readonly server: Server;
  private readonly queueMetrics: QueueMetrics;

  constructor(
    env: Env,
    private readonly logger: Logger,
    private readonly metrics: ReturnType<typeof createMetrics>,
  ) {
    this.health = new HealthChecks(env.DATABASE_URL, env.REDIS_URL, logger);
    this.queueMetrics = new QueueMetrics(env, logger, metrics);
    const middleware = correlationMiddleware(logger);
    this.server = createServer((request, response) =>
      middleware(request, response, () => {
        void this.handle(request.method, request.url, response).catch(
          (error: unknown) => {
            this.logger.error(
              { error: error instanceof Error ? error.message : String(error) },
              'Service request failed',
            );
            if (!response.headersSent) response.writeHead(500);
            response.end();
          },
        );
      }),
    );
  }

  async listen(port: number): Promise<number> {
    await new Promise<void>((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(port, () => {
        this.server.removeListener('error', reject);
        resolve();
      });
    });
    const address = this.server.address();
    if (!address || typeof address === 'string')
      throw new Error('Worker HTTP server has no TCP address');
    return address.port;
  }

  private async handle(
    method: string | undefined,
    url: string | undefined,
    response: import('node:http').ServerResponse,
  ): Promise<void> {
    const path = url?.split('?')[0];
    if (method === 'GET' && path === '/health') {
      const result = await this.health.check();
      response.writeHead(result.status === 'ok' ? 200 : 503, {
        'content-type': 'application/json',
      });
      response.end(JSON.stringify(result));
    } else if (method === 'GET' && path === '/metrics') {
      const body = await this.metrics.metrics();
      response.writeHead(200, { 'content-type': this.metrics.contentType });
      response.end(body);
    } else {
      response.writeHead(404);
      response.end();
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.server.listening)
      await new Promise<void>((resolve, reject) =>
        this.server.close((error) => (error ? reject(error) : resolve())),
      );
    await this.health.close();
    await this.queueMetrics.close();
  }
}

@Module({})
export class OperationsModule {
  static configure(
    env: Env,
    logger: Logger,
    metrics: ReturnType<typeof createMetrics>,
  ): DynamicModule {
    return {
      module: OperationsModule,
      providers: [
        {
          provide: SERVICE,
          useValue: new OperationsService(env, logger, metrics),
        },
      ],
      exports: [SERVICE],
    };
  }
}

export { SERVICE, OperationsService };

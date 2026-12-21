import {
  Inject,
  Module,
  type DynamicModule,
  type OnModuleDestroy,
} from '@nestjs/common';
import { createPrismaClient, type PrismaClient } from '@veylance/db';
import type { Env } from '../../config/env.js';
import { IncidentsController } from './incidents.controller.js';
import { INCIDENTS_DB, IncidentsService } from './incidents.service.js';

class DatabaseCleanup implements OnModuleDestroy {
  constructor(@Inject(INCIDENTS_DB) private readonly db: PrismaClient) {}
  async onModuleDestroy(): Promise<void> {
    await this.db.$disconnect();
  }
}

@Module({})
export class IncidentsModule {
  static configure(env: Env): DynamicModule {
    return {
      module: IncidentsModule,
      controllers: [IncidentsController],
      providers: [
        {
          provide: INCIDENTS_DB,
          useValue: createPrismaClient({ connectionString: env.DATABASE_URL }),
        },
        IncidentsService,
        DatabaseCleanup,
      ],
    };
  }
}

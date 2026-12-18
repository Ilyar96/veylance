import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AccessTokens } from '../../common/access-token.js';
import { ProjectsController } from './projects.module.js';
import { ProjectsService } from './projects.service.js';

const userId = '11111111-1111-4111-8111-111111111111';
const list = vi.fn().mockResolvedValue({ items: [], nextCursor: null });

@Module({
  controllers: [ProjectsController],
  providers: [
    { provide: ProjectsService, useValue: { list } },
    {
      provide: AccessTokens,
      useValue: { verify: () => Promise.resolve(userId) },
    },
  ],
})
class TestModule {}

describe('project query validation without type metadata', () => {
  let app: NestExpressApplication;
  const original: unknown = Reflect.getOwnMetadata(
    'design:paramtypes',
    ProjectsController.prototype,
    'list',
  );

  beforeAll(async () => {
    Reflect.deleteMetadata(
      'design:paramtypes',
      ProjectsController.prototype,
      'list',
    );
    app = await NestFactory.create<NestExpressApplication>(TestModule, {
      logger: false,
    });
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    if (original !== undefined)
      Reflect.defineMetadata(
        'design:paramtypes',
        original,
        ProjectsController.prototype,
        'list',
      );
  });

  it('coerces and defaults valid limits and rejects invalid ones', async () => {
    await request(app.getHttpServer())
      .get('/projects?limit=100')
      .set('Authorization', 'Bearer test')
      .expect(200);
    expect(list).toHaveBeenLastCalledWith(userId, { limit: 100 });

    await request(app.getHttpServer())
      .get('/projects')
      .set('Authorization', 'Bearer test')
      .expect(200);
    expect(list).toHaveBeenLastCalledWith(userId, { limit: 20 });

    await request(app.getHttpServer())
      .get('/projects?limit=0')
      .set('Authorization', 'Bearer test')
      .expect(400);
    expect(list).toHaveBeenCalledTimes(2);
  });
});

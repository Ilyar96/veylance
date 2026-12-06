import { createHash, timingSafeEqual } from 'node:crypto';
import { createBullBoard } from '@bull-board/api';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { ExpressAdapter } from '@bull-board/express';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { CheckJob } from '@veylance/contracts';
import type { Queue } from 'bullmq';
import type { Request, Response, NextFunction } from 'express';
import type { Env } from '../../config/env.js';

const path = '/admin/queues';

export function configureBullBoard(
  app: NestExpressApplication,
  env: Env,
  queue: Queue<CheckJob>,
): void {
  if (env.NODE_ENV !== 'development') return;

  const adapter = new ExpressAdapter();
  adapter.setBasePath(path);
  createBullBoard({
    queues: [new BullMQAdapter(queue, { readOnlyMode: true })],
    serverAdapter: adapter,
  });
  app.use(
    path,
    (request: Request, response: Response, next: NextFunction) => {
      if (!env.BULL_BOARD_USER || !env.BULL_BOARD_PASSWORD) {
        response.status(503).send('Bull Board credentials are not configured');
        return;
      }
      const expected = createHash('sha256')
        .update(`${env.BULL_BOARD_USER}:${env.BULL_BOARD_PASSWORD}`)
        .digest();
      const supplied = request.headers.authorization?.match(
        /^Basic ([A-Za-z0-9+/]+={0,2})$/i,
      );
      const actual = createHash('sha256')
        .update(
          supplied ? Buffer.from(supplied[1]!, 'base64') : Buffer.alloc(0),
        )
        .digest();
      if (!timingSafeEqual(expected, actual)) {
        response.setHeader(
          'WWW-Authenticate',
          'Basic realm="Bull Board", charset="UTF-8"',
        );
        response.status(401).end();
        return;
      }
      next();
    },
    adapter.getRouter(),
  );
}

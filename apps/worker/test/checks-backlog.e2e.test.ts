import { readFile } from 'node:fs/promises';
import { QUEUE_NAMES } from '@veylance/contracts';
import { createQueueConnection, QUEUE_PREFIX } from '@veylance/observability';
import { Queue } from 'bullmq';
import { GenericContainer, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

let redis: StartedTestContainer | undefined;
let connection: ReturnType<typeof createQueueConnection>;
let queue: Queue;
let script: string;

async function backlog(): Promise<number> {
  const result = await connection.eval(script, 0);
  if (!Array.isArray(result) || result[0] !== 'checks_backlog')
    throw new Error('Invalid backlog script result');
  return Number(result[1]);
}

beforeAll(async () => {
  script = await readFile(
    new URL('../../../infra/prometheus/checks-backlog.lua', import.meta.url),
    'utf8',
  );
  redis = await new GenericContainer('redis:7.4.7-alpine')
    .withExposedPorts(6379)
    .start();
  connection = createQueueConnection(
    `redis://${redis.getHost()}:${redis.getMappedPort(6379)}`,
    false,
  );
  queue = new Queue(QUEUE_NAMES.CHECKS, {
    connection,
    prefix: QUEUE_PREFIX,
  });
});

afterAll(async () => {
  if (queue) await queue.close();
  if (connection) connection.disconnect();
  if (redis) await redis.stop();
});

it('counts ready and overdue checks without a worker, but excludes future jobs', async () => {
  await queue.add('check', {}, { delay: 60_000 });
  expect(await backlog()).toBe(0);

  await queue.add('check', {});
  await queue.pause();
  await queue.add('check', {}, { priority: 1 });
  await queue.add('check', {}, { delay: 1_000 });
  expect(await backlog()).toBe(2);

  await vi.waitFor(async () => expect(await backlog()).toBe(3), {
    timeout: 5_000,
    interval: 100,
  });
});

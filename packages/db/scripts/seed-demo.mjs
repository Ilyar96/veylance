import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { resolve } from 'node:path';
import { config } from 'dotenv';
import { createPrismaClient } from '../dist/index.js';

config({ path: resolve(import.meta.dirname, '../../../.env'), quiet: true });

const ownerId = process.argv[2];
const databaseUrl = process.env.DATABASE_URL;
if (process.env.NODE_ENV === 'production') {
  throw new Error('Demo seed is disabled in production');
}
if (!databaseUrl) throw new Error('DATABASE_URL is required');
const target = new URL(databaseUrl);
if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)) {
  throw new Error('Demo seed requires a local database');
}
if (
  !ownerId ||
  !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    ownerId,
  )
) {
  throw new Error('Pass the UUID of an existing owner');
}

const db = createPrismaClient({ connectionString: databaseUrl });
try {
  if (!(await db.user.findUnique({ where: { id: ownerId } }))) {
    throw new Error('Owner does not exist');
  }
  const prompt = createInterface({ input: stdin, output: stdout });
  let answer;
  try {
    answer = await prompt.question(
      `Add over one million demo checks to ${target.hostname}:${target.port || '5432'}${target.pathname} for ${ownerId}? Type SEED: `,
    );
  } finally {
    prompt.close();
  }
  if (answer !== 'SEED') throw new Error('Demo seed was not confirmed');

  const projectId = await db.$transaction(
    async (tx) => {
      const project = await tx.project.create({
        data: { ownerId, name: 'Demo statistics' },
      });
      for (let index = 0; index < 12; index += 1) {
        const monitor = await tx.monitor.create({
          data: {
            projectId: project.id,
            name: `Demo monitor ${index + 1}`,
            url: `https://example.com/demo-${index + 1}`,
            method: 'GET',
            intervalSeconds: 30,
            timeoutSeconds: 10,
            expectedStatusCodes: [200],
            headers: {},
            enabled: false,
          },
        });
        await tx.$executeRaw`
          INSERT INTO monitoring.check_results
            (monitor_id, checked_at, status, reason, status_code, dns_ms, total_ms)
          SELECT ${monitor.id}::uuid,
                 date_trunc('second', now()) - n * INTERVAL '30 seconds',
                 CASE WHEN (n + ${index} * 53) % 4319 < 30 THEN 'down' ELSE 'up' END,
                 CASE WHEN (n + ${index} * 53) % 4319 < 30 THEN 'status' ELSE NULL END,
                 CASE WHEN (n + ${index} * 53) % 4319 < 30 THEN 503 ELSE 200 END,
                 5,
                 (50 + (n % 230) + CASE WHEN (n + ${index} * 71) % 1300 < 60 THEN 900 ELSE 0 END)::float8
          FROM generate_series(1, 86400) n
        `;
      }
      return project.id;
    },
    { timeout: 300_000 },
  );
  stdout.write(`Created demo project ${projectId}; refreshing aggregates.\n`);
  const start = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  for (const aggregate of [
    'monitoring.check_results_hourly',
    'monitoring.check_results_daily',
    'monitoring.check_results_hourly_distribution',
  ]) {
    const end =
      aggregate === 'monitoring.check_results_hourly_distribution'
        ? new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000 + 3_600_000)
        : new Date();
    await db.$executeRaw`CALL refresh_continuous_aggregate(${aggregate}::regclass, ${start}::timestamptz, ${end}::timestamptz)`;
  }
  stdout.write('Demo seed complete: 12 monitors and 1,036,800 checks.\n');
} finally {
  await db.$disconnect();
}

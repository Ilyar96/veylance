import { execFile } from 'node:child_process';
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import { createPrismaClient, type PrismaClient } from '@veylance/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const execute = promisify(execFile);
const dbDirectory = fileURLToPath(
  new URL('../../../packages/db/', import.meta.url),
);
const prisma = join(dbDirectory, 'node_modules', 'prisma', 'build', 'index.js');
const migrations = join(dbDirectory, 'prisma', 'migrations');
const firstTimescaleMigration = '20261230064300_check_results_timescale';
const monitorId = '550e8400-e29b-41d4-a716-446655440000';
const otherMonitorId = '550e8400-e29b-41d4-a716-446655440001';

describe('TimescaleDB migrations', () => {
  let postgres: StartedPostgreSqlContainer;
  let db: PrismaClient;
  let freshDb: PrismaClient;
  let temporaryDirectory: string;
  let databaseUrl: string;
  let recentDate: Date;
  let oldDate: Date;

  async function deploy(url: string, config?: string) {
    await execute(
      process.execPath,
      [prisma, 'migrate', 'deploy', ...(config ? ['--config', config] : [])],
      { cwd: dbDirectory, env: { ...process.env, DATABASE_URL: url } },
    );
  }

  async function sql(statement: string) {
    const result = await postgres.exec([
      'psql',
      '-v',
      'ON_ERROR_STOP=1',
      '-U',
      postgres.getUsername(),
      '-d',
      postgres.getDatabase(),
      '-c',
      statement,
    ]);
    if (result.exitCode !== 0) throw new Error(result.output);
  }

  beforeAll(async () => {
    postgres = await new PostgreSqlContainer(
      'timescale/timescaledb:2.18.0-pg17',
    ).start();
    databaseUrl = postgres.getConnectionUri();
    temporaryDirectory = await mkdtemp(join(dbDirectory, '.timescale-test-'));
    const baselineMigrations = join(temporaryDirectory, 'migrations');
    await cp(migrations, baselineMigrations, {
      recursive: true,
      filter: (source) => {
        const name = source.substring(
          source.lastIndexOf('migrations') + 'migrations'.length,
        );
        const migration = name.split(/[\\/]/).filter(Boolean)[0];
        return (
          !migration ||
          migration < firstTimescaleMigration ||
          migration === 'migration_lock.toml'
        );
      },
    });
    const config = join(temporaryDirectory, 'prisma.config.ts');
    await writeFile(
      config,
      `import { defineConfig } from 'prisma/config';\nexport default defineConfig({ schema: ${JSON.stringify(join(dbDirectory, 'prisma', 'schema.prisma'))}, migrations: { path: ${JSON.stringify(baselineMigrations)} }, datasource: { url: process.env.DATABASE_URL ?? '' } });\n`,
    );
    await deploy(databaseUrl, config);
    db = createPrismaClient({ connectionString: databaseUrl });
    const midnight = new Date();
    midnight.setUTCHours(0, 0, 0, 0);
    recentDate = new Date(midnight.getTime() - 2 * 86_400_000);
    oldDate = new Date(midnight.getTime() - 70 * 86_400_000);
    await db.checkResult.createMany({
      data: [
        { monitorId, checkedAt: oldDate, status: 'up', dnsMs: 1, totalMs: 17 },
        {
          monitorId,
          checkedAt: recentDate,
          status: 'up',
          dnsMs: 1,
          totalMs: 10,
        },
        {
          monitorId,
          checkedAt: new Date(recentDate.getTime() + 60_000),
          status: 'degraded',
          dnsMs: 1,
          totalMs: 20,
        },
        {
          monitorId,
          checkedAt: new Date(recentDate.getTime() + 120_000),
          status: 'down',
          dnsMs: 1,
          totalMs: 30,
        },
        {
          monitorId,
          checkedAt: new Date(recentDate.getTime() + 3_600_000),
          status: 'up',
          dnsMs: 1,
          totalMs: 100,
        },
        {
          monitorId: otherMonitorId,
          checkedAt: recentDate,
          status: 'down',
          dnsMs: 1,
          totalMs: 5,
        },
      ],
    });
    await deploy(databaseUrl);

    const created = await postgres.exec([
      'createdb',
      '-U',
      postgres.getUsername(),
      'fresh',
    ]);
    if (created.exitCode !== 0) throw new Error(created.output);
    const freshUrl = new URL(databaseUrl);
    freshUrl.pathname = '/fresh';
    await deploy(freshUrl.toString());
    freshDb = createPrismaClient({ connectionString: freshUrl.toString() });
  });

  afterAll(async () => {
    await db?.$disconnect();
    await freshDb?.$disconnect();
    await postgres?.stop();
    if (temporaryDirectory)
      await rm(temporaryDirectory, { recursive: true, force: true });
  });

  it('applies migrations to a fresh database and registers policies', async () => {
    const hypertables = await freshDb.$queryRaw<{ hypertable_name: string }[]>`
      SELECT hypertable_name FROM timescaledb_information.hypertables
      WHERE hypertable_schema = 'monitoring' AND hypertable_name = 'check_results'
    `;
    const aggregates = await freshDb.$queryRaw<
      { view_name: string; materialized_only: boolean }[]
    >`
      SELECT view_name, materialized_only FROM timescaledb_information.continuous_aggregates
      WHERE view_schema = 'monitoring' ORDER BY view_name
    `;
    const jobs = await freshDb.$queryRaw<{ proc_name: string }[]>`
      SELECT proc_name FROM timescaledb_information.jobs
      WHERE proc_name IN ('policy_refresh_continuous_aggregate', 'policy_compression', 'policy_retention')
    `;
    expect(hypertables).toHaveLength(1);
    expect(aggregates).toEqual([
      { view_name: 'check_results_daily', materialized_only: false },
      { view_name: 'check_results_hourly', materialized_only: false },
      {
        view_name: 'check_results_hourly_distribution',
        materialized_only: true,
      },
    ]);
    expect(jobs.map((job) => job.proc_name).sort()).toEqual([
      'policy_compression',
      'policy_refresh_continuous_aggregate',
      'policy_refresh_continuous_aggregate',
      'policy_refresh_continuous_aggregate',
      'policy_retention',
      'policy_retention',
    ]);
  });

  it('preserves existing rows and calculates hourly and daily aggregates from raw data', async () => {
    expect(
      await db.checkResult.count({
        where: { monitorId, checkedAt: { gte: recentDate } },
      }),
    ).toBe(4);
    for (const [view, width] of [
      ['check_results_hourly', '1 hour'],
      ['check_results_daily', '1 day'],
    ] as const) {
      const actual = await db.$queryRawUnsafe(
        `SELECT bucket, monitor_id, checks, available_checks, avg_latency_ms, p95_latency_ms FROM monitoring.${view} WHERE monitor_id = $1::uuid AND bucket >= $2 ORDER BY bucket`,
        monitorId,
        recentDate,
      );
      const expected = await db.$queryRawUnsafe(
        `SELECT time_bucket(INTERVAL '${width}', checked_at) AS bucket, monitor_id, count(*) AS checks, count(*) FILTER (WHERE status IN ('up', 'degraded')) AS available_checks, avg(total_ms) AS avg_latency_ms, percentile_cont(0.95) WITHIN GROUP (ORDER BY total_ms) AS p95_latency_ms FROM monitoring.check_results WHERE monitor_id = $1::uuid AND checked_at >= $2 GROUP BY 1, 2 ORDER BY bucket`,
        monitorId,
        recentDate,
      );
      expect(actual).toEqual(expected);
    }
    const daily = await db.$queryRaw<
      { checks: bigint; available_checks: bigint; p95_latency_ms: number }[]
    >`
      SELECT checks, available_checks, p95_latency_ms FROM monitoring.check_results_daily
      WHERE monitor_id = ${monitorId}::uuid AND bucket = ${recentDate}
    `;
    expect(daily[0]).toMatchObject({ checks: 4n, available_checks: 3n });
    expect(daily[0]?.p95_latency_ms).toBeCloseTo(89.5);
    const distribution = await db.$queryRaw<
      {
        checks: bigint;
        available_checks: bigint;
        avg_latency_ms: number;
        p95: number;
      }[]
    >`
      SELECT checks, available_checks, avg_latency_ms,
             (SELECT percentile_cont(0.95) WITHIN GROUP (ORDER BY value)
              FROM unnest(latency_values) AS value) AS p95
      FROM monitoring.check_results_hourly_distribution
      WHERE monitor_id = ${monitorId}::uuid AND bucket = ${recentDate}
    `;
    expect(distribution).toEqual([
      { checks: 3n, available_checks: 2n, avg_latency_ms: 20, p95: 29 },
    ]);
    const other = await db.$queryRaw<
      { checks: bigint; available_checks: bigint }[]
    >`
      SELECT checks, available_checks FROM monitoring.check_results_daily
      WHERE monitor_id = ${otherMonitorId}::uuid AND bucket = ${recentDate}
    `;
    expect(other).toEqual([{ checks: 1n, available_checks: 0n }]);
  });

  it('refreshes late data and includes new unmaterialized checks', async () => {
    await db.checkResult.create({
      data: {
        monitorId,
        checkedAt: new Date(recentDate.getTime() + 180_000),
        status: 'up',
        dnsMs: 1,
        totalMs: 40,
      },
    });
    await sql(
      "CALL refresh_continuous_aggregate('monitoring.check_results_hourly', now() - INTERVAL '4 days', now())",
    );
    const refreshed = await db.$queryRaw<{ checks: bigint }[]>`
      SELECT checks FROM monitoring.check_results_hourly
      WHERE monitor_id = ${monitorId}::uuid AND bucket = ${recentDate}
    `;
    expect(refreshed).toEqual([{ checks: 4n }]);

    await db.checkResult.create({
      data: {
        monitorId,
        checkedAt: new Date(),
        status: 'up',
        dnsMs: 1,
        totalMs: 50,
      },
    });
    const live = await db.$queryRaw<{ checks: bigint }[]>`
      SELECT checks FROM monitoring.check_results_hourly
      WHERE monitor_id = ${monitorId}::uuid AND bucket = time_bucket(INTERVAL '1 hour', now())
    `;
    expect(live).toEqual([{ checks: 1n }]);
    const jobs = await db.$queryRaw<{ job_id: number }[]>`
      SELECT j.job_id FROM timescaledb_information.jobs j
      JOIN timescaledb_information.continuous_aggregates c
        ON c.materialization_hypertable_schema = j.hypertable_schema
       AND c.materialization_hypertable_name = j.hypertable_name
      WHERE c.view_schema = 'monitoring'
        AND c.view_name = 'check_results_hourly_distribution'
        AND j.proc_name = 'policy_refresh_continuous_aggregate'
    `;
    expect(jobs).toHaveLength(1);
    await sql(`CALL run_job(${jobs[0]!.job_id})`);
    const materialized = await db.$queryRaw<{ checks: bigint }[]>`
      SELECT checks FROM monitoring.check_results_hourly_distribution
      WHERE monitor_id = ${monitorId}::uuid AND bucket = time_bucket(INTERVAL '1 hour', now())
    `;
    expect(materialized).toEqual([{ checks: 1n }]);
  });

  it('compresses older chunks while preserving reads and primary-key uniqueness', async () => {
    const checkedAt = new Date(recentDate.getTime() - 8 * 86_400_000);
    const result = {
      monitorId,
      checkedAt,
      status: 'up',
      dnsMs: 1,
      totalMs: 60,
    };
    await db.checkResult.create({ data: result });
    await sql(
      "SELECT compress_chunk(chunk) FROM show_chunks('monitoring.check_results', older_than => now() - INTERVAL '7 days', newer_than => now() - INTERVAL '30 days') AS chunk",
    );
    const compressed = await db.$queryRaw<{ is_compressed: boolean }[]>`
      SELECT is_compressed FROM timescaledb_information.chunks
      WHERE hypertable_schema = 'monitoring' AND hypertable_name = 'check_results'
        AND range_start <= ${checkedAt} AND range_end > ${checkedAt}
    `;
    expect(compressed).toEqual([{ is_compressed: true }]);
    expect(
      await db.checkResult.findUnique({
        where: { monitorId_checkedAt: { monitorId, checkedAt } },
      }),
    ).toMatchObject(result);
    await expect(db.checkResult.create({ data: result })).rejects.toThrow();
  });

  it('keeps materialized history after raw chunks are dropped', async () => {
    const before = await db.$queryRaw<{ source: string; checks: bigint }[]>`
      SELECT 'daily' AS source, checks FROM monitoring.check_results_daily
      WHERE monitor_id = ${monitorId}::uuid AND bucket = ${oldDate}
      UNION ALL
      SELECT 'hourly' AS source, checks FROM monitoring.check_results_hourly
      WHERE monitor_id = ${monitorId}::uuid AND bucket = ${oldDate}
      ORDER BY source
    `;
    expect(before).toEqual([
      { source: 'daily', checks: 1n },
      { source: 'hourly', checks: 1n },
    ]);
    await sql(
      "SELECT drop_chunks('monitoring.check_results', INTERVAL '30 days')",
    );
    expect(
      await db.checkResult.count({ where: { monitorId, checkedAt: oldDate } }),
    ).toBe(0);
    const refreshJobs = await db.$queryRaw<{ job_id: number }[]>`
      SELECT job_id FROM timescaledb_information.jobs
      WHERE proc_name = 'policy_refresh_continuous_aggregate'
    `;
    expect(refreshJobs).toHaveLength(3);
    for (const job of refreshJobs) await sql(`CALL run_job(${job.job_id})`);
    const after = await db.$queryRaw<{ source: string; checks: bigint }[]>`
      SELECT 'daily' AS source, checks FROM monitoring.check_results_daily
      WHERE monitor_id = ${monitorId}::uuid AND bucket = ${oldDate}
      UNION ALL
      SELECT 'hourly' AS source, checks FROM monitoring.check_results_hourly
      WHERE monitor_id = ${monitorId}::uuid AND bucket = ${oldDate}
      ORDER BY source
    `;
    expect(after).toEqual(before);
  });
});

import {
  CheckCompletedSchema,
  CheckJobSchema,
  EVENT_NAMES,
  type CheckCompleted,
  type CheckJob,
} from '@veylance/contracts';
import type { PrismaClient } from '@veylance/db';
import { UnrecoverableError, type Job } from 'bullmq';
import type { Env } from '../../config/env.js';
import { checkHttpMonitor } from './classify-check.js';

export async function processCheck(
  job: Pick<Job<CheckJob>, 'data' | 'updateData'>,
  db: PrismaClient,
  events: {
    add(
      name: string,
      data: CheckCompleted,
      options: { jobId: string },
    ): Promise<unknown>;
  },
  env: Env,
): Promise<void> {
  const parsed = CheckJobSchema.safeParse(job.data);
  if (!parsed.success) throw new UnrecoverableError('Invalid check job data');
  const data = parsed.data;
  const checkedAt = data.checkedAt ?? new Date().toISOString();
  if (!data.checkedAt) await job.updateData({ ...data, checkedAt });

  const key = { monitorId: data.monitor.id, checkedAt: new Date(checkedAt) };
  const existing = await db.checkResult.findUnique({
    where: { monitorId_checkedAt: key },
  });
  const check = existing ? null : await checkHttpMonitor(data.monitor, env);
  const result = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key.monitorId}, 1))`;
    if (
      await tx.deletedMonitor.findUnique({
        where: { monitorId: key.monitorId },
      })
    ) {
      return null;
    }
    if (check) {
      const { measurement, classification } = check;
      await tx.checkResult.createMany({
        data: [
          {
            ...key,
            status: classification.status,
            reason: classification.reason,
            statusCode:
              'statusCode' in measurement ? measurement.statusCode : null,
            dnsMs: measurement.timings.dns,
            tcpMs: measurement.timings.tcp,
            tlsMs: measurement.timings.tls,
            ttfbMs: measurement.timings.ttfb,
            totalMs: measurement.timings.total,
            error: 'failure' in measurement ? measurement.failure : null,
          },
        ],
        skipDuplicates: true,
      });
    }
    const saved = await tx.checkResult.findUniqueOrThrow({
      where: { monitorId_checkedAt: key },
    });
    await tx.$executeRaw`
      INSERT INTO monitoring.monitor_state
        (monitor_id, project_id, owner_id, status, checked_at, duration)
      VALUES (${key.monitorId}::uuid, ${data.projectId}::uuid, ${data.ownerId}::uuid,
              ${saved.status}, ${key.checkedAt}, ${saved.totalMs})
      ON CONFLICT (monitor_id) DO UPDATE SET
        project_id = EXCLUDED.project_id, owner_id = EXCLUDED.owner_id,
        status = EXCLUDED.status, checked_at = EXCLUDED.checked_at, duration = EXCLUDED.duration
      WHERE monitoring.monitor_state.checked_at < EXCLUDED.checked_at
    `;
    return saved;
  });
  if (!result) return;

  const event = CheckCompletedSchema.parse({
    type: EVENT_NAMES.CHECK_COMPLETED,
    monitorId: data.monitor.id,
    projectId: data.projectId,
    ownerId: data.ownerId,
    monitorName: data.monitor.name,
    monitorUrl: data.monitor.url,
    checkedAt,
    status: result.status,
    reason: result.reason,
    statusCode: result.statusCode,
    duration: result.totalMs,
    correlationId: data.correlationId,
  });
  await events.add(event.type, event, {
    jobId: `${data.monitor.id}-${key.checkedAt.getTime()}`,
  });
}

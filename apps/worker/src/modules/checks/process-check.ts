import {
  CHECK_JOB_NAME,
  CheckCompletedSchema,
  CheckJobSchema,
  EVENT_NAMES,
  type CheckCompleted,
  type CheckJob,
} from '@veylance/contracts';
import type { PrismaClient } from '@veylance/db';
import type { createCheckMetrics } from '@veylance/observability';
import { UnrecoverableError, type Job, type JobsOptions } from 'bullmq';
import type { Env } from '../../config/env.js';
import { checkHttpMonitor } from './classify-check.js';

export async function processCheck(
  job: Pick<Job<CheckJob>, 'id' | 'data' | 'updateData'>,
  db: PrismaClient,
  events: {
    add(
      name: string,
      data: CheckCompleted,
      options: { jobId: string },
    ): Promise<unknown>;
  },
  env: Env,
  checks: {
    add(name: string, data: CheckJob, options: JobsOptions): Promise<unknown>;
  },
  metrics?: ReturnType<typeof createCheckMetrics>,
): Promise<void> {
  const parsed = CheckJobSchema.safeParse(job.data);
  if (!parsed.success) throw new UnrecoverableError('Invalid check job data');
  if (!job.id) throw new UnrecoverableError('Missing check job ID');
  const executionId = job.id;
  const data = parsed.data;
  const checkedAt = data.checkedAt ?? new Date().toISOString();
  if (!data.checkedAt) await job.updateData({ ...data, checkedAt });

  const key = { monitorId: data.monitor.id, checkedAt: new Date(checkedAt) };
  let existing = await db.checkResult.findFirst({
    where: { monitorId: key.monitorId, executionId },
  });
  if (!existing) {
    const legacy = await db.checkResult.findUnique({
      where: { monitorId_checkedAt: key },
    });
    if (legacy?.executionId === null) existing = legacy;
  }
  if (!existing) {
    const [deleted, config, confirmation] = await Promise.all([
      db.deletedMonitor.findUnique({ where: { monitorId: key.monitorId } }),
      db.monitorConfig.findUnique({ where: { monitorId: key.monitorId } }),
      data.confirmation
        ? db.checkConfirmation.findUnique({
            where: { monitorId: key.monitorId },
          })
        : Promise.resolve(null),
    ]);
    if (
      deleted ||
      (config &&
        (!config.enabled ||
          config.updatedAt.getTime() !==
            new Date(data.monitor.updatedAt).getTime() ||
          (config.revision !== null &&
            config.revision !== data.monitorRevision))) ||
      (data.confirmation &&
        confirmation?.checkedAt.toISOString() !== data.confirmation.checkedAt)
    )
      return;
  }
  const check = existing ? null : await checkHttpMonitor(data.monitor, env);
  if (check && metrics) {
    metrics.count.inc({ result: check.classification.status });
    metrics.duration.observe(check.measurement.timings.total / 1000);
  }
  const outcome = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key.monitorId}, 1))`;
    const [deleted, config] = await Promise.all([
      tx.deletedMonitor.findUnique({ where: { monitorId: key.monitorId } }),
      tx.monitorConfig.findUnique({ where: { monitorId: key.monitorId } }),
    ]);
    if (
      deleted ||
      (config &&
        (!config.enabled ||
          config.updatedAt.getTime() !==
            new Date(data.monitor.updatedAt).getTime() ||
          (config.revision !== null &&
            config.revision !== data.monitorRevision)))
    )
      return null;

    let saved = await tx.checkResult.findFirst({
      where: { monitorId: key.monitorId, executionId },
    });
    if (!saved) {
      const legacy = await tx.checkResult.findUnique({
        where: { monitorId_checkedAt: key },
      });
      if (legacy?.executionId === null) saved = legacy;
    }
    let confirmation = await tx.checkConfirmation.findUnique({
      where: { monitorId: key.monitorId },
    });
    if (!saved) {
      if (!check) throw new Error('Check result disappeared during processing');
      if (
        data.confirmation &&
        confirmation?.checkedAt.toISOString() !== data.confirmation.checkedAt
      )
        return null;

      while (
        await tx.checkResult.findUnique({ where: { monitorId_checkedAt: key } })
      ) {
        key.checkedAt = new Date(key.checkedAt.getTime() + 1);
      }

      const { measurement, classification } = check;
      const state = await tx.monitorState.findUnique({
        where: { monitorId: key.monitorId },
      });
      let publishEvent = false;
      if (state && state.checkedAt > key.checkedAt) {
        publishEvent = false;
      } else if (data.confirmation) {
        if (classification.status !== 'down') {
          await tx.checkConfirmation.delete({
            where: { monitorId: key.monitorId },
          });
          confirmation = null;
        } else {
          confirmation = await tx.checkConfirmation.update({
            where: { monitorId: key.monitorId },
            data:
              data.confirmation.attempt === 1
                ? { firstFailed: true }
                : { secondFailed: true },
          });
          if (confirmation.firstFailed && confirmation.secondFailed) {
            publishEvent = true;
            await tx.checkConfirmation.delete({
              where: { monitorId: key.monitorId },
            });
            confirmation = null;
          }
        }
      } else if (classification.status === 'down' && state?.status !== 'down') {
        if (!confirmation && (!state || state.checkedAt <= key.checkedAt)) {
          confirmation = await tx.checkConfirmation.create({
            data: {
              monitorId: key.monitorId,
              checkedAt: key.checkedAt,
              startedAt: new Date(),
            },
          });
        }
      } else {
        publishEvent = true;
        if (
          classification.status !== 'down' &&
          confirmation &&
          confirmation.checkedAt <= key.checkedAt
        ) {
          await tx.checkConfirmation.delete({
            where: { monitorId: key.monitorId },
          });
          confirmation = null;
        }
      }

      saved = await tx.checkResult.create({
        data: {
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
          isRecheck: data.isRecheck,
          publishEvent,
          executionId,
        },
      });
      if (publishEvent) {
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
      }
    }
    return { saved, confirmation };
  });
  if (!outcome) return;

  if (
    !data.isRecheck &&
    outcome.confirmation?.checkedAt.getTime() ===
      outcome.saved.checkedAt.getTime()
  ) {
    const confirmationAt = outcome.saved.checkedAt.toISOString();
    for (const attempt of [1, 2] as const) {
      await checks.add(
        CHECK_JOB_NAME,
        {
          ...data,
          checkedAt: undefined,
          isRecheck: true,
          confirmation: { checkedAt: confirmationAt, attempt },
        },
        {
          jobId: `${key.monitorId}-${outcome.saved.checkedAt.getTime()}-recheck-${attempt}`,
          delay: Math.max(
            0,
            outcome.confirmation.startedAt.getTime() +
              attempt * 10_000 -
              Date.now(),
          ),
          attempts: 5,
          backoff: { type: 'exponential', delay: 1000 },
          removeOnComplete: 100,
          removeOnFail: 100,
        },
      );
    }
  }
  if (!outcome.saved.publishEvent) return;

  const event = CheckCompletedSchema.parse({
    type: EVENT_NAMES.CHECK_COMPLETED,
    monitorId: data.monitor.id,
    projectId: data.projectId,
    ownerId: data.ownerId,
    monitorName: data.monitor.name,
    monitorUrl: data.monitor.url,
    checkedAt: outcome.saved.checkedAt.toISOString(),
    status: outcome.saved.status,
    reason: outcome.saved.reason,
    statusCode: outcome.saved.statusCode,
    duration: outcome.saved.totalMs,
    correlationId: data.correlationId,
  });
  await events.add(event.type, event, {
    jobId: `${data.monitor.id}-${outcome.saved.checkedAt.getTime()}`,
  });
}

import {
  EVENT_NAMES,
  SslCheckJobSchema,
  SslExpiringSchema,
  type SslCheckJob,
  type SslExpiring,
} from '@veylance/contracts';
import type { PrismaClient } from '@veylance/db';
import { UnrecoverableError, type Job } from 'bullmq';
import type { Env } from '../../config/env.js';
import { readCertificate } from './read-certificate.js';

const thresholds = [1, 7, 14, 30] as const;
const dayMs = 86_400_000;

export async function processSsl(
  job: Pick<Job<SslCheckJob>, 'data'>,
  db: PrismaClient,
  events: {
    add(
      name: string,
      data: SslExpiring,
      options: { jobId: string },
    ): Promise<unknown>;
  },
  env: Env,
  record: (outcome: 'success' | 'error') => void,
): Promise<void> {
  const parsed = SslCheckJobSchema.safeParse(job.data);
  if (!parsed.success) throw new UnrecoverableError('Invalid SSL job data');
  const data = parsed.data;
  const monitorId = data.monitor.id;
  const origin = new URL(data.monitor.url).origin;
  if (
    !data.monitor.enabled ||
    new URL(data.monitor.url).protocol !== 'https:'
  ) {
    throw new UnrecoverableError('Invalid SSL monitor');
  }
  const [deleted, config] = await Promise.all([
    db.deletedMonitor.findUnique({ where: { monitorId } }),
    db.monitorConfig.findUnique({ where: { monitorId } }),
  ]);
  if (
    deleted ||
    !config ||
    !config.enabled ||
    config.revision !== (data.monitorRevision ?? null) ||
    config.updatedAt.getTime() !== new Date(data.monitor.updatedAt).getTime()
  )
    return;
  const checkedAt = new Date();
  const result = await readCertificate(
    data.monitor.url,
    data.monitor.timeoutSeconds * 1000,
    env.SSRF_ALLOWED_HOSTS,
  );
  record('error' in result ? 'error' : 'success');
  const current = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${monitorId}, 1))`;
    const deleted = await tx.deletedMonitor.findUnique({
      where: { monitorId },
    });
    const config = await tx.monitorConfig.findUnique({ where: { monitorId } });
    const previous = await tx.sslCertificate.findUnique({
      where: { monitorId },
    });
    if (
      deleted ||
      !config ||
      !config.enabled ||
      config.revision !== (data.monitorRevision ?? null) ||
      config.updatedAt.getTime() !==
        new Date(data.monitor.updatedAt).getTime() ||
      (previous && previous.checkedAt > checkedAt)
    )
      return false;
    if (previous && previous.origin !== origin) {
      await tx.sslCertificate.delete({ where: { monitorId } });
    }

    if ('error' in result) {
      await tx.sslCertificate.upsert({
        where: { monitorId },
        create: {
          monitorId,
          origin,
          checkedAt,
          altNames: [],
          lastError: result.error,
        },
        update: { origin, checkedAt, lastError: result.error },
      });
      return true;
    }

    const cert = result.certificate;
    await tx.sslCertificate.upsert({
      where: { monitorId },
      create: {
        monitorId,
        origin,
        checkedAt,
        ...cert,
        validFrom: new Date(cert.validFrom),
        validTo: new Date(cert.validTo),
        lastError: null,
      },
      update: {
        checkedAt,
        origin,
        ...cert,
        validFrom: new Date(cert.validFrom),
        validTo: new Date(cert.validTo),
        lastError: null,
      },
    });
    const daysRemaining = Math.ceil(
      (new Date(cert.validTo).getTime() - checkedAt.getTime()) / dayMs,
    );
    const threshold = thresholds.find((value) => daysRemaining <= value);
    if (threshold !== undefined) {
      const alreadyReached = await tx.sslExpiryEvent.findFirst({
        where: {
          monitorId,
          fingerprint: cert.fingerprint,
          threshold: { lte: threshold },
        },
      });
      if (!alreadyReached) {
        const event = SslExpiringSchema.parse({
          type: EVENT_NAMES.SSL_EXPIRING,
          monitorId,
          projectId: data.projectId,
          ownerId: data.ownerId,
          monitorName: data.monitor.name,
          host: new URL(data.monitor.url).hostname,
          expiresAt: cert.validTo,
          daysRemaining,
          threshold,
          fingerprint: cert.fingerprint,
          correlationId: data.correlationId,
        });
        await tx.sslExpiryEvent.create({
          data: {
            monitorId,
            fingerprint: cert.fingerprint,
            threshold,
            payload: event,
          },
        });
      }
    }
    return true;
  });
  if (!current) return;

  const pending = await db.sslExpiryEvent.findMany({
    where: { monitorId, publishedAt: null },
    orderBy: { threshold: 'desc' },
  });
  for (const entry of pending) {
    const event = SslExpiringSchema.parse(entry.payload);
    await events.add(event.type, event, {
      jobId: `${monitorId}-${event.fingerprint.replaceAll(':', '')}-${event.threshold}`,
    });
    await db.sslExpiryEvent.updateMany({
      where: {
        monitorId,
        fingerprint: event.fingerprint,
        threshold: event.threshold,
        publishedAt: null,
      },
      data: { publishedAt: new Date() },
    });
  }
}

import type {
  CheckClassification,
  CheckMeasurement,
  Monitor,
} from '@veylance/contracts';
import type { Env } from '../../config/env.js';
import { executeHttpCheck } from './http-check.js';

export function classifyCheck(
  measurement: CheckMeasurement,
  expectedStatusCodes: readonly number[],
  degradedThresholdMs: number,
): CheckClassification {
  if ('failure' in measurement) {
    return { status: 'down', reason: measurement.failure };
  }

  if (!expectedStatusCodes.includes(measurement.statusCode)) {
    return { status: 'down', reason: 'status' };
  }
  if (!measurement.keywordFound) return { status: 'down', reason: 'keyword' };
  return {
    status: measurement.timings.total > degradedThresholdMs ? 'degraded' : 'up',
    reason: null,
  };
}

export async function checkHttpMonitor(
  monitor: Monitor,
  env: Pick<Env, 'SSRF_ALLOWED_HOSTS' | 'CHECK_DEGRADED_THRESHOLD_MS'>,
): Promise<{
  measurement: CheckMeasurement;
  classification: CheckClassification;
}> {
  const measurement = await executeHttpCheck(monitor, env.SSRF_ALLOWED_HOSTS);
  return {
    measurement,
    classification: classifyCheck(
      measurement,
      monitor.expectedStatusCodes,
      env.CHECK_DEGRADED_THRESHOLD_MS,
    ),
  };
}

import { Redis } from 'ioredis';

export const QUEUE_PREFIX = 'veylance';

export function createQueueConnection(url: string, worker: boolean): Redis {
  return new Redis(url, {
    maxRetriesPerRequest: worker ? null : 1,
    enableOfflineQueue: worker,
    connectTimeout: 2000,
  });
}

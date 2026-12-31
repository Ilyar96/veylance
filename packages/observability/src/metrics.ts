import {
  collectDefaultMetrics,
  Counter,
  Gauge,
  Histogram,
  Registry,
  type CounterConfiguration,
  type HistogramConfiguration,
} from 'prom-client';

export function createCounter<T extends string>(
  registry: Registry,
  config: Omit<CounterConfiguration<T>, 'registers'>,
) {
  return new Counter({
    ...config,
    name: `veylance_${config.name}`,
    registers: [registry],
  });
}

export function createHistogram<T extends string>(
  registry: Registry,
  config: Omit<HistogramConfiguration<T>, 'registers'>,
) {
  return new Histogram({
    ...config,
    name: `veylance_${config.name}`,
    registers: [registry],
  });
}

export function createActiveSocketsGauge(
  registry: Registry,
  getCount: () => number,
) {
  return new Gauge({
    name: 'veylance_active_sockets',
    help: 'Locally connected realtime sockets',
    registers: [registry],
    collect() {
      this.set(getCount());
    },
  });
}

export function createHttpDurationHistogram(registry: Registry) {
  return createHistogram(registry, {
    name: 'http_request_duration_seconds',
    help: 'HTTP request duration in seconds',
    labelNames: ['method', 'route', 'status_code'] as const,
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30],
  });
}

export function createCheckMetrics(registry: Registry) {
  return {
    count: createCounter(registry, {
      name: 'checks_total',
      help: 'HTTP monitor check attempts by result',
      labelNames: ['result'] as const,
    }),
    duration: createHistogram(registry, {
      name: 'check_duration_seconds',
      help: 'HTTP monitor check duration in seconds',
      buckets: [
        0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120,
        300,
      ],
    }),
    scheduleLag: createHistogram(registry, {
      name: 'check_schedule_lag_seconds',
      help: 'Delay between scheduled and actual start of periodic HTTP checks',
      buckets: [
        0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120,
        300,
      ],
    }),
  };
}

export function createNotificationCounter(registry: Registry) {
  return createCounter(registry, {
    name: 'notification_attempts_total',
    help: 'Notification delivery attempts by channel and outcome',
    labelNames: ['channel', 'outcome'] as const,
  });
}

export function createJobFailureCounter(registry: Registry) {
  return createCounter(registry, {
    name: 'job_failures_total',
    help: 'Failed job processing attempts by queue',
    labelNames: ['queue'] as const,
  });
}

export function createJobCompletionCounter(registry: Registry) {
  return createCounter(registry, {
    name: 'job_completions_total',
    help: 'Successfully completed jobs by queue',
    labelNames: ['queue'] as const,
  });
}

export function createQueueDepthGauge(
  registry: Registry,
  collectCounts: () => Promise<
    Array<{ queue: string; state: string; count: number }>
  >,
) {
  return new Gauge({
    name: 'veylance_queue_jobs',
    help: 'Current number of jobs in each queue and state',
    labelNames: ['queue', 'state'] as const,
    registers: [registry],
    async collect() {
      const counts = await collectCounts();
      this.reset();
      for (const { queue, state, count } of counts)
        this.set({ queue, state }, count);
    },
  });
}

export function createEmailCounter(registry: Registry) {
  return createCounter(registry, {
    name: 'email_attempts_total',
    help: 'SMTP send attempts by outcome',
    labelNames: ['outcome'] as const,
  });
}

export function createSslCounter(registry: Registry) {
  return createCounter(registry, {
    name: 'ssl_checks_total',
    help: 'SSL certificate check attempts by outcome',
    labelNames: ['outcome'] as const,
  });
}

export function createMetrics(application?: 'api' | 'worker'): Registry {
  const registry = new Registry();
  if (application) registry.setDefaultLabels({ application });
  collectDefaultMetrics({ register: registry });
  return registry;
}

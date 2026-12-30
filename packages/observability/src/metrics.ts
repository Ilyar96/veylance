import { collectDefaultMetrics, Counter, Registry } from 'prom-client';

export function createEmailCounter(registry: Registry) {
  return new Counter({
    name: 'veylance_email_attempts_total',
    help: 'SMTP send attempts by outcome',
    labelNames: ['outcome'] as const,
    registers: [registry],
  });
}

export function createSslCounter(registry: Registry) {
  return new Counter({
    name: 'veylance_ssl_checks_total',
    help: 'SSL certificate check attempts by outcome',
    labelNames: ['outcome'] as const,
    registers: [registry],
  });
}

export function createMetrics(): Registry {
  const registry = new Registry();
  collectDefaultMetrics({ register: registry });
  return registry;
}

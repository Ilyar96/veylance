import { CreateMonitorRequestSchema } from '@veylance/contracts';
import type { FieldPath } from 'react-hook-form';

export type MonitorFormValues = {
  name: string;
  url: string;
  method: string;
  intervalSeconds: number;
  timeoutSeconds: number;
  expectedStatusCodes: string;
  headers: string;
  body: string;
  keyword: string;
};

const fields = [
  'name',
  'url',
  'method',
  'intervalSeconds',
  'timeoutSeconds',
  'expectedStatusCodes',
  'headers',
  'body',
  'keyword',
] as const;

export function monitorErrorField(
  path: string,
): FieldPath<MonitorFormValues> | undefined {
  const field = path.split('.')[0];
  return fields.find((candidate) => candidate === field);
}

export function parseMonitorForm(values: MonitorFormValues) {
  let headers: unknown;
  try {
    headers = JSON.parse(values.headers);
  } catch {
    return {
      success: false as const,
      errors: [
        { path: 'headers', message: 'Введите заголовки в формате JSON.' },
      ],
    };
  }
  const parsed = CreateMonitorRequestSchema.safeParse({
    ...values,
    headers,
    expectedStatusCodes: values.expectedStatusCodes
      .split(',')
      .map((code) => (code.trim() ? Number(code.trim()) : NaN)),
    body: values.body || null,
    keyword: values.keyword || null,
  });
  if (!parsed.success) {
    return {
      success: false as const,
      errors: parsed.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    };
  }
  return { success: true as const, data: parsed.data };
}

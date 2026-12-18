import { CreateMonitorRequestSchema } from '@veylance/contracts';
import { describe, expect, it } from 'vitest';
import {
  monitorErrorField,
  parseMonitorForm,
  type MonitorFormValues,
} from './monitor-form-model';

const valid: MonitorFormValues = {
  name: 'API',
  url: 'https://example.com',
  method: 'GET',
  intervalSeconds: 60,
  timeoutSeconds: 10,
  expectedStatusCodes: '200, 204',
  headers: '{"Accept":"application/json"}',
  body: '',
  keyword: '',
};

describe('monitor form', () => {
  it('prepares the contract payload without accepting invalid codes or JSON', () => {
    expect(parseMonitorForm(valid)).toEqual({
      success: true,
      data: {
        ...valid,
        expectedStatusCodes: [200, 204],
        headers: { Accept: 'application/json' },
        body: null,
        keyword: null,
      },
    });
    expect(parseMonitorForm({ ...valid, headers: '{' })).toMatchObject({
      success: false,
      errors: [{ path: 'headers' }],
    });
    expect(
      parseMonitorForm({ ...valid, expectedStatusCodes: '200,' }),
    ).toMatchObject({
      success: false,
      errors: [{ path: 'expectedStatusCodes.1' }],
    });
  });

  it('uses the same validation messages as the API contract', () => {
    const input = { ...valid, url: 'ftp://example.com', intervalSeconds: 29 };
    const result = parseMonitorForm(input);
    const contract = CreateMonitorRequestSchema.safeParse({
      ...input,
      expectedStatusCodes: [200, 204],
      headers: { Accept: 'application/json' },
      body: null,
      keyword: null,
    });
    expect(result.success).toBe(false);
    expect(contract.success).toBe(false);
    if (!result.success && !contract.success) {
      expect(result.errors).toEqual(
        contract.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      );
    }
  });

  it('maps nested API validation paths to their form control', () => {
    expect(monitorErrorField('headers.Accept')).toBe('headers');
    expect(monitorErrorField('expectedStatusCodes.0')).toBe(
      'expectedStatusCodes',
    );
    expect(monitorErrorField('unknown')).toBeUndefined();
  });
});

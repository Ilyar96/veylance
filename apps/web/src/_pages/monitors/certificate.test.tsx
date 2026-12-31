// @vitest-environment jsdom

import { render, screen } from '@testing-library/react';
import { MonitorSchema, type SslCertificateSummary } from '@veylance/contracts';
import { expect, it } from 'vitest';
import { CertificateBadge, currentCertificate } from './certificate';

it('distinguishes expiry and trust errors and excludes HTTP and old origins', () => {
  const certificate: SslCertificateSummary = {
    monitorId: '22222222-2222-4222-8222-222222222222',
    origin: 'https://example.com',
    checkedAt: '2026-01-01T00:00:00.000Z',
    validTo: '2026-01-15T00:00:00.000Z',
    expired: false,
    daysRemaining: 14,
    issuer: { CN: 'Issuer' },
    trustError: null,
    lastError: null,
  };
  const monitor = MonitorSchema.parse({
    id: certificate.monitorId,
    projectId: '11111111-1111-4111-8111-111111111111',
    name: 'Site',
    url: 'https://example.com',
    method: 'GET',
    intervalSeconds: 60,
    timeoutSeconds: 10,
    expectedStatusCodes: [200],
    headers: {},
    body: null,
    keyword: null,
    enabled: true,
    createdAt: certificate.checkedAt,
    updatedAt: certificate.checkedAt,
  });
  expect(currentCertificate(monitor, [certificate])).toEqual(certificate);
  expect(
    currentCertificate({ ...monitor, url: 'http://example.com' }, [
      certificate,
    ]),
  ).toBeUndefined();
  expect(
    currentCertificate({ ...monitor, url: 'https://other.example.com' }, [
      certificate,
    ]),
  ).toBeUndefined();
  const { rerender } = render(<CertificateBadge certificate={certificate} />);
  expect(screen.getByText('Скоро истекает: 14 дн.')).toBeTruthy();
  rerender(
    <CertificateBadge
      certificate={{ ...certificate, trustError: 'UNTRUSTED' }}
    />,
  );
  expect(screen.getByText('Ошибка сертификата')).toBeTruthy();
  rerender(
    <CertificateBadge
      certificate={{
        ...certificate,
        expired: true,
        trustError: 'CERT_HAS_EXPIRED',
      }}
    />,
  );
  expect(screen.getByText('Сертификат истёк')).toBeTruthy();
});

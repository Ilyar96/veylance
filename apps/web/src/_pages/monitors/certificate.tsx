import type { Monitor, SslCertificateSummary } from '@veylance/contracts';
import { Badge } from '@/shared/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/ui/card';

export function currentCertificate(
  monitor: Monitor,
  certificates: SslCertificateSummary[],
) {
  const url = new URL(monitor.url);
  if (url.protocol !== 'https:') return undefined;
  return certificates.find(
    (certificate) =>
      certificate.monitorId === monitor.id && certificate.origin === url.origin,
  );
}

export function CertificateBadge({
  certificate,
}: {
  certificate: SslCertificateSummary | undefined;
}) {
  if (!certificate) return null;
  if (certificate.expired)
    return <Badge variant="down">Сертификат истёк</Badge>;
  if (certificate.trustError || certificate.lastError)
    return <Badge variant="down">Ошибка сертификата</Badge>;
  if (!certificate.validTo || certificate.daysRemaining === null)
    return <Badge variant="pending">Нет данных сертификата</Badge>;
  if (certificate.daysRemaining <= 30)
    return (
      <Badge variant="degraded">
        Скоро истекает: {certificate.daysRemaining} дн.
      </Badge>
    );
  return (
    <Badge variant="up">Сертификат: {certificate.daysRemaining} дн.</Badge>
  );
}

export function CertificateDetails({
  certificate,
}: {
  certificate: SslCertificateSummary | undefined;
}) {
  if (!certificate) return <p>Данные сертификата пока недоступны.</p>;
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>SSL-сертификат</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col items-start gap-3">
        <CertificateBadge certificate={certificate} />
        <p>Истекает: {certificate.validTo ?? '—'}</p>
        <p className="break-all">
          Издатель:{' '}
          {certificate.issuer ? JSON.stringify(certificate.issuer) : '—'}
        </p>
        <p className="break-all">
          Ошибка доверия: {certificate.trustError ?? 'нет'}
        </p>
        {certificate.lastError && (
          <p className="break-all">Ошибка проверки: {certificate.lastError}</p>
        )}
      </CardContent>
    </Card>
  );
}

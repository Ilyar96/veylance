export type CheckStatus = 'up' | 'degraded' | 'down';

export type CheckFailureReason =
  | 'timeout'
  | 'dns'
  | 'tls'
  | 'connection'
  | 'ssrf'
  | 'redirect'
  | 'status'
  | 'keyword';

export interface CheckTimings {
  dns: number;
  tcp: number | null;
  tls: number | null;
  ttfb: number | null;
  total: number;
}

export type CheckMeasurement =
  | { timings: CheckTimings; failure: CheckFailureReason }
  | { timings: CheckTimings; statusCode: number; keywordFound: boolean };

export type CheckClassification =
  | { status: 'up' | 'degraded'; reason: null }
  | { status: 'down'; reason: CheckFailureReason };

import type { CheckCompleted } from '@veylance/contracts';

export function incidentAction(
  hasOpenIncident: boolean,
  status: CheckCompleted['status'],
): 'open' | 'resolve' | 'none' {
  if (!hasOpenIncident && status === 'down') return 'open';
  if (hasOpenIncident && status !== 'down') return 'resolve';
  return 'none';
}

import { Suspense } from 'react';
import { IncidentsPage } from '@/_pages/incidents';
import { Skeleton } from '@/shared/ui';

export default function Page() {
  return (
    <Suspense fallback={<Skeleton label="Загрузка инцидентов" />}>
      <IncidentsPage />
    </Suspense>
  );
}

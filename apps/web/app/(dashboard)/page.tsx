import { Suspense } from 'react';
import { MonitorsPage } from '@/_pages/monitors';
import { Skeleton } from '@/shared/ui';

export default function Page() {
  return (
    <Suspense fallback={<Skeleton label="Загрузка мониторов" />}>
      <MonitorsPage />
    </Suspense>
  );
}

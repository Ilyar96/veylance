import { SettingsPage } from '@/_pages/settings';
import { Skeleton } from '@/shared/ui';
import { Suspense } from 'react';

export default function Page() {
  return (
    <Suspense fallback={<Skeleton label="Загрузка настроек" />}>
      <SettingsPage />
    </Suspense>
  );
}

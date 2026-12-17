'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { apiClient } from '@/shared/api/client';
import { Skeleton } from '@/shared/ui';

export function SessionGate({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const queryClient = useQueryClient();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    apiClient.setSessionLostHandler(() => {
      queryClient.clear();
      document.cookie = 'veylance_session=; Path=/; Max-Age=0; SameSite=Strict';
      window.location.replace('/login?session=expired');
    });
    void apiClient.restore().then(
      () => {
        if (active) setReady(true);
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, [queryClient]);

  return ready ? (
    children
  ) : (
    <main className="p-6">
      <Skeleton label="Восстановление сессии" />
    </main>
  );
}

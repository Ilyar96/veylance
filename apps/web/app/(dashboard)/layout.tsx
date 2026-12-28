import { Shell } from '@/_app/shell';
import { SessionGate } from '@/_app/session';
import { RealtimeProvider } from '@/shared/realtime';
import { Suspense } from 'react';

export default function DashboardLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <SessionGate>
      <RealtimeProvider>
        <Suspense>
          <Shell>{children}</Shell>
        </Suspense>
      </RealtimeProvider>
    </SessionGate>
  );
}

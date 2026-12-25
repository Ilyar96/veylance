import { Shell } from '@/_app/shell';
import { SessionGate } from '@/_app/session';
import { RealtimeProvider } from '@/shared/realtime';

export default function DashboardLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <SessionGate>
      <RealtimeProvider>
        <Shell>{children}</Shell>
      </RealtimeProvider>
    </SessionGate>
  );
}

import { Shell } from '@/_app/shell';

export default function DashboardLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return <Shell>{children}</Shell>;
}

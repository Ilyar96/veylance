import { MonitorDetailsPage } from '@/_pages/monitors/details';

export default async function Page({
  params,
}: {
  params: Promise<{ projectId: string; monitorId: string }>;
}) {
  const { projectId, monitorId } = await params;
  return <MonitorDetailsPage projectId={projectId} monitorId={monitorId} />;
}

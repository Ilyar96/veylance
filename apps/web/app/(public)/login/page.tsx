import { AuthPage } from '@/_pages/auth';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ session?: string }>;
}) {
  const { session } = await searchParams;
  return <AuthPage mode="login" sessionExpired={session === 'expired'} />;
}

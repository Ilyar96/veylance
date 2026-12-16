export function getApiOrigin(
  value: string | undefined = process.env.API_ORIGIN,
): string {
  const origin = value ?? 'http://127.0.0.1:3000';
  const url = new URL(origin);
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      'API_ORIGIN must be an HTTP(S) origin without credentials or a path',
    );
  }
  return url.origin;
}

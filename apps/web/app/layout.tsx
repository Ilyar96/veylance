import type { Metadata, Viewport } from 'next';
import { Providers } from '@/_app/providers';
import './globals.css';

export const metadata: Metadata = {
  title: 'Veylance',
  description: 'Мониторинг сайтов и API',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ru" suppressHydrationWarning>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}

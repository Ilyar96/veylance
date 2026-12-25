import type { NextConfig } from 'next';
import { getApiOrigin } from './src/shared/config/env';

const config: NextConfig = {
  output: process.env.NEXT_STANDALONE === '1' ? 'standalone' : undefined,
  rewrites() {
    return Promise.resolve([
      { source: '/api/:path*', destination: `${getApiOrigin()}/api/:path*` },
      {
        source: '/socket.io/:path*',
        destination: `${getApiOrigin()}/socket.io/`,
      },
    ]);
  },
};

export default config;

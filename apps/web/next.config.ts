import type { NextConfig } from 'next';
import { getApiOrigin } from './src/shared/config/env';

const config: NextConfig = {
  rewrites() {
    return Promise.resolve([
      { source: '/api/:path*', destination: `${getApiOrigin()}/api/:path*` },
    ]);
  },
};

export default config;

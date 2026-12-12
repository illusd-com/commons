import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  serverExternalPackages: ['@libsql/client', 'sharp'],
  async rewrites() {
    return [
      { source: '/privacy', destination: '/legal/privacy' },
      { source: '/terms', destination: '/legal/terms' },
    ];
  },
};

export default nextConfig;

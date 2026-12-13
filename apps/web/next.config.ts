import type { NextConfig } from 'next';

const apiUrl = process.env.API_URL ?? 'http://localhost:4000';

const nextConfig: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  transpilePackages: ['@enviro/shared'],
  // Training videos can take a while to upload on a slow connection.
  experimental: { proxyTimeout: 30 * 60 * 1000 },
  // The browser talks to /api on the same address; Next passes it to the API server.
  // This keeps sign-in cookies first-party and avoids cross-site issues.
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${apiUrl}/api/:path*` }];
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(self), fullscreen=(self "https://www.youtube-nocookie.com" "https://player.vimeo.com")' },
        ],
      },
    ];
  },
};

export default nextConfig;

import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [
      { source: '/:path*', headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Permissions-Policy', value: 'camera=(), geolocation=(), microphone=(self)' },
      ] },
      { source: '/api/:path*', headers: [
        { key: 'Cache-Control', value: 'no-store' },
      ] },
    ];
  },

  // Lint runs during the build. The previous setting silenced it to hide
  // findings in vendored components; those are excluded in eslint.config.mjs
  // instead, so a real problem in application code fails the build again.
  // Keep the ~73MB corpus out of the serverless functions. The corpus
  // ships as static assets (public/corpus) and the corpus tool loads
  // it as data at runtime (fs locally, the site's own static URLs on
  // serverless hosts) — it must not be bundled into a function.
  outputFileTracingExcludes: {
    '/api/corpus-export': ['./public/corpus/**'],
    '/api/corpus-search': ['./public/corpus/**'],
    '/api/open-researcher': ['./public/corpus/**'],
    '/api/open-researcher/follow-up': ['./public/corpus/**'],
  },
};

export default nextConfig;

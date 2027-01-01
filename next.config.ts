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
  // The corpus is a release asset, not a remote dependency. Vercel serves
  // public files from a CDN, so dynamic filesystem reads do not automatically
  // include these assets in the functions. Explicitly trace the complete
  // compressed corpus into only the three handlers that load it. This keeps
  // the deployed manifest and data on the same revision and avoids requests
  // back to a protected preview host or reliance on VERCEL_URL.
  outputFileTracingIncludes: {
    '/api/corpus-export': ['./public/corpus/**/*'],
    '/api/corpus-search': ['./public/corpus/**/*'],
    '/api/open-researcher': ['./public/corpus/**/*'],
  },
};

export default nextConfig;

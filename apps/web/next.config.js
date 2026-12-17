import { withSentryConfig } from '@sentry/nextjs';

/**
 * Content Security Policy for the WITHUS web application.
 *
 * Rules:
 * - script-src: self + nonces (handled by middleware) + Sentry CDN
 * - connect-src: self + API + Sentry + WebSocket for HMR in dev
 * - frame-ancestors: none (clickjacking prevention)
 * - upgrade-insecure-requests: enforced in production
 */
const isDev = process.env.NODE_ENV === 'development';

const CSP = [
  "default-src 'self'",
  // Scripts: self + inline needed for Next.js App Router hydration
  "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
  // Styles: self + inline needed for Tailwind/CSS-in-JS
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  // Fonts: Google Fonts
  "font-src 'self' https://fonts.gstatic.com",
  // Images: self + data URIs (for inline SVGs)
  "img-src 'self' data: blob:",
  // API + Sentry + WebSocket (dev HMR)
  isDev
    ? "connect-src 'self' http://localhost:4000 ws://localhost:3000 https://sentry.io https://*.sentry.io"
    // Note: Replaced old backend (withus-yy5i.onrender.com) with new backend (sdap.onrender.com) per user request
    // : `connect-src 'self' ${process.env.NEXT_PUBLIC_API_URL ? new URL(process.env.NEXT_PUBLIC_API_URL.startsWith('http') ? process.env.NEXT_PUBLIC_API_URL : `https://${process.env.NEXT_PUBLIC_API_URL}`).origin : 'https://withus-yy5i.onrender.com'} https://sentry.io https://*.sentry.io`,
    : `connect-src 'self' ${process.env.NEXT_PUBLIC_API_URL ? new URL(process.env.NEXT_PUBLIC_API_URL.startsWith('http') ? process.env.NEXT_PUBLIC_API_URL : `https://${process.env.NEXT_PUBLIC_API_URL}`).origin : 'https://sdap.onrender.com'} https://sentry.io https://*.sentry.io`,
  // No iframes
  "frame-src 'none'",
  // No plugins
  "object-src 'none'",
  // Prevent base tag hijacking
  "base-uri 'self'",
  // Only allow form submissions to self
  "form-action 'self'",
  // Prevent embedding
  "frame-ancestors 'none'",
  // Upgrade insecure in production
  ...(isDev ? [] : ['upgrade-insecure-requests']),
]
  .filter(Boolean)
  .join('; ');

const securityHeaders = [
  {
    key: 'Content-Security-Policy',
    value: CSP,
  },
  {
    key: 'X-Frame-Options',
    value: 'DENY',
  },
  {
    key: 'X-Content-Type-Options',
    value: 'nosniff',
  },
  {
    key: 'Referrer-Policy',
    value: 'strict-origin-when-cross-origin',
  },
  {
    key: 'Permissions-Policy',
    value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), magnetometer=()',
  },
  {
    key: 'X-DNS-Prefetch-Control',
    value: 'on',
  },
  // HSTS — applied only in production (CDN/proxy should handle this, belt+suspenders)
  ...(isDev
    ? []
    : [
        {
          key: 'Strict-Transport-Security',
          value: 'max-age=31536000; includeSubDomains; preload',
        },
      ]),
  {
    key: 'Cross-Origin-Opener-Policy',
    value: 'same-origin',
  },
  {
    key: 'Cross-Origin-Embedder-Policy',
    value: 'require-corp',
  },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ['@repo/ui', '@repo/types', '@repo/db', '@repo/config'],
  output: 'standalone',

  async headers() {
    return [
      {
        // Apply security headers to all routes
        source: '/(.*)',
        headers: securityHeaders,
      },
      {
        // Safe revalidation cache for stable public assets (images, icons, vectors)
        source: '/:path*(png|jpg|jpeg|svg|webp|ico)',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=86400, stale-while-revalidate=604800',
          },
        ],
      },
    ];
  },

  // Disable powered-by header
  poweredByHeader: false,

  async rewrites() {
    // Proxy requests through Next.js so cookies become 1st-party.
    // This bypasses Safari/Chrome strict 3rd-party cookie blocking!
    // Note: Replaced old backend (withus-yy5i.onrender.com) with new backend (sdap.onrender.com) per user request
    // const backendUrl = process.env.NEXT_PUBLIC_API_URL || 'https://withus-yy5i.onrender.com/api/v1';
    const backendUrl = process.env.NEXT_PUBLIC_API_URL || 'https://sdap.onrender.com/api/v1';

    // Marketing landing page (separate deployment) served on this same domain:
    // "/" and the landing's own asset paths are proxied to LANDING_URL; every other
    // route (/login, /dashboard, ...) stays in this app. The landing serves its
    // Next.js build under /_landing (assetPrefix) so it never collides with our /_next.
    const landingUrl = process.env.LANDING_URL?.replace(/\/+$/, '');
    const landingPaths = [
      '/_landing/:path*',
      '/images/:path*',
      '/videos/:path*',
      '/hero-video/:path*',
      '/seo/:path*',
      '/ajax/:path*',
      '/3.4.17',
      '/withus-pitchdeck.js',
      '/api/contact',
    ];

    return {
      // beforeFiles so the landing wins over app/page.tsx (which redirects to /dashboard)
      beforeFiles: landingUrl ? [{ source: '/', destination: `${landingUrl}/` }] : [],
      afterFiles: [
        {
          source: '/api/v1/:path*',
          destination: `${backendUrl}/:path*`,
        },
        // OAuth 2.1 / RFC 9728 / RFC 8414 discovery routes for Remote MCP (ChatGPT, Claude, Cursor).
        // Static /.well-known/assetlinks.json remains completely untouched.
        {
          source: '/.well-known/oauth-protected-resource',
          destination: `${backendUrl}/mcp/well-known/oauth-protected-resource`,
        },
        {
          source: '/.well-known/oauth-protected-resource/:path*',
          destination: `${backendUrl}/mcp/well-known/oauth-protected-resource`,
        },
        {
          source: '/.well-known/oauth-authorization-server',
          destination: `${backendUrl}/mcp/well-known/oauth-authorization-server`,
        },
        {
          source: '/.well-known/oauth-authorization-server/:path*',
          destination: `${backendUrl}/mcp/well-known/oauth-authorization-server`,
        },
        ...(landingUrl
          ? landingPaths.map(source => ({ source, destination: `${landingUrl}${source}` }))
          : []),
      ],
      fallback: [],
    };
  },
};

export default withSentryConfig(nextConfig, {
  silent: true,
  disableLogger: true,
  widenClientFileUpload: true,
  hideSourceMaps: true,
  disableServerWebpackPlugin: !process.env.SENTRY_AUTH_TOKEN,
  disableClientWebpackPlugin: !process.env.NEXT_PUBLIC_SENTRY_DSN,
});

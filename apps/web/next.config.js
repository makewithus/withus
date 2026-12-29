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

const apiOrigin = (() => {
  const raw = process.env.NEXT_PUBLIC_API_URL;
  if (raw) {
    try {
      return new URL(raw.startsWith('http') ? raw : `https://${raw}`).origin;
    } catch {
      // fall through to default
    }
  }
  return isDev ? 'http://localhost:4000' : 'https://sdap.onrender.com';
})();

const CSP = [
  "default-src 'self'",
  // Scripts: self + inline needed for Next.js App Router hydration + Razorpay Checkout
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://*.razorpay.com",
  // Styles: self + inline needed for Tailwind/CSS-in-JS
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  // Fonts: Google Fonts
  "font-src 'self' https://fonts.gstatic.com",
  // Images: self + data URIs (for inline SVGs) + Razorpay checkout assets
  "img-src 'self' data: blob: https://*.razorpay.com",
  // API + Sentry + Razorpay + WebSocket (dev HMR)
  isDev
    ? `connect-src 'self' ${apiOrigin} ws://localhost:3000 https://*.razorpay.com https://sentry.io https://*.sentry.io`
    : `connect-src 'self' ${apiOrigin} https://*.razorpay.com https://sentry.io https://*.sentry.io`,
  // Allow Razorpay Checkout modal iframe cleanly while denying arbitrary framing
  "frame-src 'self' https://*.razorpay.com",
  // No plugins
  "object-src 'none'",
  // Prevent base tag hijacking
  "base-uri 'self'",
  // Allow form submissions to self, API (Razorpay callback redirect), and Razorpay endpoints
  `form-action 'self' ${apiOrigin} https://*.razorpay.com`,
  // Prevent embedding
  "frame-ancestors 'none'",
  // Upgrade insecure in production
  ...(isDev ? [] : ['upgrade-insecure-requests']),
]
  .filter(Boolean)
  .join('; ');

const baseSecurityHeaders = [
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
];

// Default isolation headers for app routes (no 3rd-party payment scripts)
const defaultRouteSecurityHeaders = [
  ...baseSecurityHeaders,
  {
    key: 'Permissions-Policy',
    value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), magnetometer=()',
  },
  {
    key: 'Cross-Origin-Opener-Policy',
    value: 'same-origin',
  },
  {
    key: 'Cross-Origin-Embedder-Policy',
    value: 'require-corp',
  },
];

// Billing/Checkout routes load https://checkout.razorpay.com/v1/checkout.js (CDN without CORP)
// and open external UPI/3DS/bank authentication popups.
const billingRouteSecurityHeaders = [
  ...baseSecurityHeaders,
  {
    key: 'Permissions-Policy',
    value: 'camera=(), microphone=(), geolocation=(), payment=(self "https://checkout.razorpay.com" "https://api.razorpay.com"), usb=(), magnetometer=()',
  },
  {
    key: 'Cross-Origin-Opener-Policy',
    value: 'same-origin-allow-popups',
  },
  {
    key: 'Cross-Origin-Embedder-Policy',
    value: 'unsafe-none',
  },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ['@repo/ui', '@repo/types', '@repo/db', '@repo/config'],
  output: 'standalone',

  async headers() {
    return [
      {
        // Apply billing-compatible headers to pricing & Razorpay checkout routes
        source: '/pricing',
        headers: billingRouteSecurityHeaders,
      },
      {
        source: '/billing/:path*',
        headers: billingRouteSecurityHeaders,
      },
      {
        // Keep strict isolation headers on all non-billing routes
        source: '/((?!pricing$|billing/).*)',
        headers: defaultRouteSecurityHeaders,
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
      '/api/contact',
    ];

    return {
      // beforeFiles so the landing wins over app/page.tsx (which redirects to /dashboard)
      beforeFiles: landingUrl
        ? [
            { source: '/', destination: `${landingUrl}/` },
            { source: '/withus-pitchdeck.js', destination: `${landingUrl}/withus-pitchdeck.js` },
          ]
        : [],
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

import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

const DEFAULT_SERVER_ACTION_ORIGINS = [
  "https://local.dev:3443",
  "https://ventry.localhost:3443",
  "http://localhost:3000",
  "https://ventry.m-loeffler.de",
  "https://dev-ventry.m-loeffler.de",
];

const SERVER_ACTION_URL_ENV_KEYS = [
  "BETTER_AUTH_URL",
  "NEXTAUTH_URL",
  "DEV_URL",
  "PROD_URL",
  "PROD_AUTH_URL",
] as const;

function normalizeOrigin(value: string | undefined): string | null {
  if (!value) {
    return null;
  }

  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

function getTrustedOrigins() {
  // Production trusts only its configured URLs: the dev host is same-site and runs unreviewed branches.
  const origins = new Set(process.env.NODE_ENV === "production" ? [] : DEFAULT_SERVER_ACTION_ORIGINS);

  for (const key of SERVER_ACTION_URL_ENV_KEYS) {
    const origin = normalizeOrigin(process.env[key]);
    if (origin) {
      origins.add(origin);
    }
  }

  const explicitOrigins = process.env.BETTER_AUTH_TRUSTED_ORIGINS?.split(",") ?? [];
  for (const value of explicitOrigins) {
    const origin = normalizeOrigin(value.trim());
    if (origin) {
      origins.add(origin);
    }
  }

  return [...origins];
}

function validateSecurityConfig() {
  if (!process.env.BETTER_AUTH_URL && !process.env.NEXTAUTH_URL) {
    throw new Error("Missing required environment variables: BETTER_AUTH_URL or NEXTAUTH_URL");
  }
}

// Validate security configuration on startup
try {
  validateSecurityConfig();
} catch (error) {
  console.error('Security Configuration Error:', error);
  process.exit(1);
}

const BASE_SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "geolocation=(self), microphone=(), camera=(self)" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
];

const STRIPE_ORIGINS = "https://js.stripe.com https://connect-js.stripe.com";
const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";

const PAGE_CSP = [
  `script-src 'self' 'unsafe-inline' ${process.env.NODE_ENV === "production" ? "" : "'unsafe-eval' "}${STRIPE_ORIGINS} ${TURNSTILE_ORIGIN}`,
  `frame-src 'self' ${STRIPE_ORIGINS} https://hooks.stripe.com ${TURNSTILE_ORIGIN} https://www.openstreetmap.org https://t.me`,
  "script-src-attr 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  async headers() {
    return [
      {
        // Pages. 'unsafe-inline' stays: a nonce CSP forces dynamic rendering, which fights cacheComponents.
        source: "/:path*",
        headers: [...BASE_SECURITY_HEADERS, { key: "Content-Security-Policy", value: PAGE_CSP }],
      },
      {
        // API responses are JSON or printable HTML (badges): never run script there (#177).
        source: "/api/:path*",
        headers: [
          { key: "Content-Security-Policy", value: "default-src 'none'; img-src * data: blob:; style-src 'unsafe-inline'; font-src * data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" },
        ],
      },
      {
        // An old service worker would keep serving an old companion.
        source: "/sw.js",
        headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }],
      },
    ];
  },
  allowedDevOrigins: ['localhost', 'local.dev', 'ventry.localhost'],
  cacheComponents: true,
  experimental: {
    serverActions: {
      allowedOrigins: getTrustedOrigins(),
    },
    serverSourceMaps: true,
  },
  /* config options here */
  images: {
    contentSecurityPolicy: "default-src 'self'; script-src 'none'; sandbox;",
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'lh3.googleusercontent.com',
        port: '',
        pathname: '/**'
      },
      {
        protocol: 'https',
        hostname: 'github.githubassets.com',
        port: '',
        pathname: '/**'
      },
      {
        protocol: 'https',
        hostname: 'avatars.githubusercontent.com',
        port: '',
        pathname: '/**'
      },
      {
        protocol: 'https',
        hostname: 'itpwjkidppeoypefvvxe.supabase.co',
        port: '',
        pathname: '/**'
      },
      {
        protocol: 'https',
        hostname: 'wcqfkfwzygvzgjqqsezb.supabase.co',
        port: '',
        pathname: '/**'
      }
    ]
  }
};

// Files named *.debug.ts are routes only under `next dev`. `next build` does not know them, so no deployment contains them.
export default function config(phase: string): NextConfig {
  const pageExtensions = ["tsx", "ts", "jsx", "js"];
  return { ...nextConfig, pageExtensions: phase === PHASE_DEVELOPMENT_SERVER ? [...pageExtensions, "debug.ts"] : pageExtensions };
}

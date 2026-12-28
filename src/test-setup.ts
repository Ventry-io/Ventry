import "@testing-library/jest-dom/vitest";

// Fixed values, so that no test ever reaches a developer database or depends on a local env file.
process.env.APP_ENV = "test";
process.env.TURNSTILE_ENABLED = "false";
process.env.DATABASE_URL = "postgresql://test:test@127.0.0.1:1/test";
// Signs ticket QR codes (src/lib/tickets/qr-token.ts).
process.env.BETTER_AUTH_SECRET ||= "test-secret";

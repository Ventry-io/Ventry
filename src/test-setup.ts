import "@testing-library/jest-dom/vitest";

// Signs ticket QR codes (src/lib/tickets/qr-token.ts).
process.env.BETTER_AUTH_SECRET ||= "test-secret";

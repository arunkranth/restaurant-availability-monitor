import crypto from "node:crypto";

process.env.NODE_ENV = "test";
process.env.APP_URL = "http://localhost";
process.env.API_PORT = "4001";
process.env.WEB_APP_ORIGIN = "http://localhost:5173";
process.env.FROM_EMAIL = "monitor@example.com";
process.env.ALERT_EMAIL = "ops@example.com";
process.env.SMTP_HOST = "localhost";
process.env.SMTP_PORT = "1025";
process.env.SCRAPER_SHARED_SECRET = "test-secret";
process.env.API_RATE_LIMIT_WINDOW_MS = "60000";
process.env.API_RATE_LIMIT_MAX = "100";
process.env.DATABASE_URL = process.env.DATABASE_URL ?? "postgresql://test:test@localhost:5432/test";

if (!globalThis.crypto || typeof globalThis.crypto.getRandomValues !== "function") {
  const { webcrypto } = crypto;
  if (webcrypto && typeof webcrypto.getRandomValues === "function") {
    globalThis.crypto = webcrypto;
  } else {
    globalThis.crypto = {
      getRandomValues: (buffer) => crypto.randomFillSync(buffer)
    };
  }
}

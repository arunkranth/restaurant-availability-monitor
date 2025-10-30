import dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

const envSchema = z.object({
  APP_URL: z.string().url(),
  SCRAPER_PORT: z.coerce.number().int().positive(),
  API_BASE_URL: z.string().url(),
  SCRAPE_INTERVAL_MS: z.coerce.number().int().positive(),
  SCRAPER_SHARED_SECRET: z.string().min(1)
});

const env = envSchema.parse(process.env);

export const config = {
  appUrl: env.APP_URL,
  port: env.SCRAPER_PORT,
  apiBaseUrl: env.API_BASE_URL.replace(/\/$/, ""),
  intervalMs: env.SCRAPE_INTERVAL_MS,
  sharedSecret: env.SCRAPER_SHARED_SECRET,
  requestTimeoutMs: 15000
};

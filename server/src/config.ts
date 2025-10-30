import dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

const envSchema = z.object({
  APP_URL: z.string().url(),
  API_PORT: z.coerce.number().int().positive(),
  WEB_APP_ORIGIN: z.string().url(),
  FROM_EMAIL: z.string().email(),
  ALERT_EMAIL: z.string().email(),
  SMTP_HOST: z.string().min(1),
  SMTP_PORT: z.coerce.number().int().positive(),
  SCRAPER_SHARED_SECRET: z.string().min(1),
  API_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive(),
  API_RATE_LIMIT_MAX: z.coerce.number().int().positive()
});

const env = envSchema.parse(process.env);

export const config = {
  appUrl: env.APP_URL,
  apiPort: env.API_PORT,
  webAppOrigin: env.WEB_APP_ORIGIN,
  email: {
    from: env.FROM_EMAIL,
    alertRecipient: env.ALERT_EMAIL,
    smtpHost: env.SMTP_HOST,
    smtpPort: env.SMTP_PORT
  },
  auth: {
    scraperSharedSecret: env.SCRAPER_SHARED_SECRET
  },
  security: {
    rateLimit: {
      windowMs: env.API_RATE_LIMIT_WINDOW_MS,
      max: env.API_RATE_LIMIT_MAX
    }
  }
};

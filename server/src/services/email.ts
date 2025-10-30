import nodemailer from "nodemailer";
import { config } from "../config.js";

const transporter = nodemailer.createTransport({
  host: config.email.smtpHost,
  port: config.email.smtpPort,
  secure: false
});

type AlertEmailPayload = {
  locationName: string;
  locality?: string;
  platform: string;
  city: string;
  currentStatus: string;
  previousStatus?: string | null;
  observedAt: Date;
  url: string;
  mismatchReason?: string;
};

export async function sendAlertEmail(payload: AlertEmailPayload): Promise<void> {
  const subject = `⚠ Availability alert: ${payload.locationName} is ${payload.currentStatus}`;

  const lines = [
    `Location: ${payload.locationName}`,
    payload.locality ? `Locality: ${payload.locality}` : undefined,
    `Platform: ${payload.platform}`,
    `City: ${payload.city}`,
    `Observed at: ${payload.observedAt.toISOString()}`,
    `Current status: ${payload.currentStatus}`,
    payload.previousStatus ? `Previous status: ${payload.previousStatus}` : undefined,
    payload.mismatchReason ? `Reason: ${payload.mismatchReason}` : undefined,
    `Listing URL: ${payload.url}`
  ].filter(Boolean);

  await transporter.sendMail({
    from: config.email.from,
    to: config.email.alertRecipient,
    subject,
    text: lines.join("\n")
  });
}

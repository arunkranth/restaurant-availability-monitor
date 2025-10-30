import cors from "cors";
import express, { NextFunction, Request, Response } from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { DateTime } from "luxon";
import { AvailabilityStatus, PrismaClient } from "@prisma/client";
import { ZodError, z } from "zod";
import { config } from "./config.js";
import { prisma } from "./prisma.js";
import { sendAlertEmail } from "./services/email.js";

export const requireSecret = (req: Request, res: Response, next: NextFunction) => {
  const token = req.header("x-scraper-secret");
  if (!token || token !== config.auth.scraperSharedSecret) {
    return res.status(401).json({ error: "unauthorized" });
  }
  return next();
};

type OperatingHourRecord = {
  dayOfWeek: number;
  openTime: string;
  closeTime: string;
};

const parseTimeParts = (time: string): { hour: number; minute: number } => {
  const [hourStr, minuteStr] = time.split(":");
  return { hour: Number(hourStr), minute: Number(minuteStr) };
};

const closesNextDay = (entry: OperatingHourRecord): boolean => {
  const open = parseTimeParts(entry.openTime);
  const close = parseTimeParts(entry.closeTime);
  if (Number.isNaN(open.hour) || Number.isNaN(close.hour)) {
    return false;
  }
  if (close.hour < open.hour) {
    return true;
  }
  if (close.hour === open.hour && close.minute <= open.minute) {
    return true;
  }
  return false;
};

const computeWindowState = (openingHours: OperatingHourRecord[], timezone: string) => {
  if (!openingHours || openingHours.length === 0) {
    return { expectedOpen: false, window: null as null | { openTime: string; closeTime: string; isOpenNow: boolean } };
  }

  const now = DateTime.utc().setZone(timezone).startOf("minute");
  const todayBase = now.startOf("day");

  const buildWindow = (entry: OperatingHourRecord, base: DateTime) => {
    const openParts = parseTimeParts(entry.openTime);
    const closeParts = parseTimeParts(entry.closeTime);

    let open = base.plus({ hours: openParts.hour, minutes: openParts.minute });
    let close = base.plus({ hours: closeParts.hour, minutes: closeParts.minute });

    if (close <= open) {
      close = close.plus({ days: 1 });
    }

    return { open, close, entry };
  };

  const todayWindows = openingHours
    .filter((entry) => entry.dayOfWeek === now.weekday)
    .map((entry) => buildWindow(entry, todayBase));

  const previousDayIndex = now.weekday === 1 ? 7 : now.weekday - 1;
  const previousBase = todayBase.minus({ days: 1 });

  const previousOvernight = openingHours
    .filter((entry) => entry.dayOfWeek === previousDayIndex && closesNextDay(entry))
    .map((entry) => buildWindow(entry, previousBase));

  const candidates = [...todayWindows, ...previousOvernight];

  const activeWindow = candidates.find((window) => now >= window.open && now <= window.close) ?? null;

  const nextWindow =
    todayWindows
      .filter((window) => window.open >= now)
      .sort((a, b) => a.open.toMillis() - b.open.toMillis())[0] ?? null;

  const fallbackWindow = todayWindows[0] ?? previousOvernight[0] ?? null;
  const displayWindow = activeWindow ?? nextWindow ?? fallbackWindow;

  return {
    expectedOpen: Boolean(activeWindow),
    window: displayWindow
      ? {
          openTime: displayWindow.entry.openTime,
          closeTime: displayWindow.entry.closeTime,
          isOpenNow: Boolean(activeWindow && displayWindow === activeWindow)
        }
      : null
  };
};

type Dependencies = {
  prismaClient?: PrismaClient;
  emailSender?: typeof sendAlertEmail;
};

export const createApp = ({ prismaClient = prisma, emailSender = sendAlertEmail }: Dependencies = {}) => {
  const app = express();

  app.disable("x-powered-by");
  app.use(helmet());
  app.use(cors({ origin: config.webAppOrigin }));
  app.use(express.json({ limit: "1mb" }));

  const publicRateLimiter = rateLimit({
    windowMs: config.security.rateLimit.windowMs,
    limit: config.security.rateLimit.max,
    standardHeaders: true,
    legacyHeaders: false
  });

  app.use("/api", publicRateLimiter);

  const locationIdParamSchema = z.object({ id: z.string().uuid() });

  app.get("/health", (_req, res) => {
    res.json({ ok: true, timestamp: new Date().toISOString() });
  });

  app.get("/api/locations", async (_req, res, next) => {
    try {
      const locations = await prismaClient.location.findMany({
        where: { isActive: true },
        include: {
          chain: true,
          checks: { orderBy: { observedAt: "desc" }, take: 1 },
          openingHours: true,
          alerts: { where: { acknowledgedAt: null }, orderBy: { triggeredAt: "desc" }, take: 1 }
        },
        orderBy: [{ chain: { name: "asc" } }, { location: "asc" }]
      });

      const payload = locations.map((location) => {
        const latestCheck = location.checks[0] ?? null;
        const { expectedOpen, window } = computeWindowState(location.openingHours, location.timezone);
        const chainName = location.chain.name;
        const locationLabel = location.location;

        return {
          id: location.id,
          displayName: chainName,
          city: location.city,
          location: locationLabel,
          platform: location.platform,
          url: location.url,
          timezone: location.timezone,
          currentStatus: location.currentStatus,
          lastCheckedAt: location.lastCheckedAt,
          latestCheck: latestCheck
            ? {
                status: latestCheck.status,
                observedAt: latestCheck.observedAt,
                expectedOpen: latestCheck.expectedOpen,
                durationMs: latestCheck.durationMs,
                httpStatus: latestCheck.httpStatus
              }
            : null,
          expectedWindow: window,
          activeAlert: location.alerts[0]
            ? {
                id: location.alerts[0].id,
                triggeredAt: location.alerts[0].triggeredAt,
                currentStatus: location.alerts[0].currentStatus,
                previousStatus: location.alerts[0].previousStatus,
                displayName: chainName,
                location: locationLabel,
                city: location.city
              }
            : null
        };
      });

      res.json({ locations: payload });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/locations/:id/checks", async (req, res, next) => {
    try {
      const { id } = locationIdParamSchema.parse(req.params);
      const location = await prismaClient.location.findUnique({ where: { id }, include: { chain: true } });
      if (!location) {
        return res.status(404).json({ error: "location_not_found" });
      }
      const checks = await prismaClient.availabilityCheck.findMany({
        where: { locationId: id },
        orderBy: { observedAt: "desc" },
        take: 200
      });
      res.json({
        location: {
          id: location.id,
          displayName: location.chain.name,
          location: location.location,
          city: location.city
        },
        checks
      });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/alerts", async (_req, res, next) => {
    try {
      const alerts = await prismaClient.alert.findMany({
        where: { acknowledgedAt: null },
        orderBy: { triggeredAt: "desc" },
        include: { location: { include: { chain: true } } }
      });
      res.json({
        alerts: alerts.map((alert) => ({
          id: alert.id,
          location: {
            id: alert.location.id,
            displayName: alert.location.chain.name,
            location: alert.location.location,
            city: alert.location.city,
            platform: alert.location.platform
          },
          currentStatus: alert.currentStatus,
          previousStatus: alert.previousStatus,
          triggeredAt: alert.triggeredAt
        }))
      });
    } catch (error) {
      next(error);
    }
  });

  app.patch("/api/alerts/:id/ack", async (req, res, next) => {
    try {
    const { id } = locationIdParamSchema.parse(req.params);
      const alert = await prismaClient.alert.findUnique({ where: { id } });
      if (!alert) {
        return res.status(404).json({ error: "alert_not_found" });
      }
      if (alert.acknowledgedAt) {
        return res.status(200).json({ status: "already_acknowledged" });
      }
      await prismaClient.alert.update({ where: { id }, data: { acknowledgedAt: new Date() } });
      res.json({ status: "acknowledged" });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/summary", async (_req, res, next) => {
    try {
      const [total, available, unavailable, unknown] = await Promise.all([
        prismaClient.location.count({ where: { isActive: true } }),
        prismaClient.location.count({ where: { isActive: true, currentStatus: AvailabilityStatus.AVAILABLE } }),
        prismaClient.location.count({ where: { isActive: true, currentStatus: AvailabilityStatus.UNAVAILABLE } }),
        prismaClient.location.count({ where: { isActive: true, currentStatus: AvailabilityStatus.UNKNOWN } })
      ]);
      res.json({ total, available, unavailable, unknown });
    } catch (error) {
      next(error);
    }
  });

  app.get("/internal/locations", requireSecret, async (_req, res, next) => {
    try {
      const locations = await prismaClient.location.findMany({
        where: { isActive: true },
        select: {
          id: true,
          url: true,
          timezone: true,
          city: true,
          location: true,
          platform: true,
          chain: {
            select: { name: true }
          }
        },
        orderBy: [{ chain: { name: "asc" } }, { location: "asc" }]
      });
      const payload = locations.map((loc) => ({
        id: loc.id,
        url: loc.url,
        timezone: loc.timezone,
        city: loc.city,
        location: loc.location,
        platform: loc.platform,
        chainName: loc.chain.name
      }));
      res.json({ locations: payload });
    } catch (error) {
      next(error);
    }
  });

const openingHourSchema = z.object({
  dayOfWeek: z.number().int().min(1).max(7),
  openTime: z.string().regex(/^\d{2}:\d{2}$/),
  closeTime: z.string().regex(/^\d{2}:\d{2}$/)
});

const expectedWindowSchema = z.object({
  openTime: z.string().regex(/^\d{2}:\d{2}$/),
  closeTime: z.string().regex(/^\d{2}:\d{2}$/)
});

const checkPayloadSchema = z.object({
  locationId: z.string().uuid(),
  status: z.nativeEnum(AvailabilityStatus),
  httpStatus: z.number().int().optional(),
  durationMs: z.number().int().nonnegative().optional(),
  observedAt: z.string().datetime(),
  expectedOpen: z.boolean(),
  rawSignal: z.string().optional(),
  expectedWindow: expectedWindowSchema.optional(),
  openingHours: z.array(openingHourSchema).optional()
});

const checksRequestSchema = z.object({
  cycleStartedAt: z.string().datetime(),
  checks: z.array(checkPayloadSchema).min(1)
});

  app.post("/internal/checks", requireSecret, async (req, res, next) => {
    try {
      const payload = checksRequestSchema.parse(req.body);
      const results: Array<{ locationId: string; recorded: boolean; alertTriggered: boolean }> = [];

      for (const check of payload.checks) {
        const location = await prismaClient.location.findUnique({
          where: { id: check.locationId },
          include: {
            chain: true,
            alerts: {
              where: { acknowledgedAt: null },
              orderBy: { triggeredAt: "desc" },
              take: 1
            }
          }
        });
        if (!location) {
          results.push({ locationId: check.locationId, recorded: false, alertTriggered: false });
          continue;
        }

        if (check.openingHours) {
          await prismaClient.$transaction([
            prismaClient.operatingHour.deleteMany({ where: { locationId: location.id } }),
            prismaClient.operatingHour.createMany({
              data: check.openingHours.map((window) => ({
                locationId: location.id,
                dayOfWeek: window.dayOfWeek,
                openTime: window.openTime,
                closeTime: window.closeTime
              }))
            })
          ]);
        }

        const observedAt = new Date(check.observedAt);
        await prismaClient.availabilityCheck.create({
          data: {
            locationId: location.id,
            status: check.status,
            observedAt,
            expectedOpen: check.expectedOpen,
            httpStatus: check.httpStatus ?? null,
            durationMs: check.durationMs ?? null,
            rawSignal: check.rawSignal ?? null
          }
        });

        const previousStatus = location.currentStatus;

        await prismaClient.location.update({
          where: { id: location.id },
          data: {
            currentStatus: check.status,
            lastCheckedAt: observedAt
          }
        });

        const expectedOpenFlag = check.expectedOpen;
        const isAvailable = check.status === AvailabilityStatus.AVAILABLE;
        const mismatch = expectedOpenFlag === true && !isAvailable;
        const mismatchReason = mismatch ? `Expected OPEN but observed ${check.status}` : null;

        const activeAlert = location.alerts?.[0] ?? null;
        let alertTriggered = false;

        if (!mismatch) {
          if (activeAlert) {
            await prismaClient.alert.updateMany({
              where: { locationId: location.id, acknowledgedAt: null },
              data: { acknowledgedAt: new Date() }
            });
          }
        } else {
          const note = mismatchReason ?? "Availability mismatch detected";
          const shouldCreateAlert =
            !activeAlert ||
            activeAlert.currentStatus !== check.status ||
            activeAlert.note !== note;

          if (shouldCreateAlert) {
            const alert = await prismaClient.alert.create({
              data: {
                locationId: location.id,
                previousStatus,
                currentStatus: check.status,
                note
              }
            });
            alertTriggered = true;

            try {
              await emailSender({
                locationName: location.chain.name,
                locality: location.location,
                platform: location.platform,
                city: location.city,
                currentStatus: check.status,
                previousStatus,
                observedAt,
                url: location.url,
                mismatchReason: note
              });
              await prismaClient.alert.update({ where: { id: alert.id }, data: { emailSent: true } });
            } catch (emailError) {
              console.error("❌ Failed to send alert email", emailError);
            }
          }
        }

        results.push({ locationId: location.id, recorded: true, alertTriggered });
      }

      res.json({ recorded: results });
    } catch (error) {
      next(error);
    }
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
      return res.status(400).json({ error: "validation_error", details: err.issues });
    }
    console.error(err);
    res.status(500).json({ error: "internal_server_error" });
  });

  return app;
};

export const app = createApp();

import axios from "axios";
import express from "express";
import { DateTime } from "luxon";
import * as vm from "node:vm";
import { config } from "./config.js";

const app = express();

const AvailabilityStatus = {
  AVAILABLE: "AVAILABLE",
  UNAVAILABLE: "UNAVAILABLE",
  UNKNOWN: "UNKNOWN"
} as const;

type AvailabilityStatus = (typeof AvailabilityStatus)[keyof typeof AvailabilityStatus];

type OpeningHour = {
  dayOfWeek: number;
  openTime: string;
  closeTime: string;
};

type ExpectedWindow = {
  openTime: string;
  closeTime: string;
  isOpenNow: boolean;
};

type ScrapeSuccess = {
  success: true;
  status: AvailabilityStatus;
  httpStatus: number | null;
  durationMs: number;
  rawSignal: string;
  expectedOpen: boolean;
  expectedWindow: ExpectedWindow | null;
  openingHours: OpeningHour[];
};

type ScrapeFailure = {
  success: false;
  status: AvailabilityStatus;
  httpStatus: number | null;
  durationMs: number;
  rawSignal: string;
  expectedOpen: false;
  expectedWindow: null;
  openingHours: OpeningHour[];
};

type ScrapeResult = ScrapeSuccess | ScrapeFailure;

const parseTimeParts = (time: string): { hour: number; minute: number } => {
  const [hourStr, minuteStr] = time.split(":");
  return { hour: Number(hourStr), minute: Number(minuteStr) };
};

const closesNextDay = (entry: OpeningHour): boolean => {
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

const computeWindowState = (openingHours: OpeningHour[], timezone: string) => {
  if (!openingHours.length) {
    return {
      expectedOpen: false,
      window: null as ExpectedWindow | null
    };
  }

  const now = DateTime.utc().setZone(timezone).startOf("minute");
  const todayBase = now.startOf("day");

  const buildWindow = (entry: OpeningHour, base: DateTime) => {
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

app.get("/alive", (_req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

app.get("/health", (_req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

app.listen(config.port, () => {
  console.log(`✅ Scraper health endpoint running at ${config.appUrl}:${config.port}/alive`);
});

const apiClient = axios.create({
  timeout: config.requestTimeoutMs
});

const ZOMATO_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
  "Cache-Control": "no-cache"
};

async function fetchLocations() {
  const response = await apiClient.get(`${config.apiBaseUrl}/internal/locations`, {
    headers: { "x-scraper-secret": config.sharedSecret }
  });
  return response.data.locations as Array<{
    id: string;
    url: string;
    chainName: string;
    timezone: string;
    city: string;
    location: string;
    platform: string;
  }>;
}

function extractPreloadedState(html: string): any {
  const match = html.match(/window.__PRELOADED_STATE__ = JSON.parse\("([\s\S]*?)"\);/);
  if (!match) {
    throw new Error("preloaded_state_not_found");
  }

  const script = match[0];
  const context = { window: {} as { __PRELOADED_STATE__?: unknown } };
  vm.createContext(context);
  vm.runInContext(script, context);

  if (!context.window.__PRELOADED_STATE__) {
    throw new Error("preloaded_state_empty");
  }

  return context.window.__PRELOADED_STATE__;
}

function to24Hour(time: string): string | null {
  const match = time.trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/i);
  if (!match) {
    return null;
  }
  let hours = parseInt(match[1], 10);
  const minutes = match[2] ? parseInt(match[2], 10) : 0;
  const suffix = match[3].toLowerCase();

  if (suffix === "pm" && hours !== 12) {
    hours += 12;
  }
  if (suffix === "am" && hours === 12) {
    hours = 0;
  }

  return `${hours.toString().padStart(2, "0")}:${minutes.toString().padStart(2, "0")}`;
}

function parseTimeRange(range: string): { openTime: string; closeTime: string } | null {
  const [openRaw, closeRaw] = range.split(/\s*[–-]\s*/);
  if (!openRaw || !closeRaw) {
    return null;
  }
  const openTime = to24Hour(openRaw);
  const closeTime = to24Hour(closeRaw);
  if (!openTime || !closeTime) {
    return null;
  }
  return { openTime, closeTime };
}

const DAY_INDEX: Record<string, number> = {
  mon: 1,
  monday: 1,
  tue: 2,
  tues: 2,
  tuesday: 2,
  wed: 3,
  weds: 3,
  wednesday: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursday: 4,
  fri: 5,
  friday: 5,
  sat: 6,
  saturday: 6,
  sun: 7,
  sunday: 7
};

function expandDays(spec: string): number[] {
  const result: number[] = [];
  const segments = spec.split(",");
  for (const segment of segments) {
    const trimmed = segment.trim();
    if (!trimmed) continue;
    if (trimmed.includes("-")) {
      const [startRaw, endRaw] = trimmed.split("-");
      const start = DAY_INDEX[startRaw.trim().toLowerCase()];
      const end = DAY_INDEX[endRaw.trim().toLowerCase()];
      if (!start || !end) continue;
      let current = start;
      result.push(current);
      while (current !== end) {
        current = current % 7 + 1;
        if (current === start) break;
        result.push(current);
      }
    } else {
      const mapped = DAY_INDEX[trimmed.toLowerCase()];
      if (mapped) {
        result.push(mapped);
      }
    }
  }
  return result;
}

function parseOpeningHours(entries: Array<{ timing: string; days: string }>): OpeningHour[] {
  const hours: OpeningHour[] = [];
  for (const entry of entries) {
    const range = parseTimeRange(entry.timing);
    if (!range) continue;
    const days = expandDays(entry.days);
    for (const day of days) {
      hours.push({ dayOfWeek: day, openTime: range.openTime, closeTime: range.closeTime });
    }
  }
  return hours;
}

function truncate(value: string, max: number): string {
  if (value.length <= max) return value;
  return value.slice(0, max);
}

function deriveStatus(statusText: string, timingDesc: string, isTempClosed: boolean): AvailabilityStatus {
  const normalizedStatus = statusText.toLowerCase();
  const normalizedTiming = timingDesc.toLowerCase();

  if (isTempClosed || normalizedStatus.includes("closed") || normalizedStatus.includes("temporarily")) {
    return AvailabilityStatus.UNAVAILABLE;
  }
  if (normalizedTiming.includes("opens")) {
    return AvailabilityStatus.UNAVAILABLE;
  }
  if (normalizedStatus.includes("open") || normalizedTiming.includes("open now") || normalizedTiming.includes("closes")) {
    return AvailabilityStatus.AVAILABLE;
  }
  return AvailabilityStatus.UNKNOWN;
}

async function scrapeLocation(location: {
  id: string;
  url: string;
  timezone: string;
}): Promise<ScrapeResult> {
  const started = Date.now();
  try {
    const response = await axios.get(location.url, {
      headers: ZOMATO_HEADERS,
      timeout: config.requestTimeoutMs
    });

    const html = response.data as string;
    const preloadedState = extractPreloadedState(html);
    const restaurantMap = preloadedState?.pages?.restaurant ?? {};
    const [restaurantKey] = Object.keys(restaurantMap);
    if (!restaurantKey) {
      throw new Error("restaurant_data_missing");
    }

    const restaurant = restaurantMap[restaurantKey];
    const basicInfo = restaurant?.sections?.SECTION_BASIC_INFO;
    if (!basicInfo) {
      throw new Error("basic_info_missing");
    }

    const timing = basicInfo.timing ?? {};
    const openingEntries = timing.customised_timings?.opening_hours ?? [];
    const openingHours = parseOpeningHours(openingEntries);

    const statusText: string = basicInfo.res_status_text ?? "";
    const timingDesc: string = timing.timing_desc ?? "";
    const status = deriveStatus(statusText, timingDesc, Boolean(basicInfo.is_temp_closed));

    const { expectedOpen, window: expectedWindow } = computeWindowState(openingHours, location.timezone);

    const duration = Date.now() - started;
    const rawSignal = truncate(
      JSON.stringify({ statusText, timingDesc, showOpenNow: timing.show_open_now }),
      500
    );

    return {
      success: true,
      status,
      httpStatus: response.status ?? null,
      durationMs: duration,
      rawSignal,
      expectedOpen,
      expectedWindow,
      openingHours
    };
  } catch (error) {
    const duration = Date.now() - started;
    const axiosError = axios.isAxiosError(error) ? error : null;
    const httpStatus = axiosError?.response?.status ?? null;
    const message = axiosError?.message ?? (error instanceof Error ? error.message : "unknown_error");
    return {
      success: false,
      status: AvailabilityStatus.UNAVAILABLE,
      httpStatus,
      durationMs: duration,
      rawSignal: truncate(message, 500),
      expectedOpen: false,
      expectedWindow: null,
      openingHours: []
    };
  }
}

async function postChecks(payload: unknown) {
  await apiClient.post(`${config.apiBaseUrl}/internal/checks`, payload, {
    headers: {
      "Content-Type": "application/json",
      "x-scraper-secret": config.sharedSecret
    }
  });
}

async function runCycle() {
  const cycleStartedAt = new Date().toISOString();
  console.log(`🚀 Scraper cycle started at ${cycleStartedAt}`);
  try {
    const locations = await fetchLocations();
    if (!locations.length) {
      console.warn("⚠️ No active locations returned by API");
      return;
    }

    const checks = [];
    for (const location of locations) {
      const result = await scrapeLocation(location);
      const label = `${location.chainName} (${location.location}, ${location.city})`;
      checks.push({
        locationId: location.id,
        status: result.status,
        httpStatus: result.httpStatus,
        durationMs: result.durationMs,
        observedAt: new Date().toISOString(),
        expectedOpen: result.expectedOpen,
        expectedWindow: result.expectedWindow ?? undefined,
        openingHours: result.openingHours.length ? result.openingHours : undefined,
        rawSignal: result.rawSignal
      });
      console.log(
        `🌐 ${label} → ${result.status} (HTTP ${result.httpStatus ?? "N/A"}, ${result.durationMs}ms)`
      );
    }

    await postChecks({ cycleStartedAt, checks });
    console.log("✅ Scraper cycle completed");
  } catch (error) {
    console.error("❌ Scraper cycle failed", error);
  }
}

runCycle().catch((error) => console.error(error));
setInterval(runCycle, config.intervalMs);

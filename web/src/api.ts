const apiBaseUrl = (() => {
  const url = import.meta.env.VITE_API_URL;
  if (!url) {
    throw new Error("VITE_API_URL is not defined");
  }
  return url.replace(/\/$/, "");
})();

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${apiBaseUrl}${path}`, init);
  if (!response.ok) {
    throw new Error(`Request failed: ${response.status}`);
  }
  return (await response.json()) as T;
}

export type Summary = {
  total: number;
  available: number;
  unavailable: number;
  unknown: number;
};

export type LocationSummary = {
  id: string;
  displayName: string;
  location: string;
  city: string;
  platform: string;
  url: string;
  timezone: string;
  currentStatus: "AVAILABLE" | "UNAVAILABLE" | "UNKNOWN";
  lastCheckedAt: string | null;
  latestCheck: {
    status: string;
    observedAt: string;
    expectedOpen: boolean | null;
    durationMs: number | null;
    httpStatus: number | null;
  } | null;
  expectedWindow: {
    openTime: string;
    closeTime: string;
    isOpenNow: boolean;
  } | null;
  activeAlert: {
    id: string;
    triggeredAt: string;
    currentStatus: string;
    previousStatus: string | null;
  } | null;
};

export type Alert = {
  id: string;
  location: {
    id: string;
    displayName: string;
    location: string;
    city: string;
    platform: string;
  };
  currentStatus: string;
  previousStatus: string | null;
  triggeredAt: string;
};

export type LocationHistory = {
  location: {
    id: string;
    displayName: string;
    location: string;
    city: string;
  };
  checks: Array<{
    id: string;
    status: string;
    observedAt: string;
    expectedOpen: boolean | null;
    httpStatus: number | null;
    durationMs: number | null;
  }>;
};

export async function fetchSummary(): Promise<Summary> {
  return fetchJson<Summary>("/api/summary");
}

export async function fetchLocations(): Promise<LocationSummary[]> {
  const data = await fetchJson<{ locations: LocationSummary[] }>("/api/locations");
  return data.locations;
}

export async function fetchAlerts(): Promise<Alert[]> {
  const data = await fetchJson<{ alerts: Alert[] }>("/api/alerts");
  return data.alerts;
}

export async function acknowledgeAlert(alertId: string): Promise<void> {
  await fetchJson(`/api/alerts/${alertId}/ack`, { method: "PATCH" });
}

export async function fetchLocationHistory(locationId: string): Promise<LocationHistory> {
  return fetchJson<LocationHistory>(`/api/locations/${locationId}/checks`);
}

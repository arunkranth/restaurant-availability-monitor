import { useEffect, useMemo, useState } from "react";
import "./App.css";
import {
  acknowledgeAlert,
  Alert,
  fetchAlerts,
  fetchLocationHistory,
  fetchLocations,
  fetchSummary,
  LocationHistory,
  LocationSummary,
  Summary
} from "./api";

const STATUS_LABEL: Record<string, { label: string; className: string }> = {
  AVAILABLE: { label: "Available", className: "status-badge available" },
  UNAVAILABLE: { label: "Unavailable", className: "status-badge unavailable" },
  UNKNOWN: { label: "Unknown", className: "status-badge unknown" }
};

function formatDateTime(value: string | null | undefined) {
  if (!value) return "—";
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(new Date(value));
}

function formatDuration(ms: number | null | undefined) {
  if (ms == null) return "—";
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

type HistoryState = {
  locationName: string;
  locationLabel: string;
  city: string;
  entries: LocationHistory["checks"];
} | null;

function App() {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [locations, setLocations] = useState<LocationSummary[]>([]);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [historyState, setHistoryState] = useState<HistoryState>(null);

  const loadDashboard = async () => {
    setLoading(true);
    setError(null);
    try {
      const [summaryData, locationsData, alertsData] = await Promise.all([
        fetchSummary(),
        fetchLocations(),
        fetchAlerts()
      ]);
      setSummary(summaryData);
      setLocations(locationsData);
      setAlerts(alertsData);
    } catch (err) {
      console.error(err);
      setError("Failed to load dashboard data. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboard();
    const interval = setInterval(loadDashboard, 30000);
    return () => clearInterval(interval);
  }, []);

  const statusBreakdown = useMemo(() => {
    return {
      available: locations.filter((loc) => loc.currentStatus === "AVAILABLE").length,
      unavailable: locations.filter((loc) => loc.currentStatus === "UNAVAILABLE").length,
      unknown: locations.filter((loc) => loc.currentStatus === "UNKNOWN").length
    };
  }, [locations]);

  const handleAck = async (id: string) => {
    try {
      await acknowledgeAlert(id);
      await loadDashboard();
    } catch (err) {
      console.error(err);
      setError("Failed to acknowledge alert. Please retry.");
    }
  };

  const handleViewHistory = async (locationId: string) => {
    try {
      const history = await fetchLocationHistory(locationId);
      setHistoryState({
        locationName: history.location.displayName,
        locationLabel: history.location.location,
        city: history.location.city,
        entries: history.checks
      });
    } catch (err) {
      console.error(err);
      setError("Failed to load history. Please retry.");
    }
  };

  const closeHistory = () => setHistoryState(null);

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand">
          <h1 className="brand-title">Restaurant Availability Monitor</h1>
          <p className="brand-subtitle">Live status across delivery platforms</p>
        </div>
        <div className="controls">
          {error && <div className="error-banner">{error}</div>}
          <button className="button" onClick={loadDashboard} disabled={loading}>
            {loading ? "Refreshing…" : "Refresh"}
          </button>
        </div>
      </header>

      {summary && (
        <section className="summary-grid">
          <div className="summary-card">
            <div className="summary-label">Total Locations</div>
            <div className="summary-value">{summary.total}</div>
          </div>
          <div className="summary-card">
            <div className="summary-label">Available</div>
            <div className="summary-value">{statusBreakdown.available}</div>
          </div>
          <div className="summary-card">
            <div className="summary-label">Unavailable</div>
            <div className="summary-value">{statusBreakdown.unavailable}</div>
          </div>
          <div className="summary-card">
            <div className="summary-label">Unknown</div>
            <div className="summary-value">{statusBreakdown.unknown}</div>
          </div>
        </section>
      )}

      <section className="content-grid">
        <div className="table-card">
          <header>
            <h2>Locations</h2>
          </header>
          {loading && <div className="loader">Loading latest availability…</div>}
          {!loading && (
            <table className="location-table">
              <thead>
                <tr>
                  <th>Restaurant</th>
                  <th>Status</th>
                  <th>Expected Window</th>
                  <th>Last Checked</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {locations.map((location) => {
                  const statusMeta = STATUS_LABEL[location.currentStatus] ?? STATUS_LABEL.UNKNOWN;
                  return (
                    <tr key={location.id}>
                      <td>
                        <div>{location.displayName}</div>
                        <div className="alert-meta">
                          {location.platform} · {location.location} · {location.city} ·{" "}
                          <a className="link-inline" href={location.url} target="_blank" rel="noreferrer">
                            View listing
                          </a>
                        </div>
                      </td>
                      <td>
                        <span className={statusMeta.className}>{statusMeta.label}</span>
                      </td>
                      <td>
                        {location.expectedWindow ? (
                          <div>
                            {location.expectedWindow.openTime} – {location.expectedWindow.closeTime}
                            <div className="alert-meta">
                              {location.expectedWindow.isOpenNow ? "Should be open" : "Outside window"}
                            </div>
                          </div>
                        ) : (
                          <span className="alert-meta">No schedule data</span>
                        )}
                      </td>
                      <td>
                        <div>{formatDateTime(location.lastCheckedAt)}</div>
                        {location.latestCheck && location.latestCheck.httpStatus && (
                          <div className="alert-meta">
                            HTTP {location.latestCheck.httpStatus} · {formatDuration(location.latestCheck.durationMs)}
                          </div>
                        )}
                      </td>
                      <td>
                        <button className="button" onClick={() => handleViewHistory(location.id)}>
                          History
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        <aside className="alert-panel">
          <header>
            <h2>Active Alerts</h2>
          </header>
          {alerts.length === 0 ? (
            <div className="empty-state">No active alerts. All systems normal.</div>
          ) : (
            alerts.map((alert) => (
              <div key={alert.id} className="alert-card">
                <div className="alert-headline">
                  {alert.location.displayName} · {alert.location.location} · {alert.location.city}
                </div>
                <div className="alert-meta">
                  Status changed from {alert.previousStatus ?? "Unknown"} to {alert.currentStatus}
                </div>
                <div className="alert-meta">Triggered {formatDateTime(alert.triggeredAt)}</div>
                <div className="alert-actions">
                  <button onClick={() => handleAck(alert.id)}>Acknowledge</button>
                </div>
              </div>
            ))
          )}
        </aside>
      </section>

      {historyState && (
        <HistoryModal
          locationName={historyState.locationName}
          locationLabel={historyState.locationLabel}
          city={historyState.city}
          entries={historyState.entries}
          onClose={closeHistory}
        />
      )}
    </div>
  );
}

type HistoryModalProps = {
  locationName: string;
  locationLabel: string;
  city: string;
  entries: LocationHistory["checks"];
  onClose: () => void;
};

function HistoryModal({ locationName, locationLabel, city, entries, onClose }: HistoryModalProps) {
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div className="modal">
        <header>
          <h3>
            {locationName} — {locationLabel}, {city}
          </h3>
        </header>
        <div className="modal-content">
          <table className="table-compact">
            <thead>
              <tr>
                <th>Observed</th>
                <th>Status</th>
                <th>Expected Open</th>
                <th>HTTP</th>
                <th>Latency</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr key={entry.id}>
                  <td>{formatDateTime(entry.observedAt)}</td>
                  <td>{entry.status}</td>
                  <td>{entry.expectedOpen ? "Yes" : "No"}</td>
                  <td>{entry.httpStatus ?? "—"}</td>
                  <td>{formatDuration(entry.durationMs)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <footer>
          <button className="button" onClick={onClose}>
            Close
          </button>
        </footer>
      </div>
    </div>
  );
}

export default App;

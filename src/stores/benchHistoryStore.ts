import { create } from "zustand";
import { captureModeLabels, type CaptureSummary } from "../lib/benchCapture";

const catalogKey = "serialhub-bench-history";
const catalogVersion = 1;
type CatalogError = "catalog_invalid" | "catalog_storage";

interface BenchHistory {
  summaries: CaptureSummary[];
  error: CatalogError | null;
  add: (summary: CaptureSummary) => void;
  remove: (id: string) => void;
}

const counter = (value: number) => Number.isSafeInteger(value) && value >= 0;

function snapshot(summary: CaptureSummary): CaptureSummary {
  const { info, counts, correlation, duration_ms, metrics_samples } = summary;
  if (typeof info?.id !== "string" || !info.id || typeof info.path !== "string" || !info.path
    || !Object.prototype.hasOwnProperty.call(captureModeLabels, info.mode)
    || !counter(duration_ms) || !counter(metrics_samples)) {
    throw new Error("Invalid capture summary");
  }
  const counters = {
    serial_rx_chunks: counts.serial_rx_chunks,
    mqtt_messages: counts.mqtt_messages,
    serial_queue_drops: counts.serial_queue_drops,
    mqtt_queue_drops: counts.mqtt_queue_drops,
  };
  if (!Object.values(counters).every(counter)
    || (info.mode === "hybrid" ? !correlation || typeof correlation !== "object" : correlation !== null)) {
    throw new Error("Invalid capture counts");
  }

  let pairing = null;
  if (correlation) {
    const positions = {
      paired: correlation.paired,
      serial_only: correlation.serial_only,
      mqtt_only: correlation.mqtt_only,
      missing_in_both_inside_observed_ranges: correlation.missing_in_both_inside_observed_ranges,
      serial_capture_gaps: correlation.serial_capture_gaps,
    };
    const { identity_limit_reached, median_mqtt_minus_serial_us, p95_mqtt_minus_serial_us } = correlation;
    if (!Object.values(positions).every(counter) || typeof identity_limit_reached !== "boolean"
      || ![median_mqtt_minus_serial_us, p95_mqtt_minus_serial_us].every(value => value === null || Number.isFinite(value))) {
      throw new Error("Invalid correlation counts");
    }
    pairing = { ...positions, identity_limit_reached, median_mqtt_minus_serial_us, p95_mqtt_minus_serial_us };
  }
  return { info: { id: info.id, path: info.path, mode: info.mode }, duration_ms, metrics_samples, counts: counters, correlation: pairing };
}

function readCatalog(): Pick<BenchHistory, "summaries" | "error"> {
  let saved: string | null;
  try {
    saved = localStorage.getItem(catalogKey);
  } catch {
    return { summaries: [], error: "catalog_storage" };
  }
  if (saved === null) return { summaries: [], error: null };

  try {
    const catalog = JSON.parse(saved);
    if (catalog.version !== catalogVersion || !Array.isArray(catalog.summaries)) {
      return { summaries: [], error: "catalog_invalid" };
    }
    return { summaries: catalog.summaries.map(snapshot), error: null };
  } catch {
    return { summaries: [], error: "catalog_invalid" };
  }
}

export const useBenchHistoryStore = create<BenchHistory>(set => {
  const update = (apply: (summaries: CaptureSummary[]) => CaptureSummary[]) => {
    const current = readCatalog();
    if (current.error) {
      set({ error: current.error });
      return;
    }
    try {
      const summaries = apply(current.summaries);
      localStorage.setItem(catalogKey, JSON.stringify({ version: catalogVersion, summaries }));
      set({ summaries, error: null });
    } catch {
      set({ error: "catalog_storage" });
    }
  };

  return {
    ...readCatalog(),
    add: summary => update(summaries => [snapshot(summary), ...summaries.filter(item => item.info.id !== summary.info.id)]),
    remove: id => update(summaries => summaries.filter(item => item.info.id !== id)),
  };
});

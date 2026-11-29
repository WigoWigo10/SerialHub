import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { FolderOpen, X } from "lucide-react";
import { useLanguage } from "../../hooks/useLanguage";
import { captureModeLabels, type CaptureSummary } from "../../lib/benchCapture";
import { useBenchHistoryStore } from "../../stores/benchHistoryStore";
import { HelpButton } from "../ui/HelpButton";

function SavedCapture({ summary, disabled, relocate, remove }: {
  summary: CaptureSummary;
  disabled: boolean;
  relocate: () => void;
  remove: () => void;
}) {
  const { t, language } = useLanguage();
  const { info, counts, correlation } = summary;
  const format = new Intl.NumberFormat(language);
  const decimal = new Intl.NumberFormat(language, { maximumFractionDigits: 3 });
  const folderName = info.path.split(/[\\/]/).filter(Boolean).pop() ?? info.id;

  const counters = [
    { label: t("capture_history_duration"), value: `${decimal.format(summary.duration_ms / 1000)} s` },
    { label: t("capture_history_serial_chunks"), value: format.format(counts.serial_rx_chunks) },
    { label: t("capture_history_mqtt_received"), value: format.format(counts.mqtt_messages) },
    { label: t("capture_history_serial_drops"), value: format.format(counts.serial_queue_drops) },
    { label: t("capture_history_mqtt_drops"), value: format.format(counts.mqtt_queue_drops) },
    { label: t("capture_history_samples"), value: format.format(summary.metrics_samples) },
  ];
  if (correlation) {
    counters.push(
      { label: t("capture_history_serial_events"), value: format.format(correlation.paired + correlation.serial_only) },
      { label: t("capture_history_mqtt_events"), value: format.format(correlation.paired + correlation.mqtt_only) },
      { label: t("capture_paired"), value: format.format(correlation.paired) },
      { label: t("capture_history_serial_only"), value: format.format(correlation.serial_only) },
      { label: t("capture_history_mqtt_only"), value: format.format(correlation.mqtt_only) },
      { label: t("capture_history_both_missing"), value: format.format(correlation.missing_in_both_inside_observed_ranges) },
      { label: t("capture_history_serial_gaps"), value: format.format(correlation.serial_capture_gaps) },
    );
    const { median_mqtt_minus_serial_us: median, p95_mqtt_minus_serial_us: p95 } = correlation;
    if (median !== null && p95 !== null) {
      counters.push({ label: t("capture_history_arrival_delta"), value: `${decimal.format(median / 1000)} / ${decimal.format(p95 / 1000)} ms` });
    }
  }

  return (
    <article className="min-w-0 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-950">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h4 className="break-all text-xs font-semibold">{folderName}</h4>
          <p className="text-xs text-slate-600 dark:text-slate-400">{t(captureModeLabels[info.mode])}</p>
        </div>
        <button type="button" aria-label={`${t("capture_history_remove")} ${folderName}`} disabled={disabled} onClick={remove}
          className="shrink-0 rounded p-1.5 text-slate-600 hover:bg-slate-100 disabled:opacity-50 dark:text-slate-300 dark:hover:bg-slate-800">
          <X size={14} aria-hidden="true" />
        </button>
      </div>
      <p className="mt-1 break-all text-xs text-slate-600 dark:text-slate-400">{info.path}</p>
      <dl className="mt-3 space-y-1.5 border-t border-slate-200 pt-2 text-xs dark:border-slate-800">
        {counters.map(({ label, value }) => (
          <div key={label} className="flex items-baseline justify-between gap-2">
            <dt className="min-w-0 text-slate-600 dark:text-slate-400">{label}</dt>
            <dd className="text-right font-mono font-medium tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {correlation?.identity_limit_reached && (
        <p className="mt-2 text-xs text-amber-800 dark:text-amber-300">{t("capture_history_partial")}</p>
      )}
      <button type="button" disabled={disabled} aria-label={`${t("capture_history_relocate")} · ${folderName}`} onClick={relocate}
        className="mt-3 rounded border border-slate-200 px-2 py-1 text-xs text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800">
        {t("capture_history_relocate")}
      </button>
    </article>
  );
}

export function BenchCaptureHistory() {
  const { t } = useLanguage();
  const summaries = useBenchHistoryStore(state => state.summaries);
  const add = useBenchHistoryStore(state => state.add);
  const remove = useBenchHistoryStore(state => state.remove);
  const catalogError = useBenchHistoryStore(state => state.error);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<"missing" | "invalid" | "unreadable" | "mismatch">();
  const feedback = error ?? catalogError;

  async function openCapture(expectedId?: string) {
    setPending(true);
    setError(undefined);
    try {
      const title = t(expectedId ? "capture_history_relocate" : "capture_history_open");
      const folder = await open({ title, directory: true, multiple: false });
      if (!folder) return;
      const summary = await invoke<CaptureSummary>("read_bench_summary", { folder });
      if (expectedId && expectedId !== summary.info.id) {
        setError("mismatch");
        return;
      }
      add(summary);
    } catch (cause) {
      setError(cause === "missing" || cause === "invalid" ? cause : "unreadable");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-3 border-t border-slate-200 pt-3 dark:border-slate-800">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-xs font-semibold">{t("capture_history_title")}</h3>
        <HelpButton topic={t("capture_history_title")} text={t("capture_history_help")} />
        <button type="button" disabled={pending} aria-busy={pending} onClick={() => void openCapture()}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800">
          <FolderOpen size={14} aria-hidden="true" />
          {t("capture_history_open")}
        </button>
      </div>
      {feedback && <p role="alert" className="text-xs text-red-700 dark:text-red-400">{t(`capture_history_${feedback}`)}</p>}
      {summaries.length > 0 && (
        <div className="grid gap-3 lg:grid-cols-2">
          {summaries.map(summary => (
            <SavedCapture key={summary.info.id} summary={summary} disabled={pending}
              relocate={() => void openCapture(summary.info.id)} remove={() => remove(summary.info.id)} />
          ))}
        </div>
      )}
    </div>
  );
}

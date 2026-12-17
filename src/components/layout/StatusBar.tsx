import { useShallow } from "zustand/react/shallow";
import { useState, useEffect } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { version as configuredVersion } from "../../../src-tauri/tauri.conf.json";
import { Plug, Unplug, AlertTriangle, Circle, Cloud, CloudOff, Loader2 } from "lucide-react";
import { useSettingsStore } from "../../stores/settingsStore";
import { useMqttSessionStore } from "../../stores/mqttSessionStore";
import { useLanguage } from "../../hooks/useLanguage";
import type { LanguageKey } from "../../i18n/translations";
import { describeMqtt, describeSerial, type StatusItem, type StatusTone } from "../../lib/statusBar";

// Contraste ≥ 4,5:1 nos dois temas.
const TONE: Record<StatusTone, string> = {
  ok: "text-emerald-700 dark:text-emerald-400",
  idle: "text-slate-600 dark:text-slate-400",
  busy: "text-amber-700 dark:text-amber-300",
  error: "text-red-700 dark:text-red-400",
};

function Item({ item, icon, t }: { item: StatusItem; icon: React.ReactNode; t: (key: LanguageKey) => string }) {
  const label = t(item.label as LanguageKey);
  const text = item.detail ? `${label} ${item.detail}` : label;
  return (
    <span className={`flex min-w-0 items-center gap-1 ${TONE[item.tone]}`} title={text}>
      <span aria-hidden="true" className="shrink-0">{icon}</span>
      <span className="truncate">{text}</span>
    </span>
  );
}

export function StatusBar() {
  const [version, setVersion] = useState(configuredVersion);
  const { t } = useLanguage();

  const { isRecording, recordingPath, connected, activePort, serialParameters, serialError } = useSettingsStore(
    useShallow((state) => ({
      isRecording: state.isRecording,
      recordingPath: state.recordingPath,
      connected: state.connected,
      activePort: state.activePort,
      serialParameters: state.serialParameters,
      serialError: state.serialError,
    })),
  );
  const mqttSnapshot = useMqttSessionStore(state => state.snapshot);

  useEffect(() => {
    getVersion().then(value => setVersion(value || configuredVersion)).catch(() => setVersion(configuredVersion));
  }, []);

  const serial = describeSerial({ connected, activePort, params: serialParameters, error: serialError });
  const mqtt = describeMqtt(mqttSnapshot);
  const serialIcon = serial.tone === "ok" ? <Plug size={12} /> : serial.tone === "error" ? <AlertTriangle size={12} /> : <Unplug size={12} />;
  const mqttIcon = mqtt?.tone === "ok" ? <Cloud size={12} /> : mqtt?.tone === "busy" ? <Loader2 size={12} className="motion-safe:animate-spin" /> : <CloudOff size={12} />;
  const recordingTitle = [t("status_recording_title"), recordingPath].filter(Boolean).join(" ");

  return (
    <footer aria-label={t("status_bar_label")}
      className="min-h-6 bg-white dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 flex items-center gap-4 px-3 text-xs text-slate-600 dark:text-slate-400 select-none justify-between transition-colors duration-300 font-mono">
      <div className="flex shrink-0 items-center gap-1.5">
        <span>SerialHub</span>
        <span className="bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 px-1 rounded">v{version}</span>
      </div>

      <div role="status" className="flex min-w-0 items-center justify-end gap-4">
        {isRecording && (
          <span className="flex shrink-0 items-center gap-1 font-bold text-red-700 dark:text-red-400" title={recordingTitle}>
            <Circle size={8} fill="currentColor" aria-hidden="true" className="motion-safe:animate-pulse" />
            <span>{t("status_recording")}</span>
            <span className="sr-only">{recordingTitle}</span>
          </span>
        )}
        {mqtt && <Item item={mqtt} icon={mqttIcon} t={t} />}
        <Item item={serial} icon={serialIcon} t={t} />
      </div>
    </footer>
  );
}

import { useEffect } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  Cable,
  Bluetooth,
  Bug,
  LayoutDashboard,
  Settings,
  Cloud,
  type LucideIcon,
} from "lucide-react";
import { useSettingsStore, type ActivityMode } from "../../stores/settingsStore";
import { useMqttSessionStore } from "../../stores/mqttSessionStore";
import { useActivityStatusStore } from "../../stores/activityStatusStore";
import { useLanguage } from "../../hooks/useLanguage";
import type { LanguageKey } from "../../i18n/translations";
import { Tooltip } from "../ui/Tooltip";
import {
  ACTIVITY_ORDER, MODES_WITH_SIDEBAR, mqttIndicator, serialIndicator, shortcutActivity,
  type Indicator, type IndicatorTone,
} from "../../lib/activityIndicators";

const DOT: Record<IndicatorTone, string> = {
  ok: "bg-emerald-500",
  busy: "bg-amber-500",
  error: "bg-red-600",
  recording: "bg-red-600 motion-safe:animate-pulse",
};

const ITEMS: { id: ActivityMode; icon: LucideIcon; title: LanguageKey }[] = [
  { id: "SERIAL", icon: Cable, title: "activity_monitor" },
  { id: "MQTT", icon: Cloud, title: "activity_mqtt" },
  { id: "BLUETOOTH", icon: Bluetooth, title: "activity_bluetooth" },
  { id: "SPY", icon: Bug, title: "activity_spy" },
  { id: "DASHBOARD", icon: LayoutDashboard, title: "activity_dashboard" },
];

export function ActivityBar() {
  const { activityMode, setActivityMode, toggleSidebar, isSidebarOpen, connected, activePort, isRecording, serialError, serialReconnecting } = useSettingsStore(
    useShallow((state) => ({
      activityMode: state.activityMode,
      setActivityMode: state.setActivityMode,
      toggleSidebar: state.toggleSidebar,
      isSidebarOpen: state.isSidebarOpen,
      connected: state.connected,
      activePort: state.activePort,
      isRecording: state.isRecording,
      serialError: state.serialError,
      serialReconnecting: state.serialReconnecting,
    })),
  );
  const mqttSnapshot = useMqttSessionStore(state => state.snapshot);
  const { bluetooth, bridge } = useActivityStatusStore(useShallow(state => ({ bluetooth: state.bluetooth, bridge: state.bridge })));
  const { t } = useLanguage();

  const indicators: Partial<Record<ActivityMode, Indicator | null>> = {
    SERIAL: serialIndicator({ connected, activePort, recording: isRecording, error: serialError, reconnecting: serialReconnecting }),
    MQTT: mqttIndicator(mqttSnapshot),
    BLUETOOTH: bluetooth,
    SPY: bridge,
  };

  const handleModeClick = (mode: ActivityMode) => {
    if (activityMode === mode && MODES_WITH_SIDEBAR.includes(mode)) toggleSidebar();
    else setActivityMode(mode);
  };

  // Ctrl+1..6 troca de tela (Alt+1..9 é das macros). Ignorado com diálogo aberto.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const mode = shortcutActivity(event);
      if (!mode || document.querySelector('[role="dialog"]')) return;
      event.preventDefault();
      useSettingsStore.getState().setActivityMode(mode);
    };
    // Captura: o terminal (xterm) consome teclas com foco nele antes da fase de bolha.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const describe = (indicator: Indicator | null | undefined) =>
    indicator ? [t(indicator.label as LanguageKey), indicator.detail].filter(Boolean).join(" · ") : null;
  const shortcut = (mode: ActivityMode) => `Ctrl+${ACTIVITY_ORDER.indexOf(mode) + 1}`;

  const settingsActive = activityMode === "SETTINGS";

  return (
    <nav aria-label={t("activity_nav_label")} className="w-12 h-full bg-slate-50 dark:bg-slate-950 border-r border-slate-200 dark:border-slate-800 flex flex-col items-center py-4 gap-4 z-20 relative overflow-y-auto overflow-x-hidden transition-colors duration-300">
      {ITEMS.map((item) => {
        const active = activityMode === item.id;
        const title = t(item.title);
        const indicator = indicators[item.id];
        const status = describe(indicator);
        const toggles = active && MODES_WITH_SIDEBAR.includes(item.id);
        const tooltip = [
          { label: title, text: shortcut(item.id), inline: true },
          ...(status ? [{ text: status, tone: indicator?.tone === "error" ? "warning" as const : "info" as const }] : []),
          ...(toggles ? [{ text: t(isSidebarOpen ? "activity_hide_sidebar" : "activity_show_sidebar") }] : []),
        ];
        return (
          <Tooltip key={item.id} text={tooltip} side="right">
            <button
              type="button"
              onClick={() => handleModeClick(item.id)}
              aria-label={[title, status].filter(Boolean).join(", ")}
              aria-current={active ? "page" : undefined}
              aria-expanded={toggles ? isSidebarOpen : undefined}
              aria-keyshortcuts={`Control+${ACTIVITY_ORDER.indexOf(item.id) + 1}`}
              className={`relative shrink-0 p-2 rounded-lg transition-all group focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 ${active
                ? "text-blue-700 dark:text-blue-400 bg-blue-500/10 shadow-sm"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-900"}`}
            >
              <item.icon strokeWidth={1.5} size={24} aria-hidden="true" />
              {indicator && (
                <span aria-hidden="true"
                  className={`absolute right-1 top-1 h-2.5 w-2.5 rounded-full ring-2 ring-slate-50 dark:ring-slate-950 ${DOT[indicator.tone]}`} />
              )}
              {active && <span aria-hidden="true" className="absolute left-0 top-2 bottom-2 w-1 bg-blue-500 rounded-r-full" />}
            </button>
          </Tooltip>
        );
      })}

      <div className="flex-1" />

      <Tooltip text={[{ label: t("activity_settings"), text: shortcut("SETTINGS"), inline: true }]} side="right">
        <button
          type="button"
          onClick={() => handleModeClick("SETTINGS")}
          aria-label={t("activity_settings")}
          aria-current={settingsActive ? "page" : undefined}
          aria-keyshortcuts={`Control+${ACTIVITY_ORDER.indexOf("SETTINGS") + 1}`}
          className={`shrink-0 p-2 rounded-lg transition-all focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 ${settingsActive
            ? "text-slate-900 dark:text-slate-100 bg-slate-200 dark:bg-slate-800"
            : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800"}`}
        >
          <Settings size={24} aria-hidden="true" className={settingsActive ? "animate-settings" : ""} />
        </button>
      </Tooltip>
    </nav>
  );
}

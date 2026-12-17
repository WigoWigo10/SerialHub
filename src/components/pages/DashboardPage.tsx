import { useShallow } from "zustand/react/shallow";
import { memo, useEffect, useState, useMemo } from "react";
import {
  Cpu, MemoryStick, CheckCircle2, LayoutDashboard,
  Layers, Zap, MonitorPlay, BrainCircuit, Bluetooth, Globe,
  ArrowUpCircle, ArrowDownCircle, Activity, History, Unplug, ChevronDown
} from "lucide-react";
import { useSettingsStore } from "../../stores/settingsStore";
import { useSystemStatsStore } from "../../stores/systemStatsStore";
import { useLanguage } from "../../hooks/useLanguage";
import { useDashboardBar } from "../../hooks/useDashboardBar";
import { useDisplayRefreshRate } from "../../hooks/useDisplayRefreshRate";
import { effectiveRefreshRate } from "../../lib/dashboardRefresh";
import { formatBytes } from "../../lib/formatters";
import { byteRates, formatDuration, type ByteRates, type ByteSample } from "../../lib/dashboardTelemetry";
import { CPU_HISTORY, splitInterfaces, type NetworkInterfaceTraffic } from "../../lib/systemStats";
import type { LanguageKey } from "../../i18n/translations";
import { BenchCaptureControls } from "../bench/BenchCaptureControls";
import { BenchCaptureHistory } from "../bench/BenchCaptureHistory";
import { PowerCard } from "./PowerCard";

type T = (key: LanguageKey) => string;
const EMPTY = "—";
const labelClass = "text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400";
const sectionTitleClass = "flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-slate-600 dark:text-slate-400";
const mutedClass = "text-slate-600 dark:text-slate-400";
const formatRate = (rate: number | null | undefined) => rate == null ? EMPTY : `${formatBytes(Math.round(rate))}/s`;

// Cada cartão lê só o que usa da store: uma leitura nova (a cada 500 ms) não
// redesenha a página inteira nem as capturas de bancada.

function CpuLoadChart({ caption }: { caption: string }) {
  const load = useSystemStatsStore(state => state.stats ? state.stats.cpu_load : null);
  const history = useSystemStatsStore(state => state.cpuHistory);
  const graphPath = useMemo(() => {
    if (history.length < 2) return null;
    // Real samples only, anchored to the right edge: the line grows as samples arrive.
    const step = 100 / (CPU_HISTORY - 1);
    const offset = CPU_HISTORY - history.length;
    const points = history.map((val, i) => `${((offset + i) * step).toFixed(2)},${(40 - (Math.min(100, Math.max(0, val)) / 100) * 40).toFixed(2)}`);
    const firstX = (offset * step).toFixed(2);
    return { line: `M ${points.join(" L ")}`, fill: `M ${points.join(" L ")} L 100,40 L ${firstX},40 Z` };
  }, [history]);

  return (
    <div
      className="relative col-span-2 flex min-h-[4.5rem] flex-col justify-between overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
      role="meter" aria-label={caption} aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={load ?? undefined} aria-valuetext={load === null ? EMPTY : `${load.toFixed(1)}%`}
    >
      <div className="absolute left-3 top-2.5 z-10"><span className={labelClass}>{caption}</span></div>
      <div className="absolute right-3 top-1.5 z-10">
        <span className={`font-mono text-xl font-bold tabular-nums ${load === null ? mutedClass : load > 80 ? "text-red-700 dark:text-red-400" : "text-emerald-700 dark:text-emerald-400"}`}>
          {load === null ? EMPTY : `${load.toFixed(1)}%`}
        </span>
      </div>
      <div className="mt-auto h-12 w-full">
        {graphPath && (
          <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="h-full w-full" aria-hidden="true">
            <defs>
              <linearGradient id="cpuGradient" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="rgb(16, 185, 129)" stopOpacity="0.4" />
                <stop offset="100%" stopColor="rgb(16, 185, 129)" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path d={graphPath.fill} fill="url(#cpuGradient)" />
            <path d={graphPath.line} fill="none" stroke="rgb(16, 185, 129)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          </svg>
        )}
      </div>
    </div>
  );
}

function CpuSection({ t }: { t: T }) {
  const cpu = useSystemStatsStore(useShallow(state => ({
    brand: state.stats?.cpu_brand, vendor: state.stats?.cpu_vendor, freq: state.stats?.cpu_freq,
    phys: state.stats?.cores_phys, log: state.stats?.cores_log,
  })));
  return (
    <section aria-labelledby="dash-cpu-title" className="space-y-3">
      <h2 id="dash-cpu-title" className={sectionTitleClass}><Cpu size={16} aria-hidden="true" /> {t('dash_cpu_info')}</h2>
      <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 dark:border-slate-800 dark:bg-slate-900/50">
        <div className="mb-4 flex items-start gap-3">
          <div className="shrink-0 rounded-lg bg-blue-100 p-2.5 text-blue-600 dark:bg-blue-500/10 dark:text-blue-400">
            <Cpu size={24} aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h3 className="break-words text-lg font-bold text-slate-800 dark:text-slate-100">{cpu.brand || EMPTY}</h3>
            <div className={`mt-0.5 flex flex-wrap gap-x-3 font-mono text-xs ${mutedClass}`}>
              <span>{cpu.vendor || EMPTY}</span>
              <span aria-hidden="true">•</span>
              <span>{cpu.freq ? `${cpu.freq} MHz` : EMPTY}</span>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
            <div className={`${labelClass} mb-1`}>{t('dash_cores_phys')}</div>
            <div className="flex items-center gap-2 font-mono text-lg font-bold"><Cpu size={16} className="text-purple-500" aria-hidden="true" /> {cpu.phys || EMPTY}</div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
            <div className={`${labelClass} mb-1`}>{t('dash_threads')}</div>
            <div className="flex items-center gap-2 font-mono text-lg font-bold"><Layers size={16} className="text-blue-500" aria-hidden="true" /> {cpu.log || EMPTY}</div>
          </div>
          <CpuLoadChart caption={t('dash_realtime_load')} />
        </div>
      </div>
    </section>
  );
}

function GpuSection({ t }: { t: T }) {
  const { gpusRaw, gpuName, npuName, waiting } = useSystemStatsStore(useShallow(state => ({
    gpusRaw: state.stats?.gpus, gpuName: state.stats?.gpu_name, npuName: state.stats?.npu_name, waiting: state.stats === null,
  })));
  const gpus = gpusRaw ?? (gpuName && gpuName !== "-" ? [{ name: gpuName, kind: "unknown" as const }] : []);
  const hasNpu = !!npuName && !["", "none", "unknown", "-"].includes(npuName.trim().toLowerCase());
  return (
    <section aria-labelledby="dash-gpu-title" className="flex flex-col gap-3">
      <h2 id="dash-gpu-title" className={sectionTitleClass}><MonitorPlay size={16} aria-hidden="true" /> {t('dash_graphics_ai')}</h2>
      <div className="flex min-h-[9rem] flex-1 flex-col justify-center space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        {gpus.map((gpu, index) => (
          <div key={`${gpu.name}-${index}`} className="flex items-center gap-4">
            <div className="shrink-0 rounded-lg bg-orange-100 p-2.5 text-orange-600 dark:bg-orange-500/10 dark:text-orange-400">
              <MonitorPlay size={20} aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <div className={labelClass}>{t(gpu.kind === "integrated" ? 'dash_gpu_integrated' : gpu.kind === "dedicated" ? 'dash_gpu_dedicated' : 'dash_gpu')}</div>
              <div className="break-words text-sm font-bold" title={gpu.name}>{gpu.name}</div>
            </div>
          </div>
        ))}
        {gpus.length === 0 && <p className={`text-sm ${mutedClass}`}>{waiting ? EMPTY : t('dash_gpu_not_found')}</p>}
        {hasNpu && <>
          <div className="h-px bg-slate-100 dark:bg-slate-800" />
          <div className="flex items-center gap-4">
            <div className="shrink-0 rounded-lg bg-pink-100 p-2.5 text-pink-600 dark:bg-pink-500/10 dark:text-pink-400">
              <BrainCircuit size={20} aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <div className={labelClass}>{t('dash_npu')}</div>
              <div className="break-words text-sm font-bold">{npuName}</div>
            </div>
          </div>
        </>}
      </div>
    </section>
  );
}

function MemoryCard({ t }: { t: T }) {
  const displayHz = useDisplayRefreshRate();
  const refreshPreference = useSettingsStore(state => state.dashboardRefreshRate);
  const rate = effectiveRefreshRate(refreshPreference, displayHz);
  const mem = useSystemStatsStore(useShallow(state => ({
    used: state.stats?.mem_used, total: state.stats?.mem_total, details: state.stats?.ram_details, speed: state.stats?.ram_speed,
  })));
  const memPercent = mem.used !== undefined && mem.total ? (mem.used / mem.total) * 100 : null;
  const bar = useDashboardBar(Math.min(100, Math.max(0, memPercent ?? 0)), rate);

  return (
    <section aria-labelledby="dash-ram-title" className="flex flex-col gap-3">
      <h2 id="dash-ram-title" className={sectionTitleClass}><MemoryStick size={16} aria-hidden="true" /> {t('dash_memory')}</h2>
      <div className="flex h-full min-h-[9rem] flex-col justify-center rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="shrink-0 rounded-lg bg-yellow-100 p-2 text-yellow-700 dark:bg-yellow-500/10 dark:text-yellow-500">
              <MemoryStick size={20} aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h3 className="truncate text-sm font-bold">{mem.details || EMPTY}</h3>
              <p className={`font-mono text-xs ${mutedClass}`}>{mem.speed ? `${mem.speed} MT/s` : EMPTY}</p>
            </div>
          </div>
          <div className="text-right">
            <div className="font-mono text-xl font-bold tabular-nums">{memPercent === null ? EMPTY : `${memPercent.toFixed(0)}%`}</div>
            <div className={labelClass}>{t('dash_ram_in_use')}</div>
          </div>
        </div>
        <div className="space-y-2">
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"
            role="meter" aria-label={t('dash_ram_in_use')} aria-valuemin={0} aria-valuemax={100}
            aria-valuenow={memPercent === null ? undefined : Math.round(memPercent)}>
            {memPercent !== null && (
              <div
                ref={bar}
                className={`h-full w-full origin-left ${memPercent > 85 ? 'bg-red-500' : memPercent > 60 ? 'bg-orange-500' : 'bg-yellow-500'}`}
              />
            )}
          </div>
          <div className={`flex justify-between font-mono text-xs ${mutedClass}`}>
            <span>{t('dash_ram_used')}: {mem.used !== undefined ? formatBytes(mem.used) : EMPTY}</span>
            <span>{t('dash_ram_total')}: {mem.total !== undefined ? formatBytes(mem.total) : EMPTY}</span>
          </div>
        </div>
      </div>
    </section>
  );
}

function InterfaceRow({ item }: { item: NetworkInterfaceTraffic }) {
  return (
    <li className={`text-xs ${mutedClass}`}>
      <div className="break-words">{item.name}</div>
      <div className="flex flex-wrap gap-x-3 font-mono tabular-nums">
        <span>RX {formatRate(item.rx_bytes_per_second)}</span>
        <span>TX {formatRate(item.tx_bytes_per_second)}</span>
      </div>
    </li>
  );
}

function NetworkCard({ t }: { t: T }) {
  const { interfaces, netName, btDetected, waiting } = useSystemStatsStore(useShallow(state => ({
    interfaces: state.stats?.net_interfaces, netName: state.stats?.net_name,
    btDetected: state.stats?.bt_detected, waiting: state.stats === null,
  })));
  const [showIdle, setShowIdle] = useState(false);
  const { active, idle } = useMemo(() => splitInterfaces(interfaces ?? []), [interfaces]);
  const idleLabel = t('dash_network_idle').replace('{n}', String(idle.length));

  return (
    <div className="flex flex-col justify-center space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-col gap-2">
        <div className="flex shrink-0 items-center gap-3">
          <Globe size={18} className="text-blue-500" aria-hidden="true" />
          <h3 className="text-sm font-bold text-slate-700 dark:text-slate-200">{t('dash_network')}</h3>
        </div>
        {interfaces?.length ? (
          <>
            {active.length > 0
              ? <ul className="space-y-2" aria-label={t('dash_host_network_traffic')}>{active.map(item => <InterfaceRow key={item.name} item={item} />)}</ul>
              : <p className={`text-xs ${mutedClass}`}>{t('dash_network_no_traffic')}</p>}
            {idle.length > 0 && (
              <div>
                <button type="button" onClick={() => setShowIdle(value => !value)} aria-expanded={showIdle} aria-controls="dash-idle-interfaces"
                  className={`flex items-center gap-1 rounded text-xs font-semibold ${mutedClass} hover:text-slate-900 dark:hover:text-slate-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500`}>
                  <ChevronDown size={14} aria-hidden="true" className={`transition-transform ${showIdle ? "" : "-rotate-90"}`} />
                  {idleLabel}
                </button>
                {showIdle && (
                  <ul id="dash-idle-interfaces" className="mt-2 space-y-2" aria-label={idleLabel}>
                    {idle.map(item => <InterfaceRow key={item.name} item={item} />)}
                  </ul>
                )}
              </div>
            )}
          </>
        ) : (
          <span className={`break-words font-mono text-xs ${mutedClass}`}>{netName || EMPTY}</span>
        )}
      </div>
      <div className="h-px bg-slate-100 dark:bg-slate-800" />
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Bluetooth size={18} className={btDetected ? "text-blue-500" : mutedClass} aria-hidden="true" />
            <span className="text-sm font-bold text-slate-700 dark:text-slate-200">{t('dash_bluetooth')}</span>
          </div>
          <span className={`text-xs font-bold ${btDetected ? "text-emerald-700 dark:text-emerald-400" : mutedClass}`} title={t('dash_bt_hint')}>
            {waiting ? EMPTY : btDetected ? t('dash_detected') : t('dash_not_detected')}
          </span>
        </div>
        <p className={`text-xs ${mutedClass}`}>{t('dash_bt_hint')}</p>
      </div>
    </div>
  );
}

function PowerSection({ t }: { t: T }) {
  const { power, waiting } = useSystemStatsStore(useShallow(state => ({ power: state.stats?.power, waiting: state.stats === null })));
  return (
    <section aria-labelledby="dash-power-title" className="space-y-3">
      <h2 id="dash-power-title" className={sectionTitleClass}><Zap size={16} aria-hidden="true" /> {t('dash_power_title')}</h2>
      <div className="grid grid-cols-1 items-start gap-6 md:grid-cols-2">
        <PowerCard status={power} waiting={waiting} t={t} />
        <NetworkCard t={t} />
      </div>
    </section>
  );
}

function TrafficStat({ label, icon, total, rate, rateLabel }: { label: string; icon: React.ReactNode; total: number; rate: number | null; rateLabel: string }) {
  return (
    <div className="min-w-0 rounded-lg border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex items-center justify-between gap-2">
        <span className={labelClass}>{label}</span>
        {icon}
      </div>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-3">
        <span className="font-mono text-xl font-bold tabular-nums">{formatBytes(total)}</span>
        <span className={`font-mono text-sm tabular-nums ${mutedClass}`} title={rateLabel}>
          <span className="sr-only">{rateLabel}: </span>{formatRate(rate)}
        </span>
      </div>
    </div>
  );
}

const SerialTelemetry = memo(function SerialTelemetry({ t }: { t: T }) {
  const { connected, activePort, connectionStartTime, txBytes, rxBytes } = useSettingsStore(
    useShallow((state) => ({
      connected: state.connected,
      activePort: state.activePort,
      connectionStartTime: state.connectionStartTime,
      txBytes: state.txBytes,
      rxBytes: state.rxBytes,
    })),
  );
  const [durationStr, setDurationStr] = useState(formatDuration(0));
  const [rates, setRates] = useState<ByteRates | null>(null);

  useEffect(() => {
    if (!connected) { setDurationStr(formatDuration(0)); setRates(null); return; }
    let previous: ByteSample | null = null;
    const tick = () => {
      const state = useSettingsStore.getState();
      const now = Date.now();
      setDurationStr(formatDuration(state.connectionStartTime ? now - state.connectionStartTime : 0));
      const sample = { at: now, tx: state.txBytes, rx: state.rxBytes };
      const next = byteRates(previous, sample);
      if (next || previous) setRates(next);
      previous = sample;
    };
    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [connected, connectionStartTime]);

  return (
    <section aria-labelledby="dash-serial-title" className="space-y-3">
      <h2 id="dash-serial-title" className={`${sectionTitleClass} text-emerald-700 dark:text-emerald-400`}>
        <Activity size={16} aria-hidden="true" /> {t('dash_serial_telemetry')}
      </h2>

      {connected ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="min-w-0 rounded-lg border border-emerald-200 bg-emerald-50/50 px-4 py-3 dark:border-emerald-500/20 dark:bg-emerald-900/10">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="shrink-0 text-emerald-600 dark:text-emerald-500" size={18} aria-hidden="true" />
              <span className="truncate font-bold" title={activePort ?? undefined}>{activePort}</span>
              <span className="text-xs font-bold uppercase text-emerald-700 dark:text-emerald-400">{t('dash_online')}</span>
            </div>
            <div className="mt-1 flex items-center gap-2 font-mono text-xl font-bold tabular-nums" title={t('dash_session_duration')}>
              <History size={18} className="text-blue-500" aria-hidden="true" />
              <span className="sr-only">{t('dash_session_duration')}: </span>{durationStr}
            </div>
          </div>
          <TrafficStat label={t('dash_tx_data')} icon={<ArrowUpCircle size={16} className="text-blue-500" aria-hidden="true" />}
            total={txBytes} rate={rates?.tx ?? null} rateLabel={t('dash_tx_rate')} />
          <TrafficStat label={t('dash_rx_data')} icon={<ArrowDownCircle size={16} className="text-emerald-500" aria-hidden="true" />}
            total={rxBytes} rate={rates?.rx ?? null} rateLabel={t('dash_rx_rate')} />
        </div>
      ) : (
        <div className="flex items-center gap-3 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-3 dark:border-slate-700 dark:bg-slate-900/40">
          <Unplug size={20} className={`shrink-0 ${mutedClass}`} aria-hidden="true" />
          <div>
            <p className="text-sm font-bold text-slate-700 dark:text-slate-200">{t('dash_no_connection')}</p>
            <p className={`text-xs ${mutedClass}`}>{t('dash_connect_hint')}</p>
          </div>
        </div>
      )}
    </section>
  );
});

function WaitingNotice({ t }: { t: T }) {
  const waiting = useSystemStatsStore(state => state.stats === null);
  if (!waiting) return null;
  return (
    <p role="status" className={`rounded-lg border border-slate-200 bg-slate-50 px-4 py-2 text-sm dark:border-slate-800 dark:bg-slate-900 ${mutedClass}`}>
      {t('dash_waiting_stats')}
    </p>
  );
}

export function DashboardPage() {
  const { t } = useLanguage();

  return (
    <div className="flex-1 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200 h-full overflow-y-auto animate-in fade-in zoom-in-95 transition-colors duration-300">
      <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">

        <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-slate-200 pb-3 dark:border-slate-800">
          <h1 className="flex items-center gap-2 text-xl font-bold text-slate-900 dark:text-slate-100">
            <LayoutDashboard className="text-blue-500" size={22} aria-hidden="true" />
            {t('ws_dashboard_title')}
          </h1>
          <p className={`text-sm ${mutedClass}`}>{t('dash_subtitle')}</p>
        </header>

        <SerialTelemetry t={t} />

        <section aria-labelledby="dash-capture-title" className="min-w-0 space-y-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
          <h2 id="dash-capture-title" className="text-sm font-semibold">{t("capture_section")}</h2>
          <BenchCaptureControls />
          <BenchCaptureHistory />
        </section>

        <WaitingNotice t={t} />

        <CpuSection t={t} />

        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <GpuSection t={t} />
          <MemoryCard t={t} />
        </div>

        <PowerSection t={t} />
      </div>
    </div>
  );
}

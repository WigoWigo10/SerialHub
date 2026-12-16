﻿import { useShallow } from "zustand/react/shallow";
import { memo, useEffect, useState, useMemo } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  Cpu, MemoryStick, CheckCircle2, LayoutDashboard,
  Layers, Zap, MonitorPlay, BrainCircuit, Bluetooth, Globe,
  ArrowUpCircle, ArrowDownCircle, Activity, History, Unplug
} from "lucide-react";
import { useSettingsStore } from "../../stores/settingsStore";
import { useLanguage } from "../../hooks/useLanguage";
import { useDashboardBar } from "../../hooks/useDashboardBar";
import { useDisplayRefreshRate } from "../../hooks/useDisplayRefreshRate";
import { DashboardRefreshRate, effectiveRefreshRate } from "../../lib/dashboardRefresh";
import { formatBytes } from "../../lib/formatters";
import { byteRates, formatDuration, type ByteRates, type ByteSample } from "../../lib/dashboardTelemetry";
import type { LanguageKey } from "../../i18n/translations";
import { BenchCaptureControls } from "../bench/BenchCaptureControls";
import { BenchCaptureHistory } from "../bench/BenchCaptureHistory";
import { PowerCard, type PowerStatus } from "./PowerCard";

interface SystemStats {
  cpu_load: number;
  mem_used: number;
  mem_total: number;
  cpu_brand: string;
  cpu_vendor: string;
  cpu_freq: number;
  cores_phys: number;
  cores_log: number;
  gpu_name: string;
  gpus?: { name: string; kind: "integrated" | "dedicated" | "unknown" }[];
  ram_details: string;
  ram_speed: number;
  npu_name: string;
  power?: PowerStatus | null;
  net_name: string;
  net_interfaces?: {
    name: string;
    rx_bytes_per_second: number | null;
    tx_bytes_per_second: number | null;
  }[];
  bt_detected: boolean;
}

type T = (key: LanguageKey) => string;
const CPU_HISTORY = 120;
const EMPTY = "—";
const labelClass = "text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400";
const sectionTitleClass = "flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-slate-500 dark:text-slate-400";
const formatRate = (rate: number | null | undefined) => rate == null ? EMPTY : `${formatBytes(Math.round(rate))}/s`;

function CpuLoadChart({ load, history, caption }: { load: number | null; history: number[]; caption: string }) {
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
        <span className={`font-mono text-xl font-bold tabular-nums ${load === null ? "text-slate-400" : load > 80 ? "text-red-500" : "text-emerald-500"}`}>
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

function MemoryCard({ stats, rate, t }: { stats: SystemStats | null; rate: DashboardRefreshRate; t: T }) {
  const memPercent = stats && stats.mem_total > 0 ? (stats.mem_used / stats.mem_total) * 100 : null;
  const bar = useDashboardBar(Math.min(100, Math.max(0, memPercent ?? 0)), rate);

  return (
    <div className="flex h-full min-h-[9rem] flex-col justify-center rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="shrink-0 rounded-lg bg-yellow-100 p-2 text-yellow-600 dark:bg-yellow-500/10 dark:text-yellow-500">
            <MemoryStick size={20} aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h3 className="truncate text-sm font-bold">{stats?.ram_details || EMPTY}</h3>
            <p className="font-mono text-xs text-slate-500">{stats?.ram_speed ? `${stats.ram_speed} MT/s` : EMPTY}</p>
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
        <div className="flex justify-between font-mono text-xs text-slate-500">
          <span>{t('dash_ram_used')}: {stats ? formatBytes(stats.mem_used) : EMPTY}</span>
          <span>{t('dash_ram_total')}: {stats ? formatBytes(stats.mem_total) : EMPTY}</span>
        </div>
      </div>
    </div>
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
        <span className="font-mono text-sm tabular-nums text-slate-500 dark:text-slate-400" title={rateLabel}>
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
      <h2 id="dash-serial-title" className={`${sectionTitleClass} text-emerald-600 dark:text-emerald-400`}>
        <Activity size={16} aria-hidden="true" /> {t('dash_serial_telemetry')}
      </h2>

      {connected ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="min-w-0 rounded-lg border border-emerald-200 bg-emerald-50/50 px-4 py-3 dark:border-emerald-500/20 dark:bg-emerald-900/10">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="shrink-0 text-emerald-500" size={18} aria-hidden="true" />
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
          <Unplug size={20} className="shrink-0 text-slate-500 dark:text-slate-400" aria-hidden="true" />
          <div>
            <p className="text-sm font-bold text-slate-700 dark:text-slate-200">{t('dash_no_connection')}</p>
            <p className="text-xs text-slate-600 dark:text-slate-400">{t('dash_connect_hint')}</p>
          </div>
        </div>
      )}
    </section>
  );
});

export function DashboardPage() {
  const { t } = useLanguage();
  const displayHz = useDisplayRefreshRate();
  const refreshPreference = useSettingsStore(state => state.dashboardRefreshRate);
  const dashboardRefreshRate = effectiveRefreshRate(refreshPreference, displayHz);

  // null until the first real reading: no invented zeros on screen.
  const [stats, setStats] = useState<SystemStats | null>(null);
  const [cpuHistory, setCpuHistory] = useState<number[]>([]);

  useEffect(() => {
    const unlisten = listen<SystemStats>("system-stats", (event) => {
      const newStats = event.payload;
      setStats(newStats);
      setCpuHistory(prev => [...prev, newStats.cpu_load].slice(-CPU_HISTORY));
    });
    return () => { unlisten.then(f => f()); };
  }, []);

  const gpus = stats ? (stats.gpus ?? (stats.gpu_name && stats.gpu_name !== "-"
    ? [{ name: stats.gpu_name, kind: "unknown" as const }] : [])) : [];
  const hasNpu = !!stats && !["", "none", "unknown", "-"].includes(stats.npu_name.trim().toLowerCase());
  const waiting = stats === null;

  return (
    <div className="flex-1 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200 h-full overflow-y-auto animate-in fade-in zoom-in-95 transition-colors duration-300">
      <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">

        <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-slate-200 pb-3 dark:border-slate-800">
          <h1 className="flex items-center gap-2 text-xl font-bold text-slate-900 dark:text-slate-100">
            <LayoutDashboard className="text-blue-500" size={22} aria-hidden="true" />
            {t('ws_dashboard_title')}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">{t('dash_subtitle')}</p>
        </header>

        <SerialTelemetry t={t} />

        <section aria-labelledby="dash-capture-title" className="min-w-0 space-y-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
          <h2 id="dash-capture-title" className="text-sm font-semibold">{t("capture_section")}</h2>
          <BenchCaptureControls />
          <BenchCaptureHistory />
        </section>

        {waiting && (
          <p role="status" className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-2 text-sm text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
            {t('dash_waiting_stats')}
          </p>
        )}

        <section aria-labelledby="dash-cpu-title" className="space-y-3">
          <h2 id="dash-cpu-title" className={sectionTitleClass}><Cpu size={16} aria-hidden="true" /> {t('dash_cpu_info')}</h2>
          <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 dark:border-slate-800 dark:bg-slate-900/50">
            <div className="mb-4 flex items-start gap-3">
              <div className="shrink-0 rounded-lg bg-blue-100 p-2.5 text-blue-600 dark:bg-blue-500/10 dark:text-blue-400">
                <Cpu size={24} aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h3 className="break-words text-lg font-bold text-slate-800 dark:text-slate-100">{stats?.cpu_brand || EMPTY}</h3>
                <div className="mt-0.5 flex flex-wrap gap-x-3 font-mono text-xs text-slate-500">
                  <span>{stats?.cpu_vendor || EMPTY}</span>
                  <span aria-hidden="true">•</span>
                  <span>{stats?.cpu_freq ? `${stats.cpu_freq} MHz` : EMPTY}</span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
                <div className={`${labelClass} mb-1`}>{t('dash_cores_phys')}</div>
                <div className="flex items-center gap-2 font-mono text-lg font-bold"><Cpu size={16} className="text-purple-500" aria-hidden="true" /> {stats?.cores_phys || EMPTY}</div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
                <div className={`${labelClass} mb-1`}>{t('dash_threads')}</div>
                <div className="flex items-center gap-2 font-mono text-lg font-bold"><Layers size={16} className="text-blue-500" aria-hidden="true" /> {stats?.cores_log || EMPTY}</div>
              </div>
              <CpuLoadChart load={stats ? stats.cpu_load : null} history={cpuHistory} caption={t('dash_realtime_load')} />
            </div>
          </div>
        </section>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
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
              {gpus.length === 0 && <p className="text-sm text-slate-500">{waiting ? EMPTY : t('dash_gpu_not_found')}</p>}
              {hasNpu && <>
                <div className="h-px bg-slate-100 dark:bg-slate-800" />
                <div className="flex items-center gap-4">
                  <div className="shrink-0 rounded-lg bg-pink-100 p-2.5 text-pink-600 dark:bg-pink-500/10 dark:text-pink-400">
                    <BrainCircuit size={20} aria-hidden="true" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className={labelClass}>{t('dash_npu')}</div>
                    <div className="break-words text-sm font-bold">{stats?.npu_name}</div>
                  </div>
                </div>
              </>}
            </div>
          </section>

          <section aria-labelledby="dash-ram-title" className="flex flex-col gap-3">
            <h2 id="dash-ram-title" className={sectionTitleClass}><MemoryStick size={16} aria-hidden="true" /> {t('dash_memory')}</h2>
            <MemoryCard stats={stats} rate={dashboardRefreshRate} t={t} />
          </section>
        </div>

        <section aria-labelledby="dash-power-title" className="space-y-3">
          <h2 id="dash-power-title" className={sectionTitleClass}><Zap size={16} aria-hidden="true" /> {t('dash_power_title')}</h2>
          <div className="grid grid-cols-1 items-start gap-6 md:grid-cols-2">
            <PowerCard status={stats?.power} waiting={!stats} t={t} />

            <div className="flex flex-col justify-center space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-col gap-2">
                <div className="flex shrink-0 items-center gap-3">
                  <Globe size={18} className="text-blue-500" aria-hidden="true" />
                  <h3 className="text-sm font-bold text-slate-700 dark:text-slate-200">{t('dash_network')}</h3>
                </div>
                {stats?.net_interfaces?.length ? (
                  <ul className="space-y-2" aria-label={t('dash_host_network_traffic')}>
                    {stats.net_interfaces.map(({ name, rx_bytes_per_second, tx_bytes_per_second }) => (
                      <li key={name} className="text-xs text-slate-500 dark:text-slate-400">
                        <div className="break-words">{name}</div>
                        <div className="flex flex-wrap gap-x-3 font-mono tabular-nums">
                          <span>RX {formatRate(rx_bytes_per_second)}</span>
                          <span>TX {formatRate(tx_bytes_per_second)}</span>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <span className="break-words font-mono text-xs text-slate-500">{stats?.net_name || EMPTY}</span>
                )}
              </div>
              <div className="h-px bg-slate-100 dark:bg-slate-800" />
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <Bluetooth size={18} className={stats?.bt_detected ? "text-blue-500" : "text-slate-400"} aria-hidden="true" />
                  <span className="text-sm font-bold text-slate-700 dark:text-slate-200">{t('dash_bluetooth')}</span>
                </div>
                <span className={`text-xs font-bold ${stats?.bt_detected ? "text-emerald-600 dark:text-emerald-400" : "text-slate-500"}`}>
                  {waiting ? EMPTY : stats.bt_detected ? t('dash_detected') : t('dash_not_detected')}
                </span>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Bluetooth, Loader2, X } from "lucide-react";
import { useLanguage } from "../../hooks/useLanguage";
import type { LanguageKey } from "../../i18n/translations";
import { toHex } from "../../lib/formatters";
import { appendRetained, bytesToText, errorDetail, gattName, nextFailureStreak } from "../../lib/bleFormat";
import { HelpButton } from "../ui/HelpButton";
import { CollapsibleSidebar } from "../layout/CollapsibleSidebar";
import { useActivityStatusStore } from "../../stores/activityStatusStore";
import { bluetoothIndicator } from "../../lib/activityIndicators";

interface Device {
  id: number;
  name: string | null;
  address: string | null;
  random_address: boolean;
  company_ids: number[];
  windows_only: boolean;
  present: boolean;
  transport: "le" | "classic";
  rssi: number | null;
  services: string[];
}

interface ScanResult {
  devices: Device[];
  limit_reached: boolean;
}

interface Connection {
  session: string;
  device: Device;
  services: { uuid: string; characteristics: { id: number; uuid: string; readable: boolean; notifiable: boolean }[] }[];
}

interface NotificationBatch {
  events: { sequence: number; characteristic_id: number; received_at_ms: number; value: number[] }[];
  stream_ended: boolean;
}

interface LiveValue {
  sequence: number;
  time: number;
  uuid: string;
  service: string;
  bytes: number[];
}

interface LiveState {
  values: LiveValue[];
  /** Eventos que o backend já não tinha quando a tela consultou. */
  missed: number;
  /** Eventos retirados pela própria tela ao exceder LIVE_HISTORY_LIMIT. */
  dropped: number;
  /** Dispositivo cuja conexão terminou; os valores retidos são dessa sessão. */
  endedDevice?: string;
}

type ValueView = "hex" | "text";

const LIVE_HISTORY_LIMIT = 100;
/** Falhas transitórias seguidas da verificação de conexão antes de avisar. */
const CONNECTION_FAILURE_THRESHOLD = 3;
const emptyLive: LiveState = { values: [], missed: 0, dropped: 0 };

const errorLabels = {
  no_adapter: "ble_no_adapter",
  powered_off: "ble_powered_off",
  busy: "ble_busy",
  stale: "ble_stale",
  timeout: "ble_timeout",
  not_readable: "ble_not_readable",
  not_notifiable: "ble_not_notifiable",
  notification_stream_ended: "ble_notification_stream_ended",
  not_gatt: "ble_not_gatt",
  disconnected: "ble_disconnected",
  cleanup: "ble_cleanup",
} as const;

const button = "shrink-0 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-100 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 dark:border-slate-700 dark:hover:bg-slate-800";
const muted = "text-xs text-slate-600 dark:text-slate-400";

const deviceStyles = {
  le: {
    label: "ble_le_device",
    card: "border-l-cyan-500 bg-cyan-50/40 dark:border-l-cyan-400 dark:bg-cyan-950/20",
    badge: "bg-cyan-100 text-cyan-800 dark:bg-cyan-950 dark:text-cyan-300",
  },
  classic: {
    label: "ble_classic_device",
    card: "border-l-violet-500 bg-violet-50/40 dark:border-l-violet-400 dark:bg-violet-950/20",
    badge: "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300",
  },
} as const;

const signalLevels = [
  { min: -60, bars: 3, label: "ble_signal_strong", color: "text-emerald-700 dark:text-emerald-300" },
  { min: -75, bars: 2, label: "ble_signal_medium", color: "text-amber-800 dark:text-amber-300" },
  { min: -Infinity, bars: 1, label: "ble_signal_weak", color: "text-rose-700 dark:text-rose-300" },
] as const;
const signalBars = ["h-1", "h-2", "h-3"];

function SignalStrength({ rssi, t }: { rssi: number | null; t: (key: LanguageKey) => string }) {
  const level = rssi === null ? undefined : signalLevels.find(level => rssi >= level.min);
  if (!level) {
    return <span className={`shrink-0 ${muted}`}>{t("ble_signal_unavailable")}</span>;
  }
  return (
    <span role="img" aria-label={`${t(level.label)} · ${rssi} dBm`} className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs font-medium tabular-nums ${level.color}`}>
      <span aria-hidden="true" className="flex h-3 items-end gap-0.5">
        {signalBars.map((height, index) => (
          <span key={height} className={`w-[3px] rounded-sm ${height} ${index < level.bars ? "bg-current" : "bg-slate-300 dark:bg-slate-600"}`} />
        ))}
      </span>
      <span aria-hidden="true">{rssi} dBm</span>
    </span>
  );
}

/** UUID acompanhado do nome padrão do Bluetooth SIG, quando conhecido. */
function GattLabel({ uuid, strong }: { uuid: string; strong?: boolean }) {
  const name = gattName(uuid);
  return (
    <span className="flex min-w-0 flex-col">
      {name && <span className={`text-xs ${strong ? "font-semibold" : "font-medium"}`}>{name}</span>}
      <span className={`break-all font-mono text-xs ${name ? "text-slate-600 dark:text-slate-400" : strong ? "font-semibold" : ""}`}>{uuid}</span>
    </span>
  );
}

function gattPath(service: string, uuid: string) {
  return `${gattName(service) ?? service} / ${gattName(uuid) ?? uuid}`;
}

export function BluetoothPage({ showDevices }: { showDevices: boolean }) {
  const { t, language } = useLanguage();
  const [scanId, setScanId] = useState<string>();
  const [discovery, setDiscovery] = useState<{ id: string; result: ScanResult }>();
  const [connection, setConnection] = useState<Connection>();
  const [reading, setReading] = useState<number>();
  const [values, setValues] = useState<Record<number, number[]>>({});
  const [subscriptions, setSubscriptions] = useState<number[]>();
  const [live, setLive] = useState<LiveState>(emptyLive);
  const [liveFailed, setLiveFailed] = useState(false);
  const [view, setView] = useState<ValueView>("hex");
  const [frozen, setFrozen] = useState<{ values: LiveValue[]; lastSequence: number }>();
  const [copyStatus, setCopyStatus] = useState<"copied" | "failed">();
  const cursor = useRef(0);
  const failureStreak = useRef(0);
  const [busy, setBusy] = useState<LanguageKey>();
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<unknown>();
  const working = busy !== undefined;
  const notificationsStarted = subscriptions !== undefined;
  const listening = Boolean(subscriptions?.length);
  const liveActive = Boolean(connection && listening && !liveFailed);
  const showLive = live.values.length > 0 || live.endedDevice !== undefined || connection?.services.some(service =>
    service.characteristics.some(characteristic => characteristic.notifiable));
  const timeFormat = useMemo(() => new Intl.DateTimeFormat(language, {
    hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
  }), [language]);

  const displayName = (device: Device) => device.name || (device.transport === "classic"
    ? t("ble_classic_unnamed")
    : device.address ? t("ble_generic_device") : `${t("ble_unnamed")} ${device.id + 1}`);

  /** Encerra a sessão na tela; valores já recebidos ficam identificados pelo dispositivo. */
  function endSession(ended: Connection) {
    setConnection(undefined);
    setSubscriptions(undefined);
    setFrozen(undefined);
    setLive(previous => previous.values.length || previous.missed || previous.dropped
      ? { ...previous, endedDevice: displayName(ended.device) }
      : emptyLive);
  }

  useEffect(() => {
    if (!scanId) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const result = await invoke<ScanResult | null>("ble_scan_status", { scanId });
        if (!current) return;
        if (result) {
          setDiscovery({ id: scanId, result });
          setScanId(undefined);
          setStopping(false);
        } else {
          timer = setTimeout(poll, 250);
        }
      } catch (cause) {
        if (!current) return;
        if (cause !== "cancelled") setError(cause);
        setScanId(undefined);
        setStopping(false);
      }
    };
    void poll();
    return () => { current = false; clearTimeout(timer); };
  }, [scanId]);

  useEffect(() => {
    if (!connection || working) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const connected = await invoke<boolean>("ble_connected", { sessionId: connection.session });
        if (!current) return;
        failureStreak.current = 0;
        if (!connected) {
          endSession(connection);
          setError("disconnected");
          return;
        }
      } catch (cause) {
        if (!current) return;
        if (cause === "stale") {
          setError(cause);
          endSession(connection);
          return;
        }
        const next = nextFailureStreak(failureStreak.current, true, CONNECTION_FAILURE_THRESHOLD);
        failureStreak.current = next.streak;
        if (next.report) setError(cause);
      }
      if (current) timer = setTimeout(poll, 2000);
    };
    timer = setTimeout(poll, 2000);
    return () => { current = false; clearTimeout(timer); };
    // endSession usa apenas setters e o texto atual; a dependência real é a sessão.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connection, working]);

  useEffect(() => {
    if (!connection || !notificationsStarted) return;
    const sources = new Map(connection.services.flatMap(service => service.characteristics.map(characteristic => [
      characteristic.id, { uuid: characteristic.uuid, service: service.uuid },
    ] as const)));
    let current = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const afterSequence = cursor.current;
        const batch = await invoke<NotificationBatch>("ble_notifications", { sessionId: connection.session, afterSequence });
        if (!current) return;
        if (batch.events.length) {
          const missed = batch.events[0].sequence - afterSequence - 1;
          cursor.current = batch.events[batch.events.length - 1].sequence;
          const incoming = batch.events.map(event => {
            const source = sources.get(event.characteristic_id);
            return {
              sequence: event.sequence, time: event.received_at_ms,
              uuid: source?.uuid ?? String(event.characteristic_id), service: source?.service ?? "",
              bytes: event.value,
            };
          });
          setLive(previous => ({
            ...previous,
            ...appendRetained(previous, incoming, LIVE_HISTORY_LIMIT),
            missed: previous.missed + Math.max(0, missed),
          }));
        }
        if (batch.stream_ended && listening) {
          setLiveFailed(true);
          setError("notification_stream_ended");
          return;
        }
        if (listening) timer = setTimeout(poll, 250);
      } catch (cause) {
        if (current) {
          setLiveFailed(true);
          if (cause !== "stale") setError(cause);
        }
      }
    };
    void poll();
    return () => { current = false; clearTimeout(timer); };
  }, [connection, notificationsStarted, listening]);

  useEffect(() => {
    if (!copyStatus) return;
    const timer = setTimeout(() => setCopyStatus(undefined), 2500);
    return () => clearTimeout(timer);
  }, [copyStatus]);

  async function run(label: LanguageKey, action: () => Promise<void>) {
    setBusy(label);
    setError(undefined);
    try { await action(); } catch (cause) { setError(cause); }
    finally { setBusy(undefined); }
  }

  async function scan() {
    const id = await invoke<string>("ble_start_scan");
    setStopping(false);
    setScanId(id);
  }

  async function cancel() {
    if (!scanId) return;
    await invoke("ble_cancel_scan", { scanId });
    setStopping(true);
  }

  async function connect(deviceId: number) {
    if (!discovery || scanId) return;
    const connected = await invoke<Connection>("ble_connect", { scanId: discovery.id, deviceId });
    setValues({});
    setSubscriptions(undefined);
    setLiveFailed(false);
    setFrozen(undefined);
    cursor.current = 0;
    failureStreak.current = 0;
    setLive(emptyLive);
    setConnection(connected);
    setDiscovery(current => current?.id === discovery.id ? {
      ...current,
      result: { ...current.result, devices: current.result.devices.map(device => device.id === deviceId ? connected.device : device) },
    } : current);
  }

  async function disconnect() {
    if (!connection) return;
    try {
      await invoke("ble_disconnect", { sessionId: connection.session });
    } catch (cause) {
      if (cause !== "stale") throw cause;
    }
    endSession(connection);
  }

  async function read(characteristicId: number) {
    if (!connection) return;
    setReading(characteristicId);
    try {
      const bytes = await invoke<number[]>("ble_read", { sessionId: connection.session, characteristicId });
      setValues(current => ({ ...current, [characteristicId]: bytes }));
    } finally {
      setReading(undefined);
    }
  }

  async function setNotifications(characteristicId: number, enabled: boolean) {
    if (!connection) return;
    await invoke("ble_set_notifications", { sessionId: connection.session, characteristicId, enabled });
    if (enabled && !listening) setLiveFailed(false);
    setSubscriptions(current => enabled
      ? [...(current ?? []), characteristicId]
      : current?.filter(id => id !== characteristicId));
  }

  function formatValue(bytes: number[]): string {
    if (bytes.length === 0) return t("ble_empty_value");
    if (view === "hex") return `HEX · ${toHex(Uint8Array.from(bytes))}`;
    const { text, invalid } = bytesToText(bytes);
    return `TXT · ${text}${invalid ? ` (${t("ble_text_invalid")})` : ""}`;
  }

  function formatTime(time: number) {
    return `${timeFormat.format(time)}.${String(time % 1000).padStart(3, "0")}`;
  }

  const shownValues = frozen?.values ?? live.values;

  function toggleFreeze() {
    setFrozen(current => current ? undefined : {
      values: live.values,
      lastSequence: live.values.at(-1)?.sequence ?? cursor.current,
    });
  }

  function clearLive() {
    setFrozen(undefined);
    setLive(emptyLive);
  }

  async function copyLive() {
    const lines = [...shownValues].reverse().map(event =>
      `${formatTime(event.time)}\t${event.service}/${event.uuid}\t${formatValue(event.bytes)}`);
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setCopyStatus("copied");
    } catch {
      setCopyStatus("failed");
    }
  }

  const known = typeof error === "string" && Object.prototype.hasOwnProperty.call(errorLabels, error);
  const detail = known ? undefined : errorDetail(error);
  const errorText = known
    ? t(errorLabels[error as keyof typeof errorLabels])
    : detail ? `${t("ble_platform")} ${t("ble_error_detail")}: ${detail}` : t("ble_platform");
  // Resumo para a barra de atividades (o estado desta tela é local).
  const deviceLabel = connection ? connection.device.name ?? connection.device.address ?? `#${connection.device.id}` : null;
  const shownError = error !== undefined ? errorText : null;
  useEffect(() => {
    useActivityStatusStore.getState().setIndicator("bluetooth", bluetoothIndicator({ device: deviceLabel, error: shownError }));
  }, [deviceLabel, shownError]);
  useEffect(() => () => useActivityStatusStore.getState().setIndicator("bluetooth", null), []);
  const groups = [
    { label: "ble_detected_devices", devices: discovery?.result.devices.filter(device => device.present) },
    { label: "ble_saved_devices", devices: discovery?.result.devices.filter(device => !device.present) },
  ] as const;
  const newWhileFrozen = frozen ? live.values.filter(event => event.sequence > frozen.lastSequence).length : 0;
  const ended = live.endedDevice !== undefined && !connection;
  const liveStatus: LanguageKey = ended ? "ble_live_ended"
    : liveActive ? "ble_live_active" : notificationsStarted ? "ble_live_paused" : "ble_live_inactive";
  const canClear = live.values.length > 0 || live.missed > 0 || live.dropped > 0 || live.endedDevice !== undefined;

  return (
    <section aria-label={t("activity_bluetooth")} className="flex h-full min-w-0 flex-1 overflow-hidden bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <CollapsibleSidebar open={showDevices}>
        <aside className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <h2 className="text-sm font-semibold">{t("ble_devices")}</h2>
              <HelpButton topic={t("ble_device_identification")} text={`${t("ble_device_identity_help")}\n\n${t("ble_signal_help")}`} />
            </div>
            {scanId ? (
              <button type="button" className={button} disabled={working || stopping} onClick={() => void run("ble_busy_cancel", cancel)}>{t("ble_cancel")}</button>
            ) : (
              <button type="button" className={button} disabled={working || Boolean(connection)} onClick={() => void run("ble_busy_scan", scan)}>{t(discovery ? "ble_refresh" : "ble_scan")}</button>
            )}
          </div>
          {scanId && <p role="status" className="flex items-center gap-2 text-xs text-blue-700 dark:text-blue-300">
            <Loader2 size={14} className="motion-safe:animate-spin" aria-hidden="true" />{t(stopping ? "ble_stopping" : "ble_scanning")}
          </p>}
          {discovery && discovery.result.devices.length === 0 && <p className={muted}>{t("ble_no_devices")}</p>}
          {discovery?.result.limit_reached && <p className="text-xs text-amber-800 dark:text-amber-300">{t("ble_scan_limit")}</p>}
          {groups.map(({ label, devices }) => devices && devices.length > 0 && (
            <section key={label} aria-labelledby={label} className="flex flex-col gap-2">
              <h3 id={label} className="text-xs font-semibold text-slate-600 dark:text-slate-400">{t(label)}</h3>
              {devices.map(device => {
                const style = deviceStyles[device.transport];
                const key = device.address ? `${device.transport}:${device.address}` : `${discovery?.id}:${device.id}`;
                return (
                  <article key={key} className={`min-w-0 rounded-lg border border-l-[3px] border-slate-200 px-2.5 py-2 dark:border-slate-800 ${style.card}`}>
                    <div className="mb-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                      <span className={`rounded px-1.5 py-0.5 text-xs font-semibold leading-none ${style.badge}`}>{t(style.label)}</span>
                      <SignalStrength rssi={device.rssi} t={t} />
                    </div>
                    <h4 className="break-words text-xs font-semibold">{displayName(device)}</h4>
                    {device.transport === "le" && device.windows_only && device.present && (
                      <p className={`mt-1 ${muted}`}>{t("ble_from_windows")}</p>
                    )}
                    {device.address && (
                      <p className={`mt-1 flex flex-wrap items-baseline gap-x-1.5 ${muted}`}>
                        <span className="font-mono">{device.address}</span>
                        {device.random_address && <span>· {t("ble_random_address")}</span>}
                      </p>
                    )}
                    {device.company_ids.length > 0 && (
                      <p className={`mt-1 ${muted}`}>
                        {t("ble_company_ids")} · <span className="font-mono">{device.company_ids.map(id => `0x${id.toString(16).toUpperCase().padStart(4, "0")}`).join(", ")}</span>
                      </p>
                    )}
                    {device.services.length > 0 && (
                      <details className={`my-2 ${muted}`}>
                        <summary className="cursor-pointer">{t("ble_advertised_services")}</summary>
                        <ul className="mt-1 space-y-1">{device.services.map(uuid => <li key={uuid}><GattLabel uuid={uuid} /></li>)}</ul>
                      </details>
                    )}
                    {device.transport === "le" && <button type="button" className={`${button} mt-2`} disabled={working || Boolean(scanId) || Boolean(connection)}
                      aria-label={[t("ble_connect"), displayName(device), device.address].filter(Boolean).join(" · ")}
                      onClick={() => void run("ble_busy_connect", () => connect(device.id))}>
                      {t("ble_connect")}
                    </button>}
                  </article>
                );
              })}
            </section>
          ))}
        </aside>
      </CollapsibleSidebar>

      <div className="min-w-0 flex-1 space-y-4 overflow-y-auto p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="flex items-center gap-2 text-lg font-semibold"><Bluetooth size={22} className="text-blue-600 dark:text-blue-400" aria-hidden="true" />{t("ble_gatt")}</h1>
          <div className="flex flex-wrap items-center gap-3">
            {busy && <p role="status" className="flex items-center gap-1.5 text-xs text-blue-700 dark:text-blue-300">
              <Loader2 size={14} className="motion-safe:animate-spin" aria-hidden="true" />{t(busy)}
            </p>}
            <div role="group" aria-label={t("ble_view_label")} className="inline-flex overflow-hidden rounded-md border border-slate-300 text-xs dark:border-slate-700">
              {(["hex", "text"] as const).map(option => (
                <button key={option} type="button" aria-pressed={view === option} onClick={() => setView(option)}
                  className={`px-2.5 py-1.5 font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 ${view === option ? "bg-blue-600 text-white" : "hover:bg-slate-100 dark:hover:bg-slate-800"}`}>
                  {t(option === "hex" ? "ble_view_hex" : "ble_view_text")}
                </button>
              ))}
            </div>
            {connection && <button type="button" className={button} disabled={working} onClick={() => void run("ble_busy_disconnect", disconnect)}>{t("disconnect")}</button>}
          </div>
        </div>
        {error !== undefined && (
          <div role="alert" className="flex items-start justify-between gap-3 rounded-md bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">
            <p className="min-w-0 break-words">{errorText}</p>
            <button type="button" aria-label={t("ble_dismiss")} onClick={() => setError(undefined)}
              className="shrink-0 rounded p-0.5 hover:bg-red-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-500 dark:hover:bg-red-900">
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        )}
        {!connection && <p className="text-sm text-slate-600 dark:text-slate-400">{t("ble_select_device")}</p>}
        {connection && <p role="status" className="text-sm font-medium text-emerald-700 dark:text-emerald-300">{[t("connected_status"), displayName(connection.device), connection.device.address].filter(Boolean).join(" · ")}</p>}
        {showLive && (
          <section aria-labelledby="ble-live-title" className="flex h-56 max-h-[70vh] min-h-32 resize-y flex-col gap-2 overflow-hidden rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <div className="flex flex-wrap items-baseline gap-x-3">
                <h2 id="ble-live-title" className="text-sm font-semibold">{t("ble_live_values")}</h2>
                <span role="status" className={muted}>{t(liveStatus)}</span>
              </div>
              <div role="group" aria-label={t("ble_live_controls")} className="flex flex-wrap items-center gap-2">
                {copyStatus && <span role="status" className={muted}>{t(copyStatus === "copied" ? "ble_live_copied" : "ble_copy_failed")}</span>}
                <button type="button" className={button} aria-pressed={frozen !== undefined} disabled={!frozen && live.values.length === 0} onClick={toggleFreeze}>
                  {t(frozen ? "ble_live_resume" : "ble_live_pause")}
                </button>
                <button type="button" className={button} disabled={shownValues.length === 0} onClick={() => void copyLive()}>{t("ble_live_copy")}</button>
                <button type="button" className={button} disabled={!canClear} onClick={clearLive}>{t("ble_live_clear")}</button>
              </div>
            </div>
            {ended && <p className={`shrink-0 ${muted}`}>{t("ble_live_previous")} {live.endedDevice}</p>}
            {frozen && <p className="shrink-0 text-xs text-blue-700 dark:text-blue-300">{t("ble_live_frozen")} {newWhileFrozen}</p>}
            {(live.missed > 0 || live.dropped > 0) && (
              <p className="shrink-0 text-xs text-amber-800 dark:text-amber-300">
                {[live.missed > 0 ? `${t("ble_live_missed")}: ${live.missed}` : "",
                  live.dropped > 0 ? `${t("ble_live_dropped")} ${LIVE_HISTORY_LIMIT}: ${live.dropped}` : ""].filter(Boolean).join(" · ")}
              </p>
            )}
            {shownValues.length === 0 ? (
              <p className={muted}>{t(liveActive ? "ble_live_empty" : notificationsStarted || ended ? "ble_live_no_values" : "ble_live_select")}</p>
            ) : (
              <ol aria-label={t("ble_live_values")} tabIndex={0} className="min-h-0 flex-1 space-y-2 overflow-y-auto text-xs">
                {[...shownValues].reverse().map(event => (
                  <li key={event.sequence} className="rounded border border-slate-200 p-2 dark:border-slate-800">
                    <div className="flex flex-wrap gap-x-3 gap-y-0.5 break-all font-mono text-slate-600 dark:text-slate-400">
                      <time dateTime={new Date(event.time).toISOString()}>{formatTime(event.time)}</time>
                      <span title={`${event.service} / ${event.uuid}`}>{gattPath(event.service, event.uuid)}</span>
                    </div>
                    <p className="mt-1 whitespace-pre-wrap break-all font-mono">{formatValue(event.bytes)}</p>
                  </li>
                ))}
              </ol>
            )}
          </section>
        )}
        {connection?.services.length === 0 && <p className="text-sm text-slate-600 dark:text-slate-400">{t("ble_no_services")}</p>}
        {connection?.services.map((service, index) => (
          <details open key={`${service.uuid}-${index}`} className="min-w-0 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
            <summary className="cursor-pointer" aria-label={[t("ble_service"), gattName(service.uuid), service.uuid].filter(Boolean).join(" ")}>
              <span className="inline-flex align-top"><GattLabel uuid={service.uuid} strong /></span>
            </summary>
            {service.characteristics.length === 0 && <p className={`mt-2 ${muted}`}>{t("ble_no_characteristics")}</p>}
            {service.characteristics.map(characteristic => {
              const subscribed = subscriptions?.includes(characteristic.id) ?? false;
              const target = [gattName(characteristic.uuid), characteristic.uuid].filter(Boolean).join(" · ");
              const value = values[characteristic.id];
              return (
                <div key={characteristic.id} className="mt-3 border-t border-slate-200 pt-2 dark:border-slate-800">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <GattLabel uuid={characteristic.uuid} />
                    <div className="flex flex-wrap items-center gap-2">
                      {characteristic.readable && (
                        <button type="button" className={button} disabled={working} aria-busy={reading === characteristic.id}
                          aria-label={`${t(reading === characteristic.id ? "ble_reading" : "ble_read")} · ${target}`}
                          onClick={() => void run("ble_busy_read", () => read(characteristic.id))}>
                          {t(reading === characteristic.id ? "ble_reading" : "ble_read")}
                        </button>
                      )}
                      {characteristic.notifiable && (
                        <button type="button" className={button} disabled={working}
                          aria-label={`${t(subscribed ? "ble_unsubscribe" : "ble_subscribe")} · ${target}`}
                          onClick={() => void run("ble_busy_notify", () => setNotifications(characteristic.id, !subscribed))}>
                          {t(subscribed ? "ble_unsubscribe" : "ble_subscribe")}
                        </button>
                      )}
                      {!characteristic.readable && !characteristic.notifiable && <span className={muted}>{t("ble_unreadable")}</span>}
                    </div>
                  </div>
                  {value !== undefined && <p className="mt-2 whitespace-pre-wrap break-all font-mono text-xs" aria-live="polite">{formatValue(value)}</p>}
                </div>
              );
            })}
          </details>
        ))}
      </div>
    </section>
  );
}

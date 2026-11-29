import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Bluetooth, Loader2 } from "lucide-react";
import { useLanguage } from "../../hooks/useLanguage";
import type { LanguageKey } from "../../i18n/translations";
import { toHex } from "../../lib/formatters";
import { HelpButton } from "../ui/HelpButton";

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
  services: { uuid: string; characteristics: { id: number; uuid: string; readable: boolean }[] }[];
}

const errorLabels = {
  no_adapter: "ble_no_adapter",
  powered_off: "ble_powered_off",
  busy: "ble_busy",
  stale: "ble_stale",
  timeout: "ble_timeout",
  not_readable: "ble_not_readable",
  not_gatt: "ble_not_gatt",
  disconnected: "ble_disconnected",
  cleanup: "ble_cleanup",
} as const;

const button = "shrink-0 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-100 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 dark:border-slate-700 dark:hover:bg-slate-800";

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
    return <span className="shrink-0 text-xs text-slate-600 dark:text-slate-400">{t("ble_signal_unavailable")}</span>;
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

export function BluetoothPage({ showDevices }: { showDevices: boolean }) {
  const { t } = useLanguage();
  const [scanId, setScanId] = useState<string>();
  const [discovery, setDiscovery] = useState<{ id: string; result: ScanResult }>();
  const [connection, setConnection] = useState<Connection>();
  const [reading, setReading] = useState<number>();
  const [values, setValues] = useState<Record<number, string>>({});
  const [working, setWorking] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<unknown>();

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
        if (!await invoke<boolean>("ble_connected", { sessionId: connection.session }) && current) {
          setConnection(undefined);
          setError("disconnected");
          return;
        }
      } catch (cause) {
        if (!current) return;
        setError(cause);
        if (cause === "stale") {
          setConnection(undefined);
          return;
        }
      }
      if (current) timer = setTimeout(poll, 2000);
    };
    timer = setTimeout(poll, 2000);
    return () => { current = false; clearTimeout(timer); };
  }, [connection, working]);

  async function run(action: () => Promise<void>) {
    setWorking(true);
    setError(undefined);
    try { await action(); } catch (cause) { setError(cause); }
    finally { setWorking(false); }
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
    setConnection(undefined);
  }

  async function read(characteristicId: number) {
    if (!connection) return;
    setReading(characteristicId);
    try {
      const bytes = await invoke<number[]>("ble_read", { sessionId: connection.session, characteristicId });
      setValues(current => ({ ...current, [characteristicId]: toHex(Uint8Array.from(bytes)) }));
    } finally {
      setReading(undefined);
    }
  }

  const errorKey = typeof error === "string" && Object.prototype.hasOwnProperty.call(errorLabels, error)
    ? errorLabels[error as keyof typeof errorLabels] : "ble_platform";
  const displayName = (device: Device) => device.name || (device.transport === "classic"
    ? t("ble_classic_unnamed")
    : device.address ? t("ble_generic_device") : `${t("ble_unnamed")} ${device.id + 1}`);
  const groups = [
    { label: "ble_detected_devices", devices: discovery?.result.devices.filter(device => device.present) },
    { label: "ble_saved_devices", devices: discovery?.result.devices.filter(device => !device.present) },
  ] as const;

  return (
    <section aria-label={t("activity_bluetooth")} className="flex h-full min-w-0 flex-1 overflow-hidden bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {showDevices && (
        <aside className="flex w-64 shrink-0 flex-col gap-3 overflow-y-auto border-r border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <h2 className="text-sm font-semibold">{t("ble_devices")}</h2>
              <HelpButton topic={t("ble_device_identification")} text={`${t("ble_device_identity_help")}\n\n${t("ble_signal_help")}`} />
            </div>
            {scanId ? (
              <button type="button" className={button} disabled={working || stopping} onClick={() => void run(cancel)}>{t("ble_cancel")}</button>
            ) : (
              <button type="button" className={button} disabled={working || Boolean(connection)} onClick={() => void run(scan)}>{t(discovery ? "ble_refresh" : "ble_scan")}</button>
            )}
          </div>
          {scanId && <p role="status" className="flex items-center gap-2 text-xs text-blue-700 dark:text-blue-300">
            <Loader2 size={14} className="motion-safe:animate-spin" aria-hidden="true" />{t(stopping ? "ble_stopping" : "ble_scanning")}
          </p>}
          {discovery && discovery.result.devices.length === 0 && <p className="text-xs text-slate-600 dark:text-slate-400">{t("ble_no_devices")}</p>}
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
                      <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold leading-none ${style.badge}`}>{t(style.label)}</span>
                      <SignalStrength rssi={device.rssi} t={t} />
                    </div>
                    <h4 className="break-words text-xs font-semibold">{displayName(device)}</h4>
                    {device.transport === "le" && device.windows_only && device.present && (
                      <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">{t("ble_from_windows")}</p>
                    )}
                    {device.address && (
                      <p className="mt-1 flex flex-wrap items-baseline gap-x-1.5 text-xs text-slate-600 dark:text-slate-400">
                        <span className="font-mono">{device.address}</span>
                        {device.random_address && <span>· {t("ble_random_address")}</span>}
                      </p>
                    )}
                    {device.company_ids.length > 0 && (
                      <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                        {t("ble_company_ids")} · <span className="font-mono">{device.company_ids.map(id => `0x${id.toString(16).toUpperCase().padStart(4, "0")}`).join(", ")}</span>
                      </p>
                    )}
                    {device.services.length > 0 && (
                      <details className="my-2 text-xs text-slate-600 dark:text-slate-400">
                        <summary className="cursor-pointer">{t("ble_advertised_services")}</summary>
                        <ul className="mt-1 space-y-1 break-all font-mono">{device.services.map(uuid => <li key={uuid}>{uuid}</li>)}</ul>
                      </details>
                    )}
                    {device.transport === "le" && <button type="button" className={`${button} mt-2`} disabled={working || Boolean(scanId) || Boolean(connection)}
                      aria-label={[t("ble_connect"), displayName(device), device.address].filter(Boolean).join(" · ")}
                      onClick={() => void run(() => connect(device.id))}>
                      {t("ble_connect")}
                    </button>}
                  </article>
                );
              })}
            </section>
          ))}
        </aside>
      )}

      <div className="min-w-0 flex-1 space-y-4 overflow-y-auto p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="flex items-center gap-2 text-lg font-semibold"><Bluetooth size={22} className="text-blue-600 dark:text-blue-400" aria-hidden="true" />{t("ble_gatt")}</h1>
          {connection && <button type="button" className={button} disabled={working} onClick={() => void run(disconnect)}>{t("disconnect")}</button>}
        </div>
        {error !== undefined && <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">{t(errorKey)}</p>}
        {!connection && <p className="text-sm text-slate-600 dark:text-slate-400">{t("ble_select_device")}</p>}
        {connection && <p role="status" className="text-sm font-medium text-emerald-700 dark:text-emerald-300">{[t("connected_status"), displayName(connection.device), connection.device.address].filter(Boolean).join(" · ")}</p>}
        {working && reading === undefined && <p role="status" className="text-sm text-slate-600 dark:text-slate-400">{t("ble_working")}</p>}
        {connection?.services.length === 0 && <p className="text-sm text-slate-600 dark:text-slate-400">{t("ble_no_services")}</p>}
        {connection?.services.map((service, index) => (
          <details open key={`${service.uuid}-${index}`} className="min-w-0 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
            <summary className="cursor-pointer break-all font-mono text-xs font-semibold" aria-label={`${t("ble_service")} ${service.uuid}`}>{service.uuid}</summary>
            {service.characteristics.length === 0 && <p className="mt-2 text-xs text-slate-600 dark:text-slate-400">{t("ble_no_characteristics")}</p>}
            {service.characteristics.map(characteristic => (
              <div key={characteristic.id} className="mt-3 border-t border-slate-200 pt-2 dark:border-slate-800">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="break-all font-mono text-xs">{characteristic.uuid}</span>
                  {characteristic.readable ? (
                    <button type="button" className={button} disabled={working} aria-busy={reading === characteristic.id} onClick={() => void run(() => read(characteristic.id))}>
                      {t(reading === characteristic.id ? "ble_reading" : "ble_read")}
                    </button>
                  ) : <span className="text-xs text-slate-600 dark:text-slate-400">{t("ble_unreadable")}</span>}
                </div>
                {values[characteristic.id] !== undefined && <p className="mt-2 break-all font-mono text-xs" aria-live="polite">{values[characteristic.id] ? `HEX · ${values[characteristic.id]}` : t("ble_empty_value")}</p>}
              </div>
            ))}
          </details>
        ))}
      </div>
    </section>
  );
}

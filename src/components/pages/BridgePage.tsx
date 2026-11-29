import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { ArrowRightLeft } from "lucide-react";
import { useLanguage } from "../../hooks/useLanguage";
import type { SerialPortInfo } from "../../lib/serialPorts";
import { useSettingsStore } from "../../stores/settingsStore";
import { CollapsibleSidebar } from "../layout/CollapsibleSidebar";
import { SpyTraffic } from "./SpyTraffic";

type Mode = "bridge" | "spy";

interface PortSettings {
  portName: string;
  baudRate: number;
  dataBits: number;
  stopBits: number;
  parity: string;
  flowControl: string;
}

interface Direction {
  received: number;
  forwarded: number;
}

interface BridgeSnapshot {
  id: string | null;
  running: boolean;
  port_a: string;
  port_b: string;
  a_to_b: Direction;
  b_to_a: Direction;
  fault: { side: string; operation: "read" | "write" | "worker"; message: string } | null;
  mode: Mode;
  recording: { path: string; active: boolean; written_chunks: number; dropped_chunks: number; error: string | null } | null;
}

const defaults: PortSettings = { portName: "", baudRate: 115200, dataBits: 8, stopBits: 1, parity: "None", flowControl: "None" };
const button = "rounded-md border border-slate-300 px-3 py-2 text-xs font-semibold hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-500 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800";
const field = "w-full min-w-0 rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-500 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100";

function BridgePort({ side, value, ports, disabled, mode, onChange }: {
  side: "A" | "B"; value: PortSettings; ports: SerialPortInfo[]; disabled: boolean; mode: Mode;
  onChange: (value: PortSettings) => void;
}) {
  const { t } = useLanguage();
  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-3 rounded-lg border border-slate-200 p-3 dark:border-slate-800">
      <legend className="px-1 text-xs font-semibold">{t(side === "A" ? "bridge_port_a" : "bridge_port_b")}</legend>
      <label className="block space-y-1">
        <span className="sr-only">{t(side === "A" ? "bridge_port_a" : "bridge_port_b")}</span>
        <select className={field} value={value.portName} onChange={event => onChange({ ...value, portName: event.target.value })}>
          <option value="">{t("bridge_select_port")}</option>
          {value.portName && !ports.some(port => port.port_name === value.portName) && <option value={value.portName}>{value.portName}</option>}
          {ports.map(port => <option key={port.port_name} value={port.port_name}>{[port.port_name, port.product].filter(Boolean).join(" · ")}</option>)}
        </select>
      </label>
      <label className="block space-y-1 text-xs">
        <span>{t("baud_rate")}</span>
        <input className={field} type="number" min={1} max={4294967295} step={1} value={value.baudRate || ""} onChange={event => onChange({ ...value, baudRate: Number(event.target.value) })} />
      </label>
      <details>
        <summary className="cursor-pointer text-xs text-slate-600 dark:text-slate-300">{t("bridge_serial_settings")}</summary>
        <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
          <label>{t("data_bits")}<select className={field} value={value.dataBits} onChange={event => onChange({ ...value, dataBits: Number(event.target.value) })}>
            {[5, 6, 7, 8].map(bits => <option key={bits}>{bits}</option>)}
          </select></label>
          <label>{t("stop_bits")}<select className={field} value={value.stopBits} onChange={event => onChange({ ...value, stopBits: Number(event.target.value) })}>
            <option>1</option><option>2</option>
          </select></label>
          <label className="col-span-2">{t("parity")}<select className={field} value={value.parity} onChange={event => onChange({ ...value, parity: event.target.value })}>
            <option value="None">{t("opt_none")}</option><option value="Even">{t("opt_even")}</option><option value="Odd">{t("opt_odd")}</option>
          </select></label>
          {mode === "bridge" && <label className="col-span-2">{t("flow")}<select className={field} value={value.flowControl} onChange={event => onChange({ ...value, flowControl: event.target.value })}>
            <option value="None">{t("opt_none")}</option><option value="Hardware">{t("opt_hardware")}</option>
          </select></label>}
        </div>
      </details>
    </fieldset>
  );
}

const errors = {
  invalid_settings: "bridge_invalid_settings",
  same_port: "bridge_same_port",
  bridge_busy: "bridge_active",
  serial_busy: "bridge_serial_busy",
  bridge_stale: "bridge_stale",
  recording_exists: "bridge_recording_exists",
} as const;

export function BridgePage({ visible, showPorts }: { visible: boolean; showPorts: boolean }) {
  const { t, language } = useLanguage();
  const serialConnected = useSettingsStore(state => state.connected);
  const [ports, setPorts] = useState<SerialPortInfo[]>([]);
  const [a, setA] = useState(defaults);
  const [b, setB] = useState(defaults);
  const [snapshot, setSnapshot] = useState<BridgeSnapshot>();
  const [mode, setMode] = useState<Mode>("bridge");
  const [recordSession, setRecordSession] = useState(false);
  const [working, setWorking] = useState<"start" | "stop">();
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string>();
  const [statusError, setStatusError] = useState(false);
  const running = snapshot?.running ?? false;
  const current = running || (snapshot?.mode ?? "bridge") === mode ? snapshot : undefined;

  async function refresh() {
    setRefreshing(true);
    try {
      setPorts(await invoke<SerialPortInfo[]>("list_ports"));
    } catch (cause) {
      setError(String(cause));
    } finally {
      setRefreshing(false);
    }
  }

  useEffect(() => {
    if (visible) void refresh();
  }, [visible]);

  useEffect(() => {
    if (working || (!visible && !running)) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const state = await invoke<BridgeSnapshot>("bridge_status");
        if (!current) return;
        setSnapshot(state);
        if (state.running) setMode(state.mode ?? "bridge");
        setStatusError(false);
        if (!state.running) return;
      } catch {
        if (!current) return;
        setStatusError(true);
      }
      timer = setTimeout(poll, 350);
    };
    void poll();
    return () => { current = false; clearTimeout(timer); };
  }, [visible, running, working]);

  async function run(action: "start" | "stop") {
    setWorking(action);
    setError(undefined);
    try {
      let recordingPath: string | null = null;
      if (action === "start" && recordSession) {
        const ports = [a.portName, b.portName].map(name =>
          (name.split(/[/\\]/).pop() ?? "").replace(/[^a-z0-9._-]+/gi, "-").slice(0, 40));
        const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
        recordingPath = await save({
          defaultPath: `serial_${mode}_${ports.join("_")}_${timestamp}.jsonl`,
          filters: [{ name: "JSON Lines", extensions: ["jsonl"] }],
        });
        if (recordingPath === null) return;
      }
      const state = action === "start"
        ? await invoke<BridgeSnapshot>("bridge_start", { a, b, mode, recordingPath })
        : await invoke<BridgeSnapshot>("bridge_stop", { id: snapshot?.id });
      setSnapshot(state);
      setStatusError(false);
    } catch (cause) {
      setError(String(cause));
    } finally {
      setWorking(undefined);
    }
  }

  const available = (value: PortSettings) => ports.some(port => port.port_name === value.portName)
    && Number.isInteger(value.baudRate) && value.baudRate > 0 && value.baudRate <= 4294967295;
  const duplicate = Boolean(a.portName && a.portName === b.portName);
  const errorLabel = error && Object.prototype.hasOwnProperty.call(errors, error) ? t(errors[error as keyof typeof errors]) : error;
  const disabled = running || Boolean(working);

  return (
    <section aria-label={t("activity_spy")} className="flex h-full min-w-0 flex-1 overflow-hidden bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <CollapsibleSidebar open={showPorts}>
        <aside className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">{t("bridge_ports")}</h2>
            <button type="button" className={button} disabled={disabled || refreshing} onClick={() => void refresh()}>{t("refresh_list")}</button>
          </div>
          <BridgePort side="A" value={a} ports={ports} disabled={disabled} mode={mode} onChange={setA} />
          <BridgePort side="B" value={b} ports={ports} disabled={disabled} mode={mode} onChange={setB} />
          {duplicate && <p role="status" className="text-xs text-amber-800 dark:text-amber-300">{t("bridge_same_port")}</p>}
        </aside>
      </CollapsibleSidebar>
      <div className="min-w-0 flex-1 space-y-4 overflow-y-auto p-5">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="flex items-center gap-2 text-lg font-semibold"><ArrowRightLeft size={22} className="text-violet-600 dark:text-violet-400" aria-hidden="true" />{t(mode === "spy" ? "spy_title" : "bridge_title")}</h1>
          {running
            ? <button type="button" className={button} disabled={Boolean(working)} onClick={() => void run("stop")}>{t(working === "stop" ? "bridge_stopping" : mode === "spy" ? "spy_stop" : "bridge_stop")}</button>
            : <button type="button" className={`${button} border-violet-700 bg-violet-700 text-white hover:bg-violet-800 dark:border-violet-600 dark:bg-violet-700 dark:hover:bg-violet-800`} disabled={!snapshot || Boolean(working) || serialConnected || duplicate || !available(a) || !available(b)} onClick={() => void run("start")}>{t(working === "start" ? "bridge_starting" : mode === "spy" ? "spy_start" : "bridge_start")}</button>}
        </header>
        <fieldset disabled={disabled} className="flex flex-wrap gap-2">
          <legend className="sr-only">{t("bridge_mode")}</legend>
          {(["bridge", "spy"] as const).map(option => (
            <label key={option} className={`${button} inline-flex items-center gap-2 ${mode === option ? "border-violet-500 text-violet-700 dark:border-violet-500 dark:text-violet-300" : ""}`}>
              <input type="radio" name="serial-workspace-mode" checked={mode === option} onChange={() => { setMode(option); setError(undefined); }} className="accent-violet-600" />
              {t(option === "spy" ? "spy_title" : "bridge_title")}
            </label>
          ))}
        </fieldset>
        {!running && <label className="inline-flex items-center gap-2 text-sm">
          <input type="checkbox" checked={recordSession} disabled={Boolean(working)} onChange={event => setRecordSession(event.target.checked)} className="accent-violet-600" />
          {t("bridge_record_session")}
        </label>}
        {errorLabel && <p role="alert" className="break-words rounded-md bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">{errorLabel}</p>}
        {statusError && <p role="alert" className="text-sm text-amber-800 dark:text-amber-300">{t("bridge_status_failed")}</p>}
        {serialConnected && !running && <p role="status" className="text-sm text-amber-800 dark:text-amber-300">{t("bridge_serial_busy")}</p>}
        {(mode === "spy" || !current?.id) && <p className="text-sm text-slate-600 dark:text-slate-400">{t(mode === "spy" ? "spy_setup_hint" : "bridge_setup_hint")}</p>}
        {current?.id && (
          <section className="space-y-3" aria-label={t("bridge_title")}>
            <div className="flex flex-wrap items-baseline gap-2">
              <span role="status" className={`rounded-full px-2 py-1 text-xs font-semibold ${running ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" : "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300"}`}>{t(mode === "spy" ? (running ? "spy_active" : "spy_stopped") : (running ? "bridge_active" : "bridge_stopped"))}</span>
              <span className="break-all font-mono text-sm">{current.port_a} {mode === "spy" ? "·" : "↔"} {current.port_b}</span>
            </div>
            {current.fault && <p role="alert" className="break-words rounded-md bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">{t(`bridge_fault_${current.fault.operation}`)} · {current.fault.side} · {current.fault.message}</p>}
            {current.recording && (
              <section aria-label={t("bridge_record_session")} className="rounded-lg border border-slate-200 p-3 text-xs dark:border-slate-800">
                <p className="font-semibold">{t(current.recording.error || current.recording.dropped_chunks > 0 ? "bridge_recording_partial"
                  : current.recording.active ? "bridge_recording_active" : "bridge_recording_finished")}</p>
                <p className="mt-1 break-all font-mono text-slate-600 dark:text-slate-400">{current.recording.path}</p>
                <p className="mt-1">{t("bridge_recording_written")} {current.recording.written_chunks.toLocaleString(language)}</p>
                {current.recording.dropped_chunks > 0 && <p role="alert">{t("bridge_recording_dropped")} {current.recording.dropped_chunks.toLocaleString(language)}</p>}
                {current.recording.error && <p role="alert" className="break-words text-red-700 dark:text-red-300">{current.recording.error}</p>}
              </section>
            )}
            <div className="grid gap-3 lg:grid-cols-2">
              {([{ title: mode === "spy" ? t("bridge_port_a") : "A → B", counts: current.a_to_b }, { title: mode === "spy" ? t("bridge_port_b") : "B → A", counts: current.b_to_a }]).map(({ title, counts }) => (
                <article key={title} className="space-y-3 rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                  <h2 className="text-sm font-semibold text-violet-700 dark:text-violet-300">{title}</h2>
                  <dl className="grid grid-cols-2 gap-2 text-xs text-slate-600 dark:text-slate-400">
                    <div><dt>{t("bridge_received")}</dt><dd className="mt-1 font-mono text-lg text-slate-900 dark:text-slate-100">{counts.received.toLocaleString(language)}</dd></div>
                    {mode === "bridge" && <div><dt>{t("bridge_forwarded")}</dt><dd className="mt-1 font-mono text-lg text-slate-900 dark:text-slate-100">{counts.forwarded.toLocaleString(language)}</dd></div>}
                  </dl>
                </article>
              ))}
            </div>
            {mode === "spy" && <SpyTraffic key={current.id} id={current.id} running={running} visible={visible} />}
          </section>
        )}
      </div>
    </section>
  );
}

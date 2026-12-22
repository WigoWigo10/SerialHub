import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { ArrowRightLeft, X } from "lucide-react";
import { useLanguage } from "../../hooks/useLanguage";
import type { LanguageKey } from "../../i18n/translations";
import type { SerialPortInfo } from "../../lib/serialPorts";
import { byteRates, type ByteRates, type ByteSample } from "../../lib/dashboardTelemetry";
import { formatBytes } from "../../lib/formatters";
import { looksVirtual, startBlocker, type PortIdentity } from "../../lib/serialTraffic";
import { useSettingsStore } from "../../stores/settingsStore";
import { CollapsibleSidebar } from "../layout/CollapsibleSidebar";
import { SpyTraffic } from "./SpyTraffic";
import { useActivityStatusStore } from "../../stores/activityStatusStore";
import { bridgeIndicator } from "../../lib/activityIndicators";

type Mode = "bridge" | "intercept" | "spy";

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
  /** Blocos que o destino não aceitou a tempo (porta fechada ou sem leitura); a sessão continua. */
  stalled_writes?: number;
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
const COMMON_BAUD_RATES = [9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600];
const button = "rounded-md border border-slate-300 px-3 py-2 text-xs font-semibold hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-500 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800";
const field = "w-full min-w-0 rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-500 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100";

type BridgePortInfo = SerialPortInfo & PortIdentity;
interface VirtualPortEnd { port_name: string; pair: number; end: "A" | "B" }

function BridgePort({ side, value, ports, disabled, mode, onChange }: {
  side: "A" | "B"; value: PortSettings; ports: BridgePortInfo[]; disabled: boolean; mode: Mode;
  onChange: (value: PortSettings) => void;
}) {
  const { t } = useLanguage();
  const legendId = `bridge-port-${side}`;
  const hintId = `bridge-port-${side}-hint`;
  const intercept = mode === "intercept";
  const legend: LanguageKey = intercept
    ? (side === "A" ? "intercept_port_device" : "intercept_port_program")
    : (side === "A" ? "bridge_port_a" : "bridge_port_b");
  // Indício apenas: tipo desconhecido não prova que a porta é real ou virtual.
  const notVirtual = intercept && side === "B" && value.portName !== ""
    && !looksVirtual(ports.find(port => port.port_name === value.portName));
  return (
    <fieldset disabled={disabled} aria-labelledby={legendId} className="min-w-0 space-y-3 rounded-lg border border-slate-200 p-3 dark:border-slate-800">
      <legend id={legendId} className="px-1 text-xs font-semibold">{t(legend)}</legend>
      <select aria-labelledby={legendId} aria-describedby={notVirtual ? hintId : undefined} className={field} value={value.portName} onChange={event => onChange({ ...value, portName: event.target.value })}>
        <option value="">{t("bridge_select_port")}</option>
        {value.portName && !ports.some(port => port.port_name === value.portName) && <option value={value.portName}>{value.portName}</option>}
        {ports.map(port => <option key={port.port_name} value={port.port_name}>{[port.port_name,
          port.virtual_pair ? t("bridge_virtual_end").replace("{pair}", String(port.virtual_pair.pair)).replace("{end}", port.virtual_pair.end) : port.product].filter(Boolean).join(" · ")}</option>)}
      </select>
      {notVirtual && <p id={hintId} className="text-xs text-amber-800 dark:text-amber-300">{t("intercept_not_virtual")}</p>}
      <label className="block space-y-1 text-xs">
        <span>{t("baud_rate")}</span>
        <input className={field} type="number" list="bridge-baud-rates" min={1} max={4294967295} step={1} value={value.baudRate || ""} onChange={event => onChange({ ...value, baudRate: Number(event.target.value) })} />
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
          {mode !== "spy" && <label className="col-span-2">{t("flow")}<select className={field} value={value.flowControl} onChange={event => onChange({ ...value, flowControl: event.target.value })}>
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
  const [ports, setPorts] = useState<BridgePortInfo[]>([]);
  const [a, setA] = useState(defaults);
  const [b, setB] = useState(defaults);
  const [snapshot, setSnapshot] = useState<BridgeSnapshot>();
  const [mode, setMode] = useState<Mode>("bridge");
  const [recordSession, setRecordSession] = useState(false);
  const [working, setWorking] = useState<"start" | "stop">();
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string>();
  const [statusError, setStatusError] = useState(false);
  const [rates, setRates] = useState<ByteRates | null>(null);
  const sample = useRef<{ id: string; value: ByteSample } | null>(null);
  const running = snapshot?.running ?? false;
  const current = snapshot?.id ? snapshot : undefined;
  const shownMode = current?.mode ?? mode;

  async function refresh() {
    setRefreshing(true);
    try {
      // Sem a consulta de pares (outro sistema, falha de WMI), as portas seguem listadas sem o indício.
      const [listed, pairs] = await Promise.all([
        invoke<SerialPortInfo[]>("list_ports"),
        invoke<VirtualPortEnd[]>("virtual_serial_ports").catch(() => [] as VirtualPortEnd[]),
      ]);
      const byName = new Map(pairs.map(item => [item.port_name.toUpperCase(), item]));
      setPorts(listed.map(port => {
        const item = byName.get(port.port_name.toUpperCase());
        return item ? { ...port, virtual_pair: { pair: item.pair, end: item.end } } : port;
      }));
    } catch (cause) {
      setError(String(cause));
    } finally {
      setRefreshing(false);
    }
  }

  useEffect(() => {
    if (visible) void refresh();
  }, [visible]);

  // Uma consulta na montagem, mesmo oculta: um Bridge que já roda no backend
  // aparece na barra de atividades e o polling abaixo assume a partir daí.
  useEffect(() => {
    let current = true;
    invoke<BridgeSnapshot>("bridge_status")
      .then(state => { if (current) setSnapshot(previous => previous ?? state); })
      .catch(() => { /* o polling visível informa falhas de status */ });
    return () => { current = false; };
  }, []);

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

  // Taxa por segundo derivada dos totais recebidos em cada sentido (janela mínima de ~1 s).
  useEffect(() => {
    if (!snapshot?.id || !snapshot.running) {
      sample.current = null;
      setRates(null);
      return;
    }
    const next = { at: Date.now(), tx: snapshot.a_to_b.received, rx: snapshot.b_to_a.received };
    const previous = sample.current?.id === snapshot.id ? sample.current.value : null;
    if (previous && next.at - previous.at < 900) return;
    setRates(byteRates(previous, next));
    sample.current = { id: snapshot.id, value: next };
  }, [snapshot]);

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

  const duplicate = Boolean(a.portName && a.portName === b.portName);
  const blocker = startBlocker({
    statusKnown: snapshot !== undefined, serialConnected,
    available: ports.map(port => port.port_name), a, b, ports,
  });
  const sideName = (side: "A" | "B", value: Mode): LanguageKey => value === "intercept"
    ? (side === "A" ? "intercept_side_device" : "intercept_side_program")
    : (side === "A" ? "bridge_port_a" : "bridge_port_b");
  const blockerText = blocker && ("side" in blocker
    ? `${t(sideName(blocker.side, mode))}: ${t(blocker.key)}`
    : t(blocker.key));
  const errorLabel = error === undefined ? undefined
    : Object.prototype.hasOwnProperty.call(errors, error) ? t(errors[error as keyof typeof errors])
    : `${t("bridge_error_generic")} ${t("bridge_error_detail")}: ${error}`;
  // Resumo para a barra de atividades (o estado desta tela é local).
  const faultText = current?.fault ? `${current.fault.side}: ${current.fault.message}` : errorLabel ?? null;
  const bridgePorts = running && current ? `${current.port_a} ⇄ ${current.port_b}` : null;
  const bridgeRecording = Boolean(running && current?.recording?.active);
  useEffect(() => {
    useActivityStatusStore.getState().setIndicator("bridge", bridgeIndicator({ running, ports: bridgePorts, fault: faultText, recording: bridgeRecording }));
  }, [running, bridgePorts, faultText, bridgeRecording]);
  useEffect(() => () => useActivityStatusStore.getState().setIndicator("bridge", null), []);
  const disabled = running || Boolean(working);
  const portSummary = (value: PortSettings) => value.portName ? `${value.portName} · ${value.baudRate || "?"}` : "—";
  const modeTitle = (value: Mode): LanguageKey => value === "spy" ? "spy_title" : value === "intercept" ? "intercept_title" : "bridge_title";
  const actionLabel = (value: Mode, action: "start" | "stop"): LanguageKey => value === "spy"
    ? (action === "start" ? "spy_start" : "spy_stop")
    : value === "intercept" ? (action === "start" ? "intercept_start" : "intercept_stop")
    : (action === "start" ? "bridge_start" : "bridge_stop");
  const stateLabel = (value: Mode, active: boolean): LanguageKey => value === "spy"
    ? (active ? "spy_active" : "spy_stopped")
    : value === "intercept" ? (active ? "intercept_active" : "intercept_stopped")
    : (active ? "bridge_active" : "bridge_stopped");
  const setupHint: LanguageKey = mode === "spy" ? "spy_setup_hint" : mode === "intercept" ? "intercept_setup_hint" : "bridge_setup_hint";
  const previousSession = current && !running && current.mode !== mode;
  // Origem de cada sentido; na Interceptação, A é o dispositivo e B o lado do programa.
  const sourceLabel = (side: "A" | "B") => {
    const port = side === "A" ? current?.port_a : current?.port_b;
    return shownMode === "intercept" ? `${t(sideName(side, shownMode))} · ${port ?? ""}` : port ?? "";
  };
  const directionTitle = (side: "A" | "B") => {
    if (shownMode === "spy") return sourceLabel(side);
    return `${sourceLabel(side)} → ${sourceLabel(side === "A" ? "B" : "A")}`;
  };
  const formatRate = (value: number | undefined) => value === undefined ? "—" : `${formatBytes(value)}/s`;

  return (
    <section aria-label={t("activity_spy")} className="flex h-full min-w-0 flex-1 overflow-hidden bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <datalist id="bridge-baud-rates">{COMMON_BAUD_RATES.map(rate => <option key={rate} value={rate} />)}</datalist>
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
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 text-lg font-semibold"><ArrowRightLeft size={22} className="text-violet-600 dark:text-violet-400" aria-hidden="true" />{t(modeTitle(mode))}</h1>
            <p className="mt-1 break-all font-mono text-xs text-slate-600 dark:text-slate-400">
              <span className="sr-only">{t("bridge_config_summary")}: </span>{mode === "intercept" ? t("intercept_side_device") : "A"}: {portSummary(a)} {mode === "spy" ? "·" : "↔"} {mode === "intercept" ? t("intercept_side_program") : "B"}: {portSummary(b)}
            </p>
          </div>
          {running
            ? <button type="button" className={button} disabled={Boolean(working)} onClick={() => void run("stop")}>{t(working === "stop" ? "bridge_stopping" : actionLabel(mode, "stop"))}</button>
            : <button type="button" aria-describedby={blocker ? "bridge-blocker" : undefined} className={`${button} border-violet-700 bg-violet-700 text-white hover:bg-violet-800 dark:border-violet-600 dark:bg-violet-700 dark:hover:bg-violet-800`} disabled={Boolean(blocker) || Boolean(working)} onClick={() => void run("start")}>{t(working === "start" ? "bridge_starting" : actionLabel(mode, "start"))}</button>}
        </header>
        <fieldset disabled={disabled} className="flex flex-wrap gap-2">
          <legend className="sr-only">{t("bridge_mode")}</legend>
          {(["intercept", "bridge", "spy"] as const).map(option => (
            <label key={option} className={`${button} inline-flex cursor-pointer items-center gap-2 ${mode === option ? "border-violet-600 bg-violet-50 font-bold text-violet-800 dark:border-violet-400 dark:bg-violet-950 dark:text-violet-200" : "font-medium"}`}>
              <input type="radio" name="serial-workspace-mode" checked={mode === option} onChange={() => { setMode(option); setError(undefined); }} className="accent-violet-600" />
              {t(modeTitle(option))}
            </label>
          ))}
        </fieldset>
        {!running && <label className="inline-flex items-center gap-2 text-sm">
          <input type="checkbox" checked={recordSession} disabled={Boolean(working)} onChange={event => setRecordSession(event.target.checked)} className="accent-violet-600" />
          {t("bridge_record_session")}
        </label>}
        {!running && blockerText && <p id="bridge-blocker" role="status" className="text-sm text-amber-800 dark:text-amber-300">{blockerText}</p>}
        {errorLabel && (
          <div role="alert" className="flex items-start justify-between gap-3 rounded-md bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">
            <p className="min-w-0 break-words">{errorLabel}</p>
            <button type="button" aria-label={t("bridge_dismiss")} onClick={() => setError(undefined)}
              className="shrink-0 rounded p-0.5 hover:bg-red-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-500 dark:hover:bg-red-900">
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        )}
        {statusError && <p role="alert" className="text-sm text-amber-800 dark:text-amber-300">{t("bridge_status_failed")}</p>}
        {(mode !== "bridge" || !current) && <p className="text-sm text-slate-600 dark:text-slate-400">{t(setupHint)}</p>}
        {mode === "intercept" && <p className="text-xs text-amber-800 dark:text-amber-300">{t("intercept_limits")}</p>}
        {current && (
          <section className="space-y-3" aria-label={t(modeTitle(shownMode))}>
            <div className="flex flex-wrap items-baseline gap-2">
              <span role="status" className={`rounded-full px-2 py-1 text-xs font-semibold ${running ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" : "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300"}`}>{t(stateLabel(shownMode, running))}</span>
              <span className="break-all font-mono text-sm">{current.port_a} {shownMode === "spy" ? "·" : "↔"} {current.port_b}</span>
              {previousSession && <span className="text-xs text-slate-600 dark:text-slate-400">{t("bridge_last_session")} · {t(modeTitle(shownMode))}</span>}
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
              {([
                { key: "a", title: directionTitle("A"), counts: current.a_to_b, rate: rates?.tx },
                { key: "b", title: directionTitle("B"), counts: current.b_to_a, rate: rates?.rx },
              ]).map(({ key, title, counts, rate }) => {
                const notForwarded = counts.received - counts.forwarded;
                const stalled = counts.stalled_writes ?? 0;
                return (
                  <article key={key} className="space-y-3 rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                    <h2 className="break-all font-mono text-sm font-semibold text-violet-700 dark:text-violet-300">{title}</h2>
                    <dl className="grid grid-cols-2 gap-2 text-xs text-slate-600 dark:text-slate-400">
                      <div><dt>{t("bridge_received")}</dt><dd className="mt-1 font-mono text-lg text-slate-900 dark:text-slate-100">{counts.received.toLocaleString(language)}</dd></div>
                      <div><dt>{t("bridge_rate")}</dt><dd className="mt-1 font-mono text-lg text-slate-900 dark:text-slate-100">{running ? formatRate(rate) : "—"}</dd></div>
                      {shownMode !== "spy" && <div><dt>{t("bridge_forwarded")}</dt><dd className="mt-1 font-mono text-lg text-slate-900 dark:text-slate-100">{counts.forwarded.toLocaleString(language)}</dd></div>}
                      {shownMode !== "spy" && <div><dt>{t("bridge_not_forwarded")}</dt><dd className={`mt-1 font-mono text-lg ${notForwarded > 0 ? "text-amber-800 dark:text-amber-300" : "text-slate-900 dark:text-slate-100"}`}>{notForwarded.toLocaleString(language)}</dd></div>}
                    </dl>
                    {shownMode !== "spy" && stalled > 0 && <p role="status" className="text-xs text-amber-800 dark:text-amber-300">
                      {t("bridge_stalled").replace("{count}", stalled.toLocaleString(language))}</p>}
                  </article>
                );
              })}
            </div>
            {current.id && <SpyTraffic key={current.id} id={current.id} running={running} visible={visible}
              portA={sourceLabel("A")} portB={sourceLabel("B")} />}
          </section>
        )}
      </div>
    </section>
  );
}
